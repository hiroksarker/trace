import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { BASE, SearchService } from '../query/search.service.js';
import type { Stage } from '../workflow/workflow.service.js';

export const MAX_BOARDS = 50;
export const MAX_COLUMNS = 30;

interface StateRef {
  id: string;
  name: string;
  stage: Stage;
}

export interface BoardColumn {
  name: string;
  states: StateRef[];
  /** Most cards the column should hold (a WIP limit); the board warns past it. */
  wip?: number | null;
}

export interface Board {
  id: string;
  name: string;
  /** TQL inside the project; '' shows all of its work. */
  query: string;
  /** scrum shows the running sprint; kanban shows open work and the last two weeks' done work, whatever the sprint. */
  mode: BoardMode;
  /** False while the board has one column per status and follows workflow changes. */
  custom: boolean;
  columns: BoardColumn[];
  /** Statuses in no column: their items stay off this board. */
  unmapped: StateRef[];
  position: number;
}

export interface ColumnInput {
  name: string;
  /** Status ids or names. */
  states: string[];
  /** A WIP limit; null or 0 for none. */
  wip?: number | null;
}

export const BOARD_MODES = ['scrum', 'kanban'] as const;
export type BoardMode = (typeof BOARD_MODES)[number];

interface BoardRow {
  id: string;
  name: string;
  query: string;
  mode: BoardMode;
  columns: { name: string; states: string[]; wip?: number | null }[] | null;
  position: number;
}

/** "  QA   lane " -> "QA lane". */
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');

/**
 * A board's columns against the project's statuses today. Statuses removed from the workflow
 * since the board was saved drop out; new ones are unmapped until someone places them.
 */
export function resolveColumns(stored: BoardRow['columns'], states: StateRef[]): Pick<Board, 'columns' | 'unmapped' | 'custom'> {
  if (!stored) return { custom: false, columns: states.map((s) => ({ name: s.name, states: [s] })), unmapped: [] };
  const byId = new Map(states.map((s) => [s.id, s]));
  const used = new Set<string>();
  const columns = stored.map((c) => ({
    name: c.name,
    wip: c.wip ?? null,
    states: c.states.flatMap((id) => {
      const s = byId.get(id);
      if (!s || used.has(id)) return [];
      used.add(id);
      return [s];
    }),
  }));
  return { custom: true, columns, unmapped: states.filter((s) => !used.has(s.id)) };
}

