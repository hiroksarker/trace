import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import { runsAllProjectsOf } from './access.service.js';

const isUnique = (err: unknown) => (err as { code?: string }).code === '23505';

/** Groups of people, such as "Contractors", that a project can let in with one role. */
@Injectable()
export class GroupsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** Every group with its size. Admins also see who is in it, and whether they may change it. */
  async list(ctx: RequestContext) {
    const admin = ctx.role === 'admin' || ctx.role === 'owner';
    const { rows } = await this.db.query(
      `SELECT g.id, g.name, g.description, count(u.id)::int AS people,
              CASE WHEN $2 THEN COALESCE(json_agg(json_build_object('id', u.id, 'name', u.name, 'email', u.email) ORDER BY lower(u.name))
                FILTER (WHERE u.id IS NOT NULL), '[]') END AS members,
              $2 AND NOT EXISTS (SELECT 1 FROM project_groups pg WHERE pg.group_id = g.id
                AND NOT 'administer' = ANY(project_permissions(pg.project_id, $3))) AS "canEdit"
       FROM user_groups g
       LEFT JOIN user_group_members gm ON gm.group_id = g.id
       LEFT JOIN users u ON u.id = gm.user_id AND u.deactivated_at IS NULL
       WHERE g.workspace_id = $1 GROUP BY g.id ORDER BY lower(g.name)`,
      [ctx.workspaceId, admin, ctx.userId],
    );
    return rows;
  }

  async create(ctx: RequestContext, name: string, description = '') {
    try {
      await this.db.query('INSERT INTO user_groups (workspace_id, name, description, created_by) VALUES ($1, btrim($2), $3, $4)', [
        ctx.workspaceId, name, description, ctx.actor,
      ]);
    } catch (err) {
      if (isUnique(err)) throw new ConflictException(`there is already a group named "${name}"`);
      throw err;
    }
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'group.created', target: name });
    return this.list(ctx);
  }

  async update(ctx: RequestContext, id: string, dto: { name?: string; description?: string }) {
    const group = await this.editable(ctx, id);
    try {
      await this.db.query('UPDATE user_groups SET name = COALESCE(btrim($2), name), description = COALESCE($3, description) WHERE id = $1', [
        id, dto.name ?? null, dto.description ?? null,
      ]);
    } catch (err) {
      if (isUnique(err)) throw new ConflictException(`there is already a group named "${dto.name}"`);
      throw err;
    }
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'group.changed', target: group.name, details: { ...dto } });
    return this.list(ctx);
  }

  async remove(ctx: RequestContext, id: string) {
    const group = await this.editable(ctx, id);
    await this.db.query('DELETE FROM user_groups WHERE id = $1', [id]);
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'group.removed', target: group.name });
    return this.list(ctx);
  }

  async addMember(ctx: RequestContext, id: string, userId: string) {
    const group = await this.editable(ctx, id);
    const { rows } = await this.db.query('SELECT email FROM users WHERE id = $1 AND workspace_id = $2 AND deactivated_at IS NULL', [userId, ctx.workspaceId]);
    if (!rows[0]) throw new NotFoundException('that person is not in this workspace');
    const { rowCount } = await this.db.query(
      'INSERT INTO user_group_members (group_id, user_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, userId, ctx.actor],
    );
    if (rowCount) await this.audit.record({ workspaceId: ctx.workspaceId, action: 'group.member_added', target: group.name, details: { member: rows[0].email } });
    return this.list(ctx);
  }

  async removeMember(ctx: RequestContext, id: string, userId: string) {
    const group = await this.editable(ctx, id);
    const { rows } = await this.db.query(
      'DELETE FROM user_group_members gm USING users u WHERE gm.group_id = $1 AND gm.user_id = $2 AND u.id = gm.user_id RETURNING u.email', [id, userId],
    );
    if (!rows[0]) throw new NotFoundException('that person is not in this group');
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'group.member_removed', target: group.name, details: { member: rows[0].email } });
    return this.list(ctx);
  }

  /** Who can open which project, for the projects the caller administers: a page to review access from. */
  async overview(ctx: RequestContext) {
    const { rows: projects } = await this.db.query(
      `SELECT p.id, p.key, p.name, p.access FROM projects p
       WHERE p.workspace_id = $1 AND 'administer' = ANY(project_permissions(p.id, $2)) ORDER BY p.key`,
      [ctx.workspaceId, ctx.userId],
    );
    const { rows: people } = await this.db.query(
      `SELECT u.id, u.name, u.email, u.role AS "workspaceRole",
              (SELECT json_object_agg(p.key, json_build_object('via', a.via, 'role', a.role, 'canOpen', 'browse' = ANY(a.permissions), 'expiresAt', a.expires_at))
                 FROM projects p CROSS JOIN LATERAL project_access(p.id, u.id) a WHERE p.id = ANY($2)) AS access
       FROM users u WHERE u.workspace_id = $1 AND u.deactivated_at IS NULL ORDER BY lower(u.name)`,
      [ctx.workspaceId, projects.map((p) => p.id)],
    );
    return { projects: projects.map(({ id: _id, ...p }) => p), people: people.map((u) => ({ ...u, access: u.access ?? {} })) };
  }

  private async editable(ctx: RequestContext, id: string): Promise<{ name: string }> {
    const { rows } = await this.db.query('SELECT name FROM user_groups WHERE id = $1 AND workspace_id = $2', [id, ctx.workspaceId]);
    if (!rows[0]) throw new NotFoundException('group not found');
    if (!(await runsAllProjectsOf(this.db, ctx, id))) {
      throw new ForbiddenException(`"${rows[0].name}" opens a project you don't administer, so ask one of its administrators or a workspace owner to change it`);
    }
    return rows[0];
  }
}
