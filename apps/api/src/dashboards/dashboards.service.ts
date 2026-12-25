import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { accessFor, hiddenProjects, namesProject } from '../access/access.guard.js';
import { projectByKey } from '../projects/projects.service.js';
import { BASE, SearchService } from '../query/search.service.js';
import { ReleasesService } from '../releases/releases.controller.js';
import { fillDays, GROUP_BY, parseWidgets, sortGroups, type TrendPoint, type Widget } from './widgets.js';

export interface DashboardInput {
  name: string;
  shared?: boolean;
  widgets: unknown;
}

/** The status an item had at the end of day `d`, read back from its history. */
const STATUS_AT = `COALESCE(
  (SELECT h.changes->'status'->>'to' FROM history h
    WHERE h.entity_type = 'work_item' AND h.entity_id = i.id AND h.changes ? 'status' AND h.at < d.day + 1
    ORDER BY h.at DESC LIMIT 1),
  (SELECT h.changes->'status'->>'from' FROM history h
    WHERE h.entity_type = 'work_item' AND h.entity_id = i.id AND h.changes ? 'status'
    ORDER BY h.at ASC LIMIT 1),
  i.status)`;

interface Hidden {
  projects: { id: string; key: string }[];
  releases: Set<string>;
}

/** Whether any widget names a hidden project, in its query, its project or its release. */
function about(widgets: Widget[], hidden: Hidden): boolean {
  return widgets.some((w) => {
    const { query, project, releaseId } = w as { query?: string; project?: string; releaseId?: string };
    return namesProject(query, hidden.projects) || hidden.projects.some((p) => p.key === project?.toUpperCase()) || (releaseId ? hidden.releases.has(releaseId) : false);
  });
}

@Injectable()
export class DashboardsService {
  constructor(
    private readonly db: DbService,
    private readonly search: SearchService,
    private readonly releases: ReleasesService,
  ) {}

  async list(ctx: RequestContext) {
    const { rows } = await this.db.query(
      `SELECT d.id, d.name, d.shared, d.widgets, d.updated_at,
              u.email AS owner, d.owner_id = $2 AS mine
       FROM dashboards d JOIN users u ON u.id = d.owner_id
       WHERE d.workspace_id = $1 AND (d.shared OR d.owner_id = $2) ORDER BY d.name`,
      [ctx.workspaceId, ctx.userId],
    );
    const hidden = await this.hidden(ctx);
    return rows.filter((d) => d.mine || !about(d.widgets, hidden)).map((d) => ({ ...d, widgets: d.widgets.length }));
  }

  /** Projects the caller can't browse, with their releases: a shared dashboard about one of them isn't for the caller. */
  private async hidden(ctx: RequestContext): Promise<Hidden> {
    const projects = await hiddenProjects(this.db, ctx.workspaceId, ctx.userId);
    if (!projects.length) return { projects, releases: new Set() };
    const { rows } = await this.db.query('SELECT id FROM releases WHERE project_id = ANY($1)', [projects.map((p) => p.id)]);
    return { projects, releases: new Set(rows.map((r) => r.id as string)) };
  }

