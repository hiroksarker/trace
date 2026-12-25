import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { accessFor, type ProjectAccess } from './access.guard.js';
import { PERMISSION_INFO, PERMISSIONS, type Permission } from './permissions.js';

/** A role for a person or a group, and when it ends: null for never, undefined to keep the date. */
export interface Grant {
  roleId: string;
  expiresAt?: string | null;
}

export interface RoleInput {
  name: string;
  description?: string;
  permissions: Permission[];
}

const isUnique = (err: unknown) => (err as { code?: string }).code === '23505';

/** Who can do what in a project: its access mode, roles (a permission scheme) and people. */
@Injectable()
export class AccessService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  async get(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [p, roles, members, groups, me] = await Promise.all([
      this.db.query('SELECT access, default_role_id FROM projects WHERE id = $1', [project.id]),
      this.db.query(
        `SELECT r.id, r.name, r.description, r.permissions, r.position,
                (SELECT count(*)::int FROM project_members m WHERE m.role_id = r.id) AS members,
                (SELECT count(*)::int FROM project_groups g WHERE g.role_id = r.id) AS groups
         FROM project_roles r WHERE r.project_id = $1 ORDER BY r.position, lower(r.name)`,
        [project.id],
      ),
      this.db.query(
        `SELECT u.id AS user_id, u.name, u.email, u.role AS workspace_role, m.role_id, m.added_by, m.added_at,
                m.role_id IS NULL AS blocked, m.expires_at, COALESCE(m.expires_at <= now(), false) AS ended
         FROM project_members m JOIN users u ON u.id = m.user_id
         WHERE m.project_id = $1 AND u.deactivated_at IS NULL ORDER BY lower(u.name)`,
        [project.id],
      ),
      this.db.query(
        `SELECT g.id AS group_id, g.name, g.description, pg.role_id, pg.added_by, pg.added_at, pg.expires_at,
                COALESCE(pg.expires_at <= now(), false) AS ended,
                (SELECT count(*)::int FROM user_group_members gm JOIN users u ON u.id = gm.user_id
                  WHERE gm.group_id = g.id AND u.deactivated_at IS NULL) AS people
         FROM project_groups pg JOIN user_groups g ON g.id = pg.group_id
         WHERE pg.project_id = $1 ORDER BY lower(g.name)`,
        [project.id],
      ),
      accessFor(this.db, ctx.workspaceId, ctx.userId, project.key),
    ]);
    return {
      key: project.key,
      access: p.rows[0].access as 'open' | 'private',
      defaultRoleId: p.rows[0].default_role_id as string | null,
      roles: roles.rows,
      members: members.rows,
      groups: groups.rows,
      permissions: PERMISSIONS.map((id) => ({ id, ...PERMISSION_INFO[id] })),
      me,
    };
  }

  async setAccess(ctx: RequestContext, key: string, dto: { access?: 'open' | 'private'; defaultRoleId?: string }) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (dto.defaultRoleId) await this.role(project.id, dto.defaultRoleId);
    await this.db.query(
      `UPDATE projects SET access = COALESCE($2, access), default_role_id = COALESCE($3, default_role_id) WHERE id = $1`,
      [project.id, dto.access ?? null, dto.defaultRoleId ?? null],
    );
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.access_changed', target: project.key, details: { ...dto } });
    return this.get(ctx, key);
  }

  /** Adds a workspace member to the project with a role, or changes their role or end date. */
  async setMember(ctx: RequestContext, key: string, userId: string, grant: Grant) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const role = await this.role(project.id, grant.roleId);
    const user = await this.user(ctx, userId);
    checkEnd(grant.expiresAt);
    const { rows } = await this.db.query(
      `INSERT INTO project_members (project_id, user_id, role_id, expires_at, added_by) VALUES ($1, $2, $3, $4, $6)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id,
         expires_at = CASE WHEN $5 THEN EXCLUDED.expires_at ELSE project_members.expires_at END
       RETURNING (xmax = 0) AS added, expires_at`,
      [project.id, userId, grant.roleId, grant.expiresAt ?? null, grant.expiresAt !== undefined, ctx.actor],
    );
    await this.audit.record({
      workspaceId: ctx.workspaceId,
      action: rows[0].added ? 'project.member_added' : 'project.member_changed',
      target: project.key,
      details: { member: user.email, role: role.name, ...(rows[0].expires_at ? { until: rows[0].expires_at } : {}) },
    });
    return this.get(ctx, key);
  }

  /** Shuts one person out, whatever their groups or the open project would give them. */
  async block(ctx: RequestContext, key: string, userId: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const user = await this.user(ctx, userId);
    if (userId === ctx.userId) throw new BadRequestException("you can't block yourself");
    if (user.role === 'owner') throw new BadRequestException(`${user.email} is a workspace owner, and owners can open every project`);
    await this.db.query(
      `INSERT INTO project_members (project_id, user_id, role_id, added_by) VALUES ($1, $2, NULL, $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role_id = NULL, expires_at = NULL, added_by = EXCLUDED.added_by, added_at = now()`,
      [project.id, userId, ctx.actor],
    );
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.member_blocked', target: project.key, details: { member: user.email } });
    return this.get(ctx, key);
  }

  /** Gives everyone in a group a role in the project, or changes the group's role or end date. */
  async setGroup(ctx: RequestContext, key: string, groupId: string, grant: Grant) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const role = await this.role(project.id, grant.roleId);
    const { rows: group } = await this.db.query('SELECT name FROM user_groups WHERE id = $1 AND workspace_id = $2', [groupId, ctx.workspaceId]);
    if (!group[0]) throw new NotFoundException('that group is not in this workspace');
    checkEnd(grant.expiresAt);
    const { rows } = await this.db.query(
      `INSERT INTO project_groups (project_id, group_id, role_id, expires_at, added_by) VALUES ($1, $2, $3, $4, $6)
       ON CONFLICT (project_id, group_id) DO UPDATE SET role_id = EXCLUDED.role_id,
         expires_at = CASE WHEN $5 THEN EXCLUDED.expires_at ELSE project_groups.expires_at END
       RETURNING (xmax = 0) AS added, expires_at`,
      [project.id, groupId, grant.roleId, grant.expiresAt ?? null, grant.expiresAt !== undefined, ctx.actor],
    );
    await this.audit.record({
      workspaceId: ctx.workspaceId,
      action: rows[0].added ? 'project.group_added' : 'project.group_changed',
      target: project.key,
      details: { group: group[0].name, role: role.name, ...(rows[0].expires_at ? { until: rows[0].expires_at } : {}) },
    });
    return this.get(ctx, key);
  }

  async removeGroup(ctx: RequestContext, key: string, groupId: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      'DELETE FROM project_groups pg USING user_groups g WHERE pg.project_id = $1 AND pg.group_id = $2 AND g.id = pg.group_id RETURNING g.name',
      [project.id, groupId],
    );
    if (!rows[0]) throw new NotFoundException('that group is not in this project');
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.group_removed', target: project.key, details: { group: rows[0].name } });
    return this.get(ctx, key);
  }

  /** Whether someone gets in, with what, and the one rule that decided. Only administrators may ask about others. */
  async check(ctx: RequestContext, key: string, userId: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (userId !== ctx.userId) {
      const me = await accessFor(this.db, ctx.workspaceId, ctx.userId, project.key);
      if (!me?.permissions.includes('administer')) throw new ForbiddenException("only the project's administrators can check someone else's access");
    }
    const user = await this.user(ctx, userId);
    const a = (await accessFor(this.db, ctx.workspaceId, userId, project.key))!;
    return {
      person: { id: userId, name: user.name, email: user.email, workspaceRole: user.role },
      canOpen: a.permissions.includes('browse'),
      via: a.via, role: a.role, permissions: a.permissions, expiresAt: a.expiresAt,
      reason: explain(a, user.name || user.email, project.key, user.role),
    };
  }

  /**
   * Copies another project's access here: open or private, roles, people and groups. Roles are matched by
   * name. People and groups only this project has stay, and so does the caller's own role.
   */
  async copy(ctx: RequestContext, key: string, from: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const theirs = await accessFor(this.db, ctx.workspaceId, ctx.userId, from);
    if (!theirs?.permissions.includes('browse')) throw new NotFoundException(`project ${from.toUpperCase()} not found`);
    if (!theirs.permissions.includes('administer')) throw new ForbiddenException(`you need to administer ${theirs.key} to copy its access`);
    const source = await projectByKey(this.db, ctx.workspaceId, theirs.key);
    if (source.id === project.id) throw new BadRequestException('pick another project to copy from');
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO project_roles (project_id, name, description, permissions, position)
         SELECT $1, name, description, permissions, position FROM project_roles WHERE project_id = $2
         ON CONFLICT (project_id, lower(btrim(name))) DO UPDATE SET description = EXCLUDED.description, permissions = EXCLUDED.permissions`,
        [project.id, source.id],
      );
      const same = `(SELECT t.id FROM project_roles t JOIN project_roles s ON lower(btrim(s.name)) = lower(btrim(t.name)) WHERE t.project_id = $1 AND s.id = x.role_id)`;
      await tx.query(
        `INSERT INTO project_members (project_id, user_id, role_id, expires_at, added_by)
         SELECT $1, x.user_id, ${same}, x.expires_at, $3 FROM project_members x WHERE x.project_id = $2 AND x.user_id <> $4
         ON CONFLICT (project_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id, expires_at = EXCLUDED.expires_at`,
        [project.id, source.id, ctx.actor, ctx.userId],
      );
      await tx.query(
        `INSERT INTO project_groups (project_id, group_id, role_id, expires_at, added_by)
         SELECT $1, x.group_id, ${same}, x.expires_at, $3 FROM project_groups x WHERE x.project_id = $2
         ON CONFLICT (project_id, group_id) DO UPDATE SET role_id = EXCLUDED.role_id, expires_at = EXCLUDED.expires_at`,
        [project.id, source.id, ctx.actor],
      );
      await tx.query(
        `UPDATE projects p SET access = x.access, default_role_id = COALESCE((SELECT t.id FROM project_roles t JOIN project_roles s
             ON lower(btrim(s.name)) = lower(btrim(t.name)) WHERE t.project_id = $1 AND s.id = x.default_role_id), p.default_role_id)
         FROM projects x WHERE p.id = $1 AND x.id = $2`,
        [project.id, source.id],
      );
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.access_copied', target: project.key, details: { from: source.key } }, tx);
    });
    return this.get(ctx, key);
  }

  async removeMember(ctx: RequestContext, key: string, userId: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `DELETE FROM project_members m USING users u WHERE m.project_id = $1 AND m.user_id = $2 AND u.id = m.user_id RETURNING u.email`,
      [project.id, userId],
    );
    if (!rows[0]) throw new NotFoundException('that person is not a member of this project');
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.member_removed', target: project.key, details: { member: rows[0].email } });
    return this.get(ctx, key);
  }

  async createRole(ctx: RequestContext, key: string, dto: RoleInput) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    try {
      await this.db.query(
        `INSERT INTO project_roles (project_id, name, description, permissions, position)
         VALUES ($1, btrim($2), $3, $4, (SELECT COALESCE(max(position) + 1, 0) FROM project_roles WHERE project_id = $1))`,
        [project.id, dto.name, dto.description ?? '', withBrowse(dto.permissions)],
      );
    } catch (err) {
      if (isUnique(err)) throw new ConflictException(`there is already a role named "${dto.name}"`);
      throw err;
    }
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.role_created', target: project.key, details: { role: dto.name, permissions: dto.permissions } });
    return this.get(ctx, key);
  }

  async updateRole(ctx: RequestContext, key: string, roleId: string, dto: Partial<RoleInput>) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const before = await this.role(project.id, roleId);
    try {
      await this.db.query(
        `UPDATE project_roles SET name = COALESCE(btrim($2), name), description = COALESCE($3, description),
                permissions = COALESCE($4, permissions) WHERE id = $1`,
        [roleId, dto.name ?? null, dto.description ?? null, dto.permissions ? withBrowse(dto.permissions) : null],
      );
    } catch (err) {
      if (isUnique(err)) throw new ConflictException(`there is already a role named "${dto.name}"`);
      throw err;
    }
    await this.audit.record({
      workspaceId: ctx.workspaceId, action: 'project.role_changed', target: project.key,
      details: { role: before.name, ...(dto.name && dto.name !== before.name ? { renamed: dto.name } : {}), ...(dto.permissions ? { from: before.permissions, to: dto.permissions } : {}) },
    });
    return this.get(ctx, key);
  }

  /** Removes a role; its members move to another role first. */
  async removeRole(ctx: RequestContext, key: string, roleId: string, moveTo?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const role = await this.role(project.id, roleId);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query('SELECT default_role_id FROM projects WHERE id = $1 FOR UPDATE', [project.id]);
      if (rows[0].default_role_id === roleId) {
        throw new BadRequestException(`"${role.name}" is the role everyone gets in this open project; pick another default first`);
      }
      const { rows: used } = await tx.query(
        `SELECT (SELECT count(*) FROM project_members WHERE role_id = $1)::int + (SELECT count(*) FROM project_groups WHERE role_id = $1)::int AS n`, [roleId],
      );
      if (used[0].n) {
        if (!moveTo || moveTo === roleId) throw new BadRequestException(`${used[0].n} people or groups have the "${role.name}" role; say which role they move to`);
        await this.role(project.id, moveTo);
        await tx.query('UPDATE project_groups SET role_id = $2 WHERE role_id = $1', [roleId, moveTo]);
        await tx.query('UPDATE project_members SET role_id = $2 WHERE role_id = $1', [roleId, moveTo]);
      }
      await tx.query('DELETE FROM project_roles WHERE id = $1', [roleId]);
    });
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.role_removed', target: project.key, details: { role: role.name } });
    return this.get(ctx, key);
  }

  private async user(ctx: RequestContext, userId: string): Promise<{ name: string; email: string; role: string }> {
    const { rows } = await this.db.query('SELECT name, email, role FROM users WHERE id = $1 AND workspace_id = $2 AND deactivated_at IS NULL', [
      userId, ctx.workspaceId,
    ]);
    if (!rows[0]) throw new NotFoundException('that person is not in this workspace');
    return rows[0];
  }

  private async role(projectId: string, roleId: string): Promise<{ name: string; permissions: Permission[] }> {
    const { rows } = await this.db.query('SELECT name, permissions FROM project_roles WHERE id = $1 AND project_id = $2', [roleId, projectId]);
    if (!rows[0]) throw new NotFoundException('that role is not in this project');
    return rows[0];
  }
}

/** Every role can at least browse: a role that can edit but not see makes no sense. */
function withBrowse(perms: Permission[]): Permission[] {
  return PERMISSIONS.filter((p) => p === 'browse' || perms.includes(p));
}

/** An end date must be ahead; to end access now, remove the person or group. */
function checkEnd(at: string | null | undefined) {
  if (at && new Date(at).getTime() <= Date.now()) throw new BadRequestException('the end date has passed; pick a later one, or remove them to end it now');
}

/** One sentence on why someone can or can't open a project, and what would change it. */
export function explain(a: Pick<ProjectAccess, 'via' | 'role' | 'expiresAt'>, who: string, key: string, workspaceRole: string): string {
  const day = a.expiresAt ? new Date(a.expiresAt).toISOString().slice(0, 10) : '';
  const until = day ? `, until ${day}` : '';
  const reading = workspaceRole === 'viewer' ? ' As a workspace viewer they can only look.' : '';
  switch (a.via) {
    case 'owner':
      return `${who} is a workspace owner, and owners can open every project.`;
    case 'person':
      return `${who} was added to ${key} as ${a.role}${until}.${reading}`;
    case 'group':
      return `${who} gets in through a group: ${a.role}${until}.${reading}`;
    case 'everyone':
      return `${key} is open, so everyone in the workspace gets in as ${a.role}.${reading}`;
    case 'blocked':
      return `${who} is blocked from ${key}. That wins over groups and open access. Remove the block to let them in.`;
    case 'ended':
      return `${who}'s access to ${key} ended on ${day}. Set a new date to let them back in.`;
    case 'none':
      return `Nothing gives ${who} access to ${key}. Add them, or a group they are in.`;
  }
}

/**
 * Whether the caller may change who is in a group. A group opens projects, so only someone who runs
 * all of those projects may: otherwise a workspace admin could let themselves in through it.
 */
export async function runsAllProjectsOf(db: Queryable, ctx: RequestContext, groupId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT NOT EXISTS (SELECT 1 FROM project_groups pg WHERE pg.group_id = $1
       AND NOT 'administer' = ANY(project_permissions(pg.project_id, $2))) AS ok`,
    [groupId, ctx.userId],
  );
  return rows[0].ok;
}