/** A project's boards, as in Jira: each one a filter and a set of columns over the same work. */
@Injectable()
export class BoardsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly search: SearchService,
  ) {}

  private async states(db: Queryable, projectId: string): Promise<StateRef[]> {
    const { rows } = await db.query('SELECT id, name, stage FROM workflow_states WHERE project_id = $1 ORDER BY position', [projectId]);
    return rows;
  }

  private async rows(db: Queryable, projectId: string): Promise<BoardRow[]> {
    const { rows } = await db.query(
      'SELECT id, name, query, mode, columns, position FROM boards WHERE project_id = $1 ORDER BY position, created_at', [projectId],
    );
    return rows;
  }

  private present(row: BoardRow, states: StateRef[]): Board {
    return { id: row.id, name: row.name, query: row.query, mode: row.mode, position: row.position, ...resolveColumns(row.columns, states) };
  }

  async list(ctx: RequestContext, key: string): Promise<Board[]> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [rows, states] = await Promise.all([this.rows(this.db, project.id), this.states(this.db, project.id)]);
    return rows.map((r) => this.present(r, states));
  }

  /** A board by id or name (any case), or a 404 that lists the project's boards. */
  private async find(db: Queryable, project: ProjectRow, idOrName: string): Promise<BoardRow> {
    const rows = await this.rows(db, project.id);
    const want = clean(idOrName).toLowerCase();
    const b = rows.find((r) => r.id === idOrName || r.name.toLowerCase() === want);
    if (!b) throw new NotFoundException(`${project.key} has no board "${idOrName}"; its boards: ${rows.map((r) => r.name).join(', ')}`);
    return b;
  }

  /**
   * One board, with `refs`: the items its filter lets in, or null when it has no filter.
   * Column placement is by each item's status, so the caller lays the cards out.
   */
  async get(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [row, states] = await Promise.all([this.find(this.db, project, id), this.states(this.db, project.id)]);
    const board = this.present(row, states);
    return { ...board, refs: board.query ? await this.matching(this.db, ctx, project, board.query) : null };
  }

  /** Refs of the project's items that match `query`. Also checks that the query runs. */
  private async matching(db: Queryable, ctx: RequestContext, project: ProjectRow, query: string): Promise<string[]> {
    let q;
    try {
      q = this.search.compile(ctx, query);
    } catch (err) {
      if (err instanceof BadRequestException) {
        const body = err.getResponse() as { message: string; position?: number };
        throw new BadRequestException({ ...body, message: `board filter: ${body.message}` });
      }
      throw err;
    }
    const { rows } = await db.query(
      `SELECT w.number ${BASE} AND w.project_id = $${q.params.length + 2} AND (${q.where}) ORDER BY w.number`,
      [ctx.workspaceId, ...q.params, project.id],
    );
    return rows.map((r) => formatRef('item', project.key, r.number));
  }

  /** Checks names and statuses; null keeps one column per status. */
  private async columns(db: Queryable, project: ProjectRow, input: ColumnInput[] | null | undefined) {
    if (input == null) return null;
    if (!input.length) throw new BadRequestException('a board needs at least one column; send columns: null for one per status');
    if (input.length > MAX_COLUMNS) throw new BadRequestException(`a board has at most ${MAX_COLUMNS} columns`);
    const states = await this.states(db, project.id);
    const names = new Set<string>();
    const placed = new Map<string, string>();
    return input.map((c) => {
      const name = clean(c.name);
      if (!name) throw new BadRequestException('every column needs a name');
      if (name.length > 40) throw new BadRequestException(`column "${name}" is longer than 40 characters`);
      if (names.has(name.toLowerCase())) throw new BadRequestException(`two columns are named "${name}"`);
      names.add(name.toLowerCase());
      const ids = (c.states ?? []).map((want) => {
        const s = states.find((x) => x.id === want || x.name.toLowerCase() === clean(want).toLowerCase());
        if (!s) throw new BadRequestException(`"${want}" is not a status in ${project.key}; use one of: ${states.map((x) => x.name).join(', ')}`);
        const other = placed.get(s.id);
        if (other !== undefined && other !== name) throw new BadRequestException(`"${s.name}" is in both "${other}" and "${name}"; a status goes in one column`);
        placed.set(s.id, name);
        return s.id;
      });
      const wip = c.wip ? Math.round(c.wip) : null;
      if (wip !== null && (wip < 1 || wip > 999)) throw new BadRequestException(`column "${name}" has a WIP limit of ${c.wip}; use 1 to 999, or none`);
      return { name, states: [...new Set(ids)], wip };
    });
  }

  async create(ctx: RequestContext, key: string, dto: { name: string; query?: string; mode?: BoardMode; columns?: ColumnInput[] | null }) {
    const name = clean(dto.name);
    if (!name) throw new BadRequestException('a board needs a name');
    const query = dto.query?.trim() ?? '';
    const result = await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const { rows: count } = await tx.query('SELECT count(*)::int AS n, coalesce(max(position), -1) + 1 AS next FROM boards WHERE project_id = $1', [project.id]);
      if (count[0].n >= MAX_BOARDS) throw new BadRequestException(`a project has at most ${MAX_BOARDS} boards`);
      if (query) await this.matching(tx, ctx, project, query);
      const columns = await this.columns(tx, project, dto.columns);
      const { rows } = await tx.query(
        `INSERT INTO boards (project_id, name, query, columns, position, created_by, mode)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING id`,
        [project.id, name, query, columns ? JSON.stringify(columns) : null, count[0].next, ctx.userId ?? null, dto.mode ?? 'scrum'],
      );
      if (!rows[0]) throw new ConflictException(`${project.key} already has a board named "${name}"`);
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'board.created', target: `${project.key}/${name}`,
        details: { query, columns: columns?.map((c) => c.name) ?? 'one per status' },
      }, tx);
      return { project, id: rows[0].id as string };
    });
    this.changed(ctx, result.project, name);
    return this.get(ctx, key, result.id);
  }

  /** Renames a board, changes its filter or columns, or moves it in the list (`position`); `columns: null` goes back to one per status. */
  async update(ctx: RequestContext, key: string, id: string, dto: { name?: string; query?: string; mode?: BoardMode; columns?: ColumnInput[] | null; position?: number }) {
    const result = await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const before = await this.find(tx, project, id);
      const name = dto.name === undefined ? before.name : clean(dto.name);
      if (!name) throw new BadRequestException('a board needs a name');
      const { rows: clash } = await tx.query(
        'SELECT 1 FROM boards WHERE project_id = $1 AND lower(btrim(name)) = lower($2) AND id <> $3', [project.id, name, before.id],
      );
      if (clash[0]) throw new ConflictException(`${project.key} already has a board named "${name}"`);
      const query = dto.query === undefined ? before.query : dto.query.trim();
      if (query && query !== before.query) await this.matching(tx, ctx, project, query);
      const columns = dto.columns === undefined ? before.columns : await this.columns(tx, project, dto.columns);
      const mode = dto.mode ?? before.mode;
      await tx.query('UPDATE boards SET name = $2, query = $3, columns = $4, mode = $5, updated_at = now() WHERE id = $1', [
        before.id, name, query, columns ? JSON.stringify(columns) : null, mode,
      ]);
      if (dto.position !== undefined) {
        // Moves the board to that place in the list (0 is first, the one the board page opens).
        const order = (await this.rows(tx, project.id)).map((r) => r.id).filter((x) => x !== before.id);
        order.splice(Math.max(0, Math.min(dto.position, order.length)), 0, before.id);
        await tx.query('UPDATE boards b SET position = o.i - 1 FROM unnest($1::uuid[]) WITH ORDINALITY o(id, i) WHERE b.id = o.id', [order]);
      }
      const changes: Record<string, unknown> = {};
      if (name !== before.name) changes.name = { from: before.name, to: name };
      if (query !== before.query) changes.query = { from: before.query, to: query };
      if (mode !== before.mode) changes.mode = { from: before.mode, to: mode };
      if (dto.position !== undefined && dto.position !== before.position) changes.position = { from: before.position, to: dto.position };
      if (dto.columns !== undefined) changes.columns = columns?.map((c) => `${c.name} (${c.states.length})`) ?? 'one per status';
      if (Object.keys(changes).length) {
        await this.audit.record({ workspaceId: ctx.workspaceId, action: 'board.changed', target: `${project.key}/${name}`, details: changes }, tx);
      }
      return { project, id: before.id as string };
    });
    this.changed(ctx, result.project, id);
    return this.get(ctx, key, result.id);
  }

  /** Removes a board. The project keeps at least one. */
  async remove(ctx: RequestContext, key: string, id: string) {
    const result = await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const gone = await this.find(tx, project, id);
      const { rows } = await tx.query('SELECT count(*)::int AS n FROM boards WHERE project_id = $1', [project.id]);
      if (rows[0].n <= 1) throw new BadRequestException(`"${gone.name}" is ${project.key}'s only board; add another before removing it`);
      await tx.query('DELETE FROM boards WHERE id = $1', [gone.id]);
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'board.removed', target: `${project.key}/${gone.name}`, details: { query: gone.query } }, tx);
      return { project, name: gone.name };
    });
    this.changed(ctx, result.project, result.name);
    return { removed: result.name };
  }

  private changed(ctx: RequestContext, project: ProjectRow, board: string) {
    this.events.publish({
      type: 'board.changed', workspaceId: ctx.workspaceId, projectKey: project.key, ref: project.key,
      entityId: project.id, actor: ctx.actor, data: { board },
    });
  }
}