  async create(ctx: RequestContext, input: DashboardInput) {
    const widgets = this.check(ctx, input.widgets);
    try {
      const { rows } = await this.db.query(
        `INSERT INTO dashboards (workspace_id, owner_id, name, shared, widgets) VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [ctx.workspaceId, ctx.userId, input.name, input.shared ?? false, JSON.stringify(widgets)],
      );
      return this.get(ctx, rows[0].id);
    } catch (err) {
      throw this.duplicate(err, input.name);
    }
  }

  async update(ctx: RequestContext, id: string, input: DashboardInput) {
    await this.editable(ctx, id);
    const widgets = this.check(ctx, input.widgets);
    try {
      await this.db.query(
        `UPDATE dashboards SET name = $2, shared = $3, widgets = $4, updated_at = now() WHERE id = $1`,
        [id, input.name, input.shared ?? false, JSON.stringify(widgets)],
      );
    } catch (err) {
      throw this.duplicate(err, input.name);
    }
    return this.get(ctx, id);
  }

  async remove(ctx: RequestContext, id: string) {
    await this.editable(ctx, id);
    await this.db.query('DELETE FROM dashboards WHERE id = $1', [id]);
    return { deleted: id };
  }

  /** The dashboard with live data for every widget. A widget that fails shows its error alone. */
  async get(ctx: RequestContext, id: string) {
    const d = await this.load(ctx, id);
    const widgets = await Promise.all((d.widgets as Widget[]).map((w) => this.render(ctx, w)));
    return {
      id: d.id, name: d.name, shared: d.shared, owner: d.owner, mine: d.owner_id === ctx.userId,
      canEdit: this.canEdit(ctx, d), updatedAt: d.updated_at, widgets,
    };
  }

  /** Data for one widget that is not saved yet, for the builder's preview. */
  async preview(ctx: RequestContext, widget: unknown) {
    const [w] = this.check(ctx, [widget]);
    return this.render(ctx, w);
  }

  // ---- widgets ----

  private async render(ctx: RequestContext, w: Widget) {
    try {
      return { ...w, data: await this.data(ctx, w) };
    } catch (err) {
      const message = err instanceof HttpException ? messageOf(err) : 'this widget could not be loaded';
      if (!(err instanceof HttpException)) console.error('dashboard widget failed', err);
      return { ...w, error: message };
    }
  }

  private async data(ctx: RequestContext, w: Widget) {
    switch (w.type) {
      case 'count':
        return { count: await this.search.count(this.db, ctx, w.query) };
      case 'list': {
        const r = await this.search.search(ctx, w.query, w.limit);
        return {
          total: r.total,
          items: r.items.map((i: any) => ({
            ref: i.ref, title: i.title, type: i.type, status: i.status, priority: i.priority, assignee: i.assignee,
          })),
        };
      }
      case 'breakdown': {
        const q = this.search.visible(ctx, this.search.compile(ctx, w.query));
        const { rows } = await this.db.query(
          `SELECT g.key, count(*)::int AS n FROM (SELECT ${GROUP_BY[w.groupBy]} AS key ${BASE} AND (${q.where})) g GROUP BY 1`,
          [ctx.workspaceId, ...q.params],
        );
        const groups = sortGroups(w.groupBy, rows);
        // Items can be in several components, so their groups add up to more than the items.
        const total = w.groupBy === 'component' ? await this.search.count(this.db, ctx, w.query) : groups.reduce((s, g) => s + g.n, 0);
        return { total, groups };
      }
      case 'trend':
        return { points: await this.trend(ctx, w.query, w.days) };
      case 'runs': {
        const project = await projectByKey(this.db, ctx.workspaceId, w.project);
        await this.canBrowse(ctx, project.key);
        const { rows } = await this.db.query(
          `SELECT run.number, run.name, run.source, run.created_at,
                  count(r.id) FILTER (WHERE r.status = 'passed')::int AS passed,
                  count(r.id) FILTER (WHERE r.status = 'failed')::int AS failed,
                  count(r.id) FILTER (WHERE r.status IN ('blocked', 'skipped'))::int AS other,
                  count(r.id) FILTER (WHERE r.status = 'untested')::int AS untested
           FROM test_runs run LEFT JOIN test_results r ON r.run_id = run.id
           WHERE run.project_id = $1 GROUP BY run.id ORDER BY run.number DESC LIMIT $2`,
          [project.id, w.limit],
        );
        return {
          runs: rows.reverse().map(({ number, ...r }) => ({ ...r, ref: formatRef('run', project.key, number) })),
        };
      }
      case 'readiness': {
        const { rows: rel } = await this.db.query(
          `SELECT p.key FROM releases r JOIN projects p ON p.id = r.project_id WHERE r.id = $1 AND p.workspace_id = $2`,
          [w.releaseId, ctx.workspaceId],
        );
        if (!rel[0]) throw new NotFoundException(`release ${w.releaseId} not found`);
        await this.canBrowse(ctx, rel[0].key);
        const r = await this.releases.readiness(ctx, w.releaseId);
        return { release: r.release.name, score: r.score, verdict: r.verdict, reasons: r.reasons };
      }
    }
  }

  /**
   * For each of the last `days` days: how many matching items were open at the end of
   * the day (created by then and not done), and how many were created and finished
   * that day. Status comes from history, so reopened items count as open again.
   */
  private async trend(ctx: RequestContext, query: string, days: number): Promise<TrendPoint[]> {
    const q = this.search.visible(ctx, this.search.compile(ctx, query));
    const n = q.params.length + 2;
    const { rows } = await this.db.query(
      `WITH i AS (SELECT w.id, w.created_at, w.status ${BASE} AND (${q.where})),
       d AS (SELECT generate_series(current_date - ($${n}::int - 1), current_date, interval '1 day')::date AS day)
       SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
              count(i.id) FILTER (WHERE i.created_at < d.day + 1 AND ${STATUS_AT} <> 'done')::int AS open,
              count(i.id) FILTER (WHERE i.created_at::date = d.day)::int AS created,
              count(i.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM history h WHERE h.entity_type = 'work_item' AND h.entity_id = i.id
                  AND h.changes->'status'->>'to' = 'done' AND h.at::date = d.day))::int AS done
       FROM d LEFT JOIN i ON TRUE GROUP BY d.day ORDER BY d.day`,
      [ctx.workspaceId, ...q.params, days],
    );
    const today = rows.length ? rows[rows.length - 1].day : new Date().toISOString().slice(0, 10);
    return fillDays(rows, days, today);
  }

  // ---- helpers ----

  /** Validates widget shapes and every TQL query, so a saved dashboard always loads. */
  private check(ctx: RequestContext, input: unknown): Widget[] {
    const { widgets, errors } = parseWidgets(input);
    if (errors) throw new BadRequestException({ message: 'some widgets are not valid', errors });
    for (const [i, w] of widgets!.entries()) {
      if (!('query' in w)) continue;
      try {
        this.search.compile(ctx, w.query);
      } catch (err) {
        throw new BadRequestException({ message: `widget "${w.title}" (${i + 1}): ${messageOf(err as HttpException)}` });
      }
    }
    return widgets!;
  }

  /** A widget may only read a project the caller can browse, so a private project stays private. */
  private async canBrowse(ctx: RequestContext, key: string) {
    const access = await accessFor(this.db, ctx.workspaceId, ctx.userId, key);
    if (!access?.permissions.includes('browse')) throw new NotFoundException(`project ${key} not found`);
  }

  private async load(ctx: RequestContext, id: string) {
    const { rows } = await this.db.query(
      `SELECT d.*, u.email AS owner FROM dashboards d JOIN users u ON u.id = d.owner_id
       WHERE d.id = $1 AND d.workspace_id = $2 AND (d.shared OR d.owner_id = $3)`,
      [id, ctx.workspaceId, ctx.userId],
    );
    if (!rows[0] || (rows[0].owner_id !== ctx.userId && about(rows[0].widgets, await this.hidden(ctx)))) {
      throw new NotFoundException(`dashboard ${id} not found`);
    }
    return rows[0];
  }

  private canEdit(ctx: RequestContext, d: { owner_id: string }) {
    return d.owner_id === ctx.userId || ctx.role === 'admin' || ctx.role === 'owner';
  }

  private async editable(ctx: RequestContext, id: string) {
    const d = await this.load(ctx, id);
    if (!this.canEdit(ctx, d)) throw new ForbiddenException('only its owner or an admin can change this dashboard');
    return d;
  }

  private duplicate(err: unknown, name: string) {
    if ((err as { code?: string }).code === '23505') return new ConflictException(`you already have a dashboard named "${name}"`);
    return err;
  }
}

function messageOf(err: HttpException): string {
  const body = err.getResponse();
  if (typeof body === 'string') return body;
  const m = (body as { message?: unknown }).message;
  return Array.isArray(m) ? m.join('; ') : String(m ?? err.message);
}
