import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { BASE, SearchService } from '../query/search.service.js';
import { flow } from './flow.js';

export const FIELD_KINDS = ['text', 'long', 'select', 'multi', 'number', 'url', 'date', 'user'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export const MAX_FIELDS = 100;
/** Choices of one pick list; Jira's lists of partners or venues run long. */
export const MAX_OPTIONS = 300;
export const MAX_CHECKLISTS = 10;

export interface CustomField {
  id: string;
  name: string;
  kind: FieldKind;
  /** The choices of a pick list, single or multiple. */
  options: string[];
  /** Issue types (ids) that show the field; empty means every type. */
  item_types: string[];
  position: number;
}

export interface FieldInput {
  id?: string;
  name: string;
  kind: FieldKind;
  options?: string[];
  /** Issue type ids or names. */
  itemTypes?: string[];
}

export interface ChecklistInput {
  id?: string;
  name: string;
  items: string[];
  itemTypes?: string[];
}

export interface WorkSettings {
  /** Why finished work finished; the first is given to items that reach Done without one. */
  resolutions: string[];
  /** Most open items in progress or review per person; null for no limit. */
  personWipLimit: number | null;
  /** Statuses (ids) that count as complete in sprint reports and points, before Done. */
  sprintDoneStates: string[];
}

const clean = (s: string) => s.trim().replace(/\s+/g, ' ');

/** The project's custom fields, in order. */
export async function fieldsOf(db: Queryable, projectId: string): Promise<CustomField[]> {
  const { rows } = await db.query(
    'SELECT id, name, kind, options, item_types, position FROM custom_fields WHERE project_id = $1 ORDER BY position', [projectId],
  );
  return rows;
}

/**
 * Checks custom field values for an item, by field id or name: a select takes one of its
 * choices, a multiple pick list an array of them, a number a number, a link an http(s) address, a
 * date a day, a person a member (by id, email or name; kept as the id), text up to 2,000
 * characters and long text up to 20,000.
 * `null` or '' clears a value. Returns values keyed by field id, and each field's name.
 */
export async function cleanFieldValues(
  db: Queryable, projectId: string, input: Record<string, unknown>,
): Promise<{ values: Record<string, string | number | string[] | null>; names: Record<string, string> }> {
  const fields = await fieldsOf(db, projectId);
  const values: Record<string, string | number | string[] | null> = {};
  const names: Record<string, string> = {};
  for (const [key, raw] of Object.entries(input)) {
    const f = fields.find((x) => x.id === key || x.name.toLowerCase() === clean(key).toLowerCase());
    if (!f) throw new BadRequestException(`"${key}" is not a field in this project${fields.length ? `; fields: ${fields.map((x) => x.name).join(', ')}` : ''}`);
    names[f.id] = f.name;
    if (raw === null || raw === undefined || (typeof raw === 'string' && !raw.trim()) || (Array.isArray(raw) && !raw.length)) {
      values[f.id] = null;
      continue;
    }
    const choice = (v: string) => {
      const hit = f.options.find((o) => o.toLowerCase() === v.trim().toLowerCase());
      if (!hit) throw new BadRequestException(`${f.name} is one of ${f.options.map((o) => `"${o}"`).join(', ')}; got "${v}"`);
      return hit;
    };
    if (f.kind === 'multi') {
      const list = Array.isArray(raw) ? raw : [raw];
      if (list.some((v) => typeof v !== 'string')) throw new BadRequestException(`${f.name} takes a list of its choices`);
      const picked = new Set((list as string[]).map(choice));
      values[f.id] = f.options.filter((o) => picked.has(o));
      continue;
    }
    if (f.kind === 'number') {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
      if (!Number.isFinite(n)) throw new BadRequestException(`${f.name} is a number; got "${raw}"`);
      values[f.id] = n;
      continue;
    }
    if (typeof raw !== 'string' && typeof raw !== 'number') throw new BadRequestException(`${f.name} takes text`);
    const v = String(raw).trim();
    if (f.kind === 'select') {
      values[f.id] = choice(v);
    } else if (f.kind === 'date') {
      const day = new Date(`${v}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== v) {
        throw new BadRequestException(`${f.name} is a day, such as 2027-03-31; got "${v}"`);
      }
      values[f.id] = v;
    } else if (f.kind === 'user') {
      const { rows } = await db.query(
        `SELECT u.id FROM users u JOIN projects p ON p.workspace_id = u.workspace_id
         WHERE p.id = $1 AND (u.id::text = lower($2) OR lower(u.email) = lower($2) OR lower(u.name) = lower($2))
         ORDER BY u.id::text = lower($2) DESC, lower(u.email) = lower($2) DESC LIMIT 2`,
        [projectId, v],
      );
      if (!rows[0]) throw new BadRequestException(`${f.name} is a person in this workspace; nobody is "${v}"`);
      values[f.id] = rows[0].id;
    } else if (f.kind === 'url') {
      let ok = false;
      try {
        ok = ['http:', 'https:'].includes(new URL(v).protocol);
      } catch {
        ok = false;
      }
      if (!ok || v.length > 2000) throw new BadRequestException(`${f.name} is a link that starts with https://`);
      values[f.id] = v;
    } else {
      const most = f.kind === 'long' ? 20_000 : 2000;
      if (v.length > most) throw new BadRequestException(`${f.name} is at most ${most.toLocaleString('en-US')} characters`);
      values[f.id] = v;
    }
  }
  return { values, names };
}

/** The checklists an item's type has, each line with who ticked it and when. */
export async function checklistsFor(db: Queryable, item: { id: string; project_id: string; item_type_id: string | null }) {
  const { rows } = await db.query(
    `SELECT c.id, c.name,
       (SELECT json_agg(json_build_object('text', i.text, 'done', k.text IS NOT NULL, 'by', k.done_by, 'at', k.done_at) ORDER BY i.n)
        FROM unnest(c.items) WITH ORDINALITY i(text, n)
        LEFT JOIN item_checks k ON k.work_item_id = $2 AND k.checklist_id = c.id AND k.text = i.text) AS items
     FROM checklists c WHERE c.project_id = $1 AND (cardinality(c.item_types) = 0 OR $3::uuid = ANY(c.item_types))
     ORDER BY c.position`,
    [item.project_id, item.id, item.item_type_id],
  );
  return rows as { id: string; name: string; items: { text: string; done: boolean; by: string | null; at: string | null }[] }[];
}

/**
 * The parts of a workflow that aren't statuses: resolutions, custom fields, checklists, WIP
 * limits and sprint-complete statuses; plus the flow report and who is over their limit.
 */
@Injectable()
export class WorkRulesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly search: SearchService,
  ) {}

  private async typeIds(db: Queryable, project: ProjectRow, wanted: string[] | undefined): Promise<string[]> {
    if (!wanted?.length) return [];
    const { rows } = await db.query('SELECT id, name FROM item_types WHERE project_id = $1', [project.id]);
    return [...new Set(wanted.map((w) => {
      const t = rows.find((x) => x.id === w || x.name.toLowerCase() === clean(w).toLowerCase());
      if (!t) throw new BadRequestException(`"${w}" is not an issue type in ${project.key}; use one of: ${rows.map((x) => x.name).join(', ')}`);
      return t.id as string;
    }))];
  }

  private changed(ctx: RequestContext, project: ProjectRow, what: string) {
    this.events.publish({
      type: 'workflow.changed', workspaceId: ctx.workspaceId, projectKey: project.key, ref: project.key,
      entityId: project.id, actor: ctx.actor, data: { changed: what },
    });
  }

  // ---- settings ----

  async settings(ctx: RequestContext, key: string): Promise<WorkSettings> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT resolutions, person_wip_limit, ARRAY(SELECT s FROM unnest(sprint_done_states) s
         WHERE s IN (SELECT id FROM workflow_states WHERE project_id = $1)) AS sprint_done_states
       FROM projects WHERE id = $1`,
      [project.id],
    );
    return { resolutions: rows[0].resolutions, personWipLimit: rows[0].person_wip_limit, sprintDoneStates: rows[0].sprint_done_states };
  }

  async setSettings(ctx: RequestContext, key: string, dto: Partial<WorkSettings>) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const before = await this.settings(ctx, key);
    const next = { ...before };
    if (dto.resolutions !== undefined) {
      const seen = new Set<string>();
      next.resolutions = dto.resolutions.map(clean).filter((r) => r && !seen.has(r.toLowerCase()) && seen.add(r.toLowerCase()));
      if (!next.resolutions.length) throw new BadRequestException('keep at least one resolution, such as "Done"');
      if (next.resolutions.some((r) => r.length > 60)) throw new BadRequestException('a resolution is at most 60 characters');
    }
    if (dto.personWipLimit !== undefined) next.personWipLimit = dto.personWipLimit;
    if (dto.sprintDoneStates !== undefined) {
      const { rows } = await this.db.query('SELECT id, name, stage FROM workflow_states WHERE project_id = $1', [project.id]);
      next.sprintDoneStates = [...new Set(dto.sprintDoneStates.map((w) => {
        const s = rows.find((x) => x.id === w || x.name.toLowerCase() === clean(w).toLowerCase());
        if (!s) throw new BadRequestException(`"${w}" is not a status in ${project.key}`);
        return s.id as string;
      }))];
    }
    await this.db.tx(async (tx) => {
      await tx.query('UPDATE projects SET resolutions = $2, person_wip_limit = $3, sprint_done_states = $4 WHERE id = $1', [
        project.id, next.resolutions, next.personWipLimit, next.sprintDoneStates,
      ]);
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'workflow.changed', target: project.key, details: { settings: next } }, tx);
    });
    this.changed(ctx, project, 'settings');
    return this.settings(ctx, key);
  }

  // ---- custom fields ----

  async fields(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return fieldsOf(this.db, project.id);
  }

  /** Replaces the project's custom fields. A removed field's values are removed from every item. */
  async setFields(ctx: RequestContext, key: string, input: FieldInput[]) {
    if (input.length > MAX_FIELDS) throw new BadRequestException(`a project has at most ${MAX_FIELDS} fields`);
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const names = new Set<string>();
    const fields = input.map((f) => {
      const name = clean(f.name);
      if (!name) throw new BadRequestException('every field needs a name');
      if (names.has(name.toLowerCase())) throw new BadRequestException(`two fields are named "${name}"`);
      names.add(name.toLowerCase());
      const lists = f.kind === 'select' || f.kind === 'multi';
      const options = lists ? [...new Set((f.options ?? []).map(clean).filter(Boolean))] : [];
      if (lists && !options.length) throw new BadRequestException(`"${name}" is a pick list; give it some choices`);
      if (options.some((o) => o.length > 255)) throw new BadRequestException(`a choice of "${name}" is longer than 255 characters`);
      return { ...f, name, options };
    });
    await this.db.tx(async (tx) => {
      const before = await fieldsOf(tx, project.id);
      for (const f of fields) if (f.id && !before.some((b) => b.id === f.id)) throw new BadRequestException(`field ${f.id} is not in this project`);
      const kept = new Set(fields.flatMap((f) => (f.id ? [f.id] : [])));
      await tx.query(`UPDATE custom_fields SET name = '~' || id, position = position + 1000 WHERE project_id = $1`, [project.id]);
      for (const gone of before.filter((b) => !kept.has(b.id))) {
        await tx.query('UPDATE work_items SET fields = fields - $2 WHERE project_id = $1 AND fields ? $2', [project.id, gone.id]);
        await tx.query('DELETE FROM custom_fields WHERE id = $1', [gone.id]);
      }
      for (const [position, f] of fields.entries()) {
        const types = await this.typeIds(tx, project, f.itemTypes);
        if (f.id) {
          await tx.query('UPDATE custom_fields SET name = $2, kind = $3, options = $4, item_types = $5, position = $6 WHERE id = $1', [
            f.id, f.name, f.kind, f.options, types, position,
          ]);
        } else {
          await tx.query(
            'INSERT INTO custom_fields (project_id, name, kind, options, item_types, position) VALUES ($1, $2, $3, $4, $5, $6)',
            [project.id, f.name, f.kind, f.options, types, position],
          );
        }
      }
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'workflow.changed', target: project.key,
        details: { fields: fields.map((f) => `${f.name} (${f.kind})`) },
      }, tx);
    });
    this.changed(ctx, project, 'fields');
    return fieldsOf(this.db, project.id);
  }

  // ---- checklists ----

  async checklists(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      'SELECT id, name, items, item_types, position FROM checklists WHERE project_id = $1 ORDER BY position', [project.id],
    );
    return rows;
  }

  /** Replaces the project's checklists. Ticks stay with the lines they ticked; a reworded line starts unticked. */
  async setChecklists(ctx: RequestContext, key: string, input: ChecklistInput[]) {
    if (input.length > MAX_CHECKLISTS) throw new BadRequestException(`a project has at most ${MAX_CHECKLISTS} checklists`);
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const names = new Set<string>();
    const lists = input.map((c) => {
      const name = clean(c.name);
      if (!name) throw new BadRequestException('every checklist needs a name');
      if (names.has(name.toLowerCase())) throw new BadRequestException(`two checklists are named "${name}"`);
      names.add(name.toLowerCase());
      const items = [...new Set(c.items.map(clean).filter(Boolean))];
      if (!items.length) throw new BadRequestException(`"${name}" needs at least one line`);
      if (items.length > 30) throw new BadRequestException(`"${name}" has more than 30 lines`);
      if (items.some((i) => i.length > 300)) throw new BadRequestException(`a line of "${name}" is longer than 300 characters`);
      return { ...c, name, items };
    });
    await this.db.tx(async (tx) => {
      const { rows: before } = await tx.query('SELECT id FROM checklists WHERE project_id = $1', [project.id]);
      for (const c of lists) if (c.id && !before.some((b) => b.id === c.id)) throw new BadRequestException(`checklist ${c.id} is not in this project`);
      const kept = new Set(lists.flatMap((c) => (c.id ? [c.id] : [])));
      await tx.query('DELETE FROM checklists WHERE project_id = $1 AND NOT (id = ANY($2::uuid[]))', [project.id, [...kept]]);
      await tx.query(`UPDATE checklists SET name = '~' || id, position = position + 1000 WHERE project_id = $1`, [project.id]);
      for (const [position, c] of lists.entries()) {
        const types = await this.typeIds(tx, project, c.itemTypes);
        if (c.id) {
          await tx.query('UPDATE checklists SET name = $2, items = $3, item_types = $4, position = $5 WHERE id = $1', [c.id, c.name, c.items, types, position]);
        } else {
          await tx.query('INSERT INTO checklists (project_id, name, items, item_types, position) VALUES ($1, $2, $3, $4, $5)', [
            project.id, c.name, c.items, types, position,
          ]);
        }
      }
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'workflow.changed', target: project.key,
        details: { checklists: lists.map((c) => `${c.name} (${c.items.length})`) },
      }, tx);
    });
    this.changed(ctx, project, 'checklists');
    return this.checklists(ctx, key);
  }

  /** Ticks or unticks one line of a checklist on an item. */
  async tick(ctx: RequestContext, ref: string, dto: { checklist: string; text: string; done: boolean }) {
    const { key, number } = parseRef('item', ref);
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const result = await this.db.tx(async (tx) => {
      const { rows } = await tx.query('SELECT id, project_id, item_type_id, title FROM work_items WHERE project_id = $1 AND number = $2', [project.id, number]);
      const item = rows[0];
      if (!item) throw new NotFoundException(`${ref} not found`);
      const lists = await checklistsFor(tx, item);
      const list = lists.find((c) => c.id === dto.checklist || c.name.toLowerCase() === clean(dto.checklist).toLowerCase());
      if (!list) throw new BadRequestException(`${ref.toUpperCase()} has no checklist "${dto.checklist}"`);
      const line = list.items.find((i) => i.text === clean(dto.text));
      if (!line) throw new BadRequestException(`"${list.name}" has no line "${dto.text}"`);
      if (line.done === dto.done) return { item, lists, changed: false };
      if (dto.done) {
        await tx.query('INSERT INTO item_checks (work_item_id, checklist_id, text, done_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [
          item.id, list.id, line.text, ctx.actor,
        ]);
      } else {
        await tx.query('DELETE FROM item_checks WHERE work_item_id = $1 AND checklist_id = $2 AND text = $3', [item.id, list.id, line.text]);
      }
      await tx.query('UPDATE work_items SET updated_at = now() WHERE id = $1', [item.id]);
      await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor, action: 'updated',
        changes: { [`checklist:${list.name}`]: { from: dto.done ? null : line.text, to: dto.done ? line.text : null } },
      });
      return { item, lists: await checklistsFor(tx, item), changed: true };
    });
    if (result.changed) {
      this.events.publish({
        type: 'work_item.updated', workspaceId: ctx.workspaceId, projectKey: project.key, ref: ref.toUpperCase(),
        entityId: result.item.id, actor: ctx.actor, data: { title: result.item.title, changes: { checklist: { from: null, to: dto.text } } },
      });
    }
    return result.lists;
  }

  // ---- WIP ----

  /**
   * Who holds how much work in progress or review now, subtasks included, against the
   * project's limit per person; and each board column's count against its limit.
   */
  async wip(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [settings, people] = await Promise.all([
      this.db.query('SELECT person_wip_limit FROM projects WHERE id = $1', [project.id]),
      this.db.query(
        `SELECT u.id, u.name, u.email, count(*)::int AS open,
           array_agg(p.key || '-' || w.number ORDER BY w.updated_at DESC) AS refs
         FROM work_items w JOIN users u ON u.id = w.assignee_id JOIN projects p ON p.id = w.project_id
         WHERE w.project_id = $1 AND w.status IN ('in_progress', 'in_review')
           AND NOT COALESCE((SELECT side FROM workflow_states s WHERE s.id = w.state_id), false)
         GROUP BY u.id ORDER BY count(*) DESC, u.name`,
        [project.id],
      ),
    ]);
    const limit: number | null = settings.rows[0].person_wip_limit;
    return {
      personLimit: limit,
      people: people.rows.map((p) => ({ ...p, over: limit !== null && p.open > limit })),
    };
  }

  // ---- flow report ----

  /**
   * Time in each status and how often items came back to one, over the last `days` days,
   * for the project's items that match `query` (TQL; empty for all).
   */
  async flowReport(ctx: RequestContext, key: string, q: { query?: string; days?: number }) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const days = Math.min(Math.max(Math.round(q.days ?? 30), 1), 365);
    const to = new Date();
    const from = new Date(to.getTime() - days * 86_400_000);
    const query = q.query?.trim() ?? '';
    const compiled = this.search.compile(ctx, query);
    // Items in the window: anything still open, or that changed inside it.
    const { rows: items } = await this.db.query(
      `SELECT w.id, w.number, w.title, w.created_at, (SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id) AS state
       ${BASE} AND w.project_id = $${compiled.params.length + 2} AND (${compiled.where})
         AND (w.status <> 'done' OR w.updated_at >= $${compiled.params.length + 3})
       LIMIT 5000`,
      [ctx.workspaceId, ...compiled.params, project.id, from.toISOString()],
    );
    const ids = items.map((i) => i.id);
    const { rows: moves } = await this.db.query(
      `SELECT entity_id AS item, changes -> 'state' ->> 'from' AS "from", changes -> 'state' ->> 'to' AS "to", at
       FROM history WHERE project_id = $1 AND entity_type = 'work_item' AND entity_id = ANY($2::uuid[]) AND changes ? 'state'
         AND changes -> 'state' ->> 'to' IS NOT NULL
       ORDER BY at, id`,
      [project.id, ids],
    );
    const firstFrom = new Map<string, string | null>();
    for (const m of moves) if (!firstFrom.has(m.item)) firstFrom.set(m.item, m.from);
    const starts = items.map((i) => ({
      item: i.id as string,
      state: firstFrom.has(i.id) ? firstFrom.get(i.id)! : (i.state as string | null),
      created: new Date(i.created_at),
    }));
    const result = flow(starts, moves.map((m) => ({ item: m.item, to: m.to, at: new Date(m.at) })), from, to);
    const { rows: order } = await this.db.query('SELECT name, stage, side FROM workflow_states WHERE project_id = $1 ORDER BY position', [project.id]);
    const pos = new Map(order.map((s, i) => [s.name, i]));
    const byId = new Map(items.map((i) => [i.id, i]));
    return {
      days, from: from.toISOString(), to: to.toISOString(), query, items: items.length,
      states: result.states
        .map((s) => ({ ...s, stage: order.find((o) => o.name === s.state)?.stage ?? null, side: !!order.find((o) => o.name === s.state)?.side }))
        .sort((a, b) => (pos.get(a.state) ?? 999) - (pos.get(b.state) ?? 999)),
      // Items that came back to a status most often (loops), then the slowest.
      loops: result.items
        .map((i) => {
          const back = Object.entries(i.entries).filter(([, n]) => n > 1);
          const w = byId.get(i.item)!;
          return {
            ref: formatRef('item', project.key, w.number), title: w.title as string, state: w.state as string | null,
            loops: Object.fromEntries(back.map(([s, n]) => [s, n - 1])),
            total: back.reduce((a, [, n]) => a + n - 1, 0),
            hours: i.hours,
          };
        })
        .filter((i) => i.total > 0)
        .sort((a, b) => b.total - a.total)
        .slice(0, 50),
    };
  }
}
