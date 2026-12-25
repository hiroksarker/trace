import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { compile, TqlError } from './tql.js';
import { browsable, hiddenProjects, namesProject } from '../access/access.guard.js';

/**
 * Work items joined with everything TQL can filter on. `$1` is the workspace id.
 * `cov.level` is none, partial or full for items with acceptance criteria, else NULL.
 */
export const BASE = `
  FROM work_items w
  JOIN projects p ON p.id = w.project_id
  LEFT JOIN work_items parent ON parent.id = w.parent_id
  LEFT JOIN users u ON u.id = w.assignee_id
  LEFT JOIN releases r ON r.id = w.release_id
  LEFT JOIN sprints s ON s.id = w.sprint_id
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM criterion_coverage cc WHERE cc.criterion_id = c.id))::int AS covered
    FROM acceptance_criteria c WHERE c.work_item_id = w.id
  ) cnt ON TRUE
  CROSS JOIN LATERAL (
    SELECT CASE WHEN cnt.total = 0 THEN NULL WHEN cnt.covered = 0 THEN 'none'
                WHEN cnt.covered < cnt.total THEN 'partial' ELSE 'full' END AS level
  ) cov
  WHERE p.workspace_id = $1`;

const COLUMNS = `w.id, w.number, w.type, w.title, w.status, w.priority, w.severity, w.claimed_by, w.labels,
  (SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id) AS state,
  (SELECT it.name FROM item_types it WHERE it.id = w.item_type_id) AS issue_type,
  ARRAY(SELECT c.name FROM work_item_components wc JOIN components c ON c.id = wc.component_id
        WHERE wc.work_item_id = w.id ORDER BY lower(c.name)) AS components,
  w.created_at, w.updated_at, p.key AS project_key, parent.number AS parent_number,
  u.email AS assignee, r.name AS release, s.name AS sprint,
  cov.level AS coverage, cnt.total AS criteria_total, cnt.covered AS criteria_covered`;

function present(row: any) {
  const { project_key, number, parent_number, ...rest } = row;
  return {
    ref: formatRef('item', project_key, number),
    ...rest,
    parent_ref: parent_number ? formatRef('item', project_key, parent_number) : null,
  };
}

@Injectable()
export class SearchService {
  constructor(private readonly db: DbService) {}

  /** Compiles TQL for use after `BASE`, whose `$1` is the workspace id; bad queries become 400s. */
  compile(ctx: RequestContext, query: string) {
    try {
      return compile(query, { userId: ctx.userId, paramOffset: 1 });
    } catch (err) {
      if (err instanceof TqlError) throw new BadRequestException({ message: err.message, position: err.position });
      throw err;
    }
  }

  /** Runs a TQL query over the projects the caller can browse. */
  async search(ctx: RequestContext, query: string, limit = 100) {
    const q = this.visible(ctx, this.compile(ctx, query));
    const [{ rows }, { rows: count }] = await Promise.all([
      this.db.query(
        `SELECT ${COLUMNS} ${BASE} AND (${q.where}) ORDER BY ${q.orderBy} LIMIT ${Math.min(Math.max(limit, 1), 500)}`,
        [ctx.workspaceId, ...q.params],
      ),
      this.db.query(`SELECT count(*)::int AS n ${BASE} AND (${q.where})`, [ctx.workspaceId, ...q.params]),
    ]);
    return { query, total: count[0].n, items: rows.map(present) };
  }

  /** Counts matches without returning rows, for dashboard widgets. */
  async count(db: Queryable, ctx: RequestContext, query: string): Promise<number> {
    const q = this.visible(ctx, this.compile(ctx, query));
    const { rows } = await db.query(`SELECT count(*)::int AS n ${BASE} AND (${q.where})`, [ctx.workspaceId, ...q.params]);
    return rows[0].n;
  }

  /** Narrows a compiled query to the projects the caller can browse. */
  visible<T extends { where: string }>(ctx: RequestContext, q: T): T {
    return { ...q, where: `(${q.where}) AND ${browsable(ctx.userId)}` };
  }

  // ---- saved queries ----

  async listSaved(ctx: RequestContext) {
    const { rows } = await this.db.query(
      `SELECT q.id, q.name, q.query, q.shared, q.created_at, u.email AS owner, q.owner_id = $2 AS mine
       FROM saved_queries q JOIN users u ON u.id = q.owner_id
       WHERE q.workspace_id = $1 AND (q.shared OR q.owner_id = $2) ORDER BY q.name`,
      [ctx.workspaceId, ctx.userId],
    );
    const hidden = await hiddenProjects(this.db, ctx.workspaceId, ctx.userId);
    return rows.filter((q) => q.mine || !namesProject(q.query, hidden));
  }

  async save(ctx: RequestContext, name: string, query: string, shared = false) {
    this.compile(ctx, query); // refuse queries that do not parse
    try {
      const { rows } = await this.db.query(
        `INSERT INTO saved_queries (workspace_id, owner_id, name, query, shared) VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, query, shared, created_at`,
        [ctx.workspaceId, ctx.userId, name, query, shared],
      );
      return rows[0];
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictException(`you already have a query named "${name}"`);
      throw err;
    }
  }

  async deleteSaved(ctx: RequestContext, id: string) {
    const { rows } = await this.db.query('SELECT owner_id FROM saved_queries WHERE id = $1 AND workspace_id = $2', [
      id, ctx.workspaceId,
    ]);
    if (!rows[0]) throw new NotFoundException(`saved query ${id} not found`);
    const admin = ctx.role === 'admin' || ctx.role === 'owner';
    if (rows[0].owner_id !== ctx.userId && !admin) throw new ForbiddenException('only its owner or an admin can delete it');
    await this.db.query('DELETE FROM saved_queries WHERE id = $1', [id]);
    return { deleted: id };
  }
}
