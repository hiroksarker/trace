import { AuditService } from '../audit/audit.service.js';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService, type Queryable } from '../db/db.service.js';
import type { RequestContext } from '../common/context.js';
import { accessFor, browsable } from '../access/access.guard.js';
import { recordHistory } from '../common/history.js';
import { velocity } from './sprints.js';
import type { CreateProjectDto, CreateReleaseDto, CreateSprintDto } from './projects.dto.js';

export interface ProjectRow {
  id: string;
  workspace_id: string;
  key: string;
  name: string;
}

/** Finds a project by its key inside the caller's workspace, or throws 404. */
export async function projectByKey(db: Queryable, workspaceId: string, key: string): Promise<ProjectRow> {
  const { rows } = await db.query(
    'SELECT id, workspace_id, key, name FROM projects WHERE workspace_id = $1 AND key = $2',
    [workspaceId, key.toUpperCase()],
  );
  if (!rows[0]) throw new NotFoundException(`project ${key} not found`);
  return rows[0] as ProjectRow;
}

const isUniqueViolation = (err: unknown) => (err as { code?: string }).code === '23505';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  async create(ctx: RequestContext, dto: CreateProjectDto) {
    try {
      const { rows } = await this.db.query(
        'INSERT INTO projects (workspace_id, key, name, access) VALUES ($1, $2, $3, $4) RETURNING id, key, name, access, created_at',
        // Nobody gets into a new project without being added, unless its creator opens it.
        [ctx.workspaceId, dto.key, dto.name, dto.access ?? 'private'],
      );
      // Whoever creates a project administers it, as a Jira project lead does.
      await this.db.query(
        `INSERT INTO project_members (project_id, user_id, role_id, added_by)
         SELECT $1, $2, id, $3 FROM project_roles WHERE project_id = $1 AND name = 'Administrator'`,
        [rows[0].id, ctx.userId, ctx.actor],
      );
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.created', target: dto.key, details: { name: dto.name, access: rows[0].access } });
      return rows[0];
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(`project key ${dto.key} is taken`);
      throw err;
    }
  }

  /** Deletes a project with its tickets, tests, pages and files. Nothing brings it back but a backup. */
  async remove(ctx: RequestContext, key: string, confirm: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (confirm.trim().toUpperCase() !== project.key) throw new BadRequestException(`type ${project.key} to delete this project`);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT (SELECT count(*)::int FROM work_items WHERE project_id = $1) AS tickets,
                (SELECT count(*)::int FROM test_cases WHERE project_id = $1) AS cases`,
        [project.id],
      );
      // Everything in a project hangs off its row and goes with it.
      await tx.query('DELETE FROM projects WHERE id = $1', [project.id]);
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.deleted', target: project.key, details: { name: project.name, ...rows[0] } }, tx);
    });
    return { deleted: project.key };
  }

  async list(ctx: RequestContext) {
    const { rows } = await this.db.query(
      `SELECT p.id, p.key, p.name, p.access, p.created_at FROM projects p WHERE p.workspace_id = $1 AND ${browsable(ctx.userId)} ORDER BY p.key`,
      [ctx.workspaceId],
    );
    return rows;
  }

  async get(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [releases, sprints, productGoal] = await Promise.all([
      this.db.query('SELECT id, name, target_date, status, archived FROM releases WHERE project_id = $1 ORDER BY created_at', [project.id]),
      // A sprint is active when Jira says so, or, without a state, while today is inside its dates.
      this.db.query(
        `SELECT id, name, goal, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, state,
                started_at, completed_at, report, goal_outcome, product_goal_id,
                COALESCE(state = 'active', state IS NULL AND current_date BETWEEN starts_on AND ends_on, false) AS active
         FROM sprints WHERE project_id = $1 ORDER BY starts_on NULLS LAST, created_at, name`,
        [project.id],
      ),
      // The Product Goal the backlog works toward, shown above the backlog and in sprint planning.
      this.db.query(
        `SELECT id, statement, measure, state, note, created_by, created_at, closed_at FROM product_goals WHERE project_id = $1 AND state = 'active'`,
        [project.id],
      ).then((r) => r.rows[0] ?? null),
    ]);
    const access = await accessFor(this.db, ctx.workspaceId, ctx.userId, project.key);
    return {
      id: project.id, key: project.key, name: project.name, releases: releases.rows,
      // A closed sprint's report stays on the sprint's own page; the project carries the velocity it gives.
      sprints: sprints.rows.map(({ report: _report, ...s }) => s),
      velocity: velocity(sprints.rows.filter((s) => s.completed_at).map((s) => ({ name: s.name, completed_at: new Date(s.completed_at).toISOString(), report: s.report }))),
      productGoal,
      role: access?.role ?? null, permissions: access?.permissions ?? [],
    };
  }

  async createRelease(ctx: RequestContext, key: string, dto: CreateReleaseDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (dto.driverId) await this.member(ctx, dto.driverId);
    try {
      const { rows } = await this.db.query(
        `INSERT INTO releases (project_id, name, target_date, start_date, description, driver_id) VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, name, target_date, status`,
        [project.id, dto.name.trim(), dto.targetDate ?? null, dto.startDate ?? null, dto.description?.trim() ?? '', dto.driverId ?? null],
      );
      await recordHistory(this.db, { projectId: project.id, entityType: 'release', entityId: rows[0].id, actor: ctx.actor, action: 'created', changes: { name: rows[0].name } });
      return rows[0];
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(`release ${dto.name} already exists`);
      throw err;
    }
  }

  /** Throws unless the user is a member of the caller's workspace. */
  async member(ctx: RequestContext, userId: string) {
    const { rows } = await this.db.query('SELECT 1 FROM users WHERE id = $1 AND workspace_id = $2', [userId, ctx.workspaceId]);
    if (!rows[0]) throw new NotFoundException(`member ${userId} not found`);
  }

  async createSprint(ctx: RequestContext, key: string, dto: CreateSprintDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `INSERT INTO sprints (project_id, name, goal, starts_on, ends_on, state) VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, goal, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, state`,
      [project.id, dto.name, dto.goal?.trim() ?? '', dto.startsOn ?? null, dto.endsOn ?? null, dto.future ? 'future' : null],
    );
    return rows[0];
  }
}
