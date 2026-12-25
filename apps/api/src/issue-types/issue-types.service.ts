import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { ITEM_TYPES } from '../work-items/work-items.dto.js';

export type Base = (typeof ITEM_TYPES)[number];

export interface IssueType {
  id: string;
  name: string;
  base: Base;
  /** Items of a subtask type sit under a parent item. */
  subtask: boolean;
  /** An epic type that sits above epics, such as Initiative. */
  top: boolean;
  position: number;
  /** Work items of this type now. */
  items: number;
}

export interface IssueTypeInput {
  /** Leave out for a new type. */
  id?: string;
  name: string;
  base: Base;
  subtask?: boolean;
  top?: boolean;
}

export const MAX_ISSUE_TYPES = 40;

/** A project's issue type by id or name (case-insensitive), or a 400 that lists the ones it has. */
export async function issueTypeFor(
  db: Queryable, projectId: string, idOrName: string,
): Promise<{ id: string; name: string; base: Base; subtask: boolean; top: boolean }> {
  const byId = /^[0-9a-f-]{36}$/i.test(idOrName);
  const { rows } = await db.query(
    `SELECT id, name, base, subtask, top FROM item_types WHERE project_id = $1 AND ${byId ? 'id = $2::uuid' : 'lower(name) = lower(btrim($2))'}`,
    [projectId, idOrName],
  );
  if (rows[0]) return rows[0];
  const { rows: all } = await db.query('SELECT name FROM item_types WHERE project_id = $1 ORDER BY position', [projectId]);
  throw new BadRequestException(`"${idOrName}" is not an issue type in this project; use one of: ${all.map((r) => r.name).join(', ')}`);
}

/** The project's issue type of an item, by the item type's id. */
export async function issueTypeOf(db: Queryable, itemTypeId: string | null) {
  if (!itemTypeId) return null;
  const { rows } = await db.query('SELECT id, name, base, subtask, top FROM item_types WHERE id = $1', [itemTypeId]);
  return (rows[0] as { id: string; name: string; base: Base; subtask: boolean; top: boolean } | undefined) ?? null;
}

/** A project's own issue types, in order, each based on one of the four built-in types. */
@Injectable()
export class IssueTypesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  async get(ctx: RequestContext, key: string): Promise<IssueType[]> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return this.types(this.db, project.id);
  }

  private async types(db: Queryable, projectId: string): Promise<IssueType[]> {
    const { rows } = await db.query(
      `SELECT t.id, t.name, t.base, t.subtask, t.top, t.position, count(w.id)::int AS items
       FROM item_types t LEFT JOIN work_items w ON w.item_type_id = t.id
       WHERE t.project_id = $1 GROUP BY t.id ORDER BY t.position`,
      [projectId],
    );
    return rows;
  }

  /**
   * Replaces the project's issue types with `types`, in order. A type left out is removed;
   * its items move to the type named in `moves` (old id -> new id or name), which must be
   * given when it has any. Changing a type's base changes its items' base type too.
   */
  async set(ctx: RequestContext, key: string, input: { types: IssueTypeInput[]; moves?: Record<string, string> }) {
    const types = input.types.map((t) => ({ ...t, subtask: !!t.subtask, top: !!t.top, name: t.name.trim().replace(/\s+/g, ' ') }));
    if (!types.length) throw new BadRequestException('a project needs at least one issue type');
    if (types.length > MAX_ISSUE_TYPES) throw new BadRequestException(`a project has at most ${MAX_ISSUE_TYPES} issue types`);
    const names = new Set<string>();
    for (const t of types) {
      if (!t.name) throw new BadRequestException('every issue type needs a name');
      if (names.has(t.name.toLowerCase())) throw new BadRequestException(`"${t.name}" is in the list twice`);
      if (t.subtask && t.base === 'epic') throw new BadRequestException(`"${t.name}" can't be both an epic and a subtask`);
      if (t.top && t.base !== 'epic') throw new BadRequestException(`"${t.name}" sits above epics, so it is based on Epic`);
      names.add(t.name.toLowerCase());
    }
    for (const base of ['epic', 'story', 'task', 'bug'] as const) {
      // Items made without a type (by imports, AI or agents) need a plain type of each base.
      if (!types.some((t) => t.base === base && !t.subtask && !t.top)) {
        throw new BadRequestException(`keep at least one ${base} type that isn't a subtask`);
      }
    }
    const result = await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const before = await this.types(tx, project.id);
      const known = new Map(before.map((t) => [t.id, t]));
      for (const t of types) if (t.id && !known.has(t.id)) throw new BadRequestException(`issue type ${t.id} is not in this project`);
      const kept = new Set(types.flatMap((t) => (t.id ? [t.id] : [])));
      const removed = before.filter((t) => !kept.has(t.id));

      // Park names and positions out of the way, so renames and reorders can't collide.
      await tx.query(`UPDATE item_types SET name = '~' || id, position = position + 1000 WHERE project_id = $1`, [project.id]);
      const ids: string[] = [];
      for (const [position, t] of types.entries()) {
        if (t.id) {
          await tx.query('UPDATE item_types SET name = $2, base = $3, subtask = $4, position = $5, top = $6 WHERE id = $1', [
            t.id, t.name, t.base, t.subtask, position, t.top,
          ]);
          if (known.get(t.id)!.base !== t.base) {
            await tx.query(
              `UPDATE work_items SET type = $2, severity = CASE WHEN $2 = 'bug' THEN COALESCE(severity, 'major') END,
                 updated_at = now() WHERE item_type_id = $1`,
              [t.id, t.base],
            );
          }
          ids.push(t.id);
        } else {
          const { rows } = await tx.query(
            'INSERT INTO item_types (project_id, name, base, subtask, position, top) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
            [project.id, t.name, t.base, t.subtask, position, t.top],
          );
          ids.push(rows[0].id);
        }
      }
      const byName = new Map(types.map((t, i) => [t.name.toLowerCase(), ids[i]]));
      for (const gone of removed) {
        const target = input.moves?.[gone.id];
        const to = target && (byName.get(target.trim().toLowerCase()) ?? (ids.includes(target) ? target : undefined));
        if (gone.items && !to) {
          throw new BadRequestException(`"${gone.name}" has ${gone.items} item(s); say which issue type they move to`);
        }
        if (to) {
          // The trigger sets each item's base type from its new issue type.
          await tx.query('UPDATE work_items SET item_type_id = $2, updated_at = now() WHERE item_type_id = $1', [gone.id, to]);
        }
        await tx.query('DELETE FROM item_types WHERE id = $1', [gone.id]);
      }
      const after = await this.types(tx, project.id);
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'issue_types.changed', target: project.key,
        details: { types: after.map((t) => `${t.name} (${t.base}${t.subtask ? ', subtask' : ''}${t.top ? ', above epics' : ''})`), removed: removed.map((t) => t.name) },
      }, tx);
      return { project, after };
    });
    this.events.publish({
      type: 'issue_types.changed', workspaceId: ctx.workspaceId, projectKey: result.project.key, ref: result.project.key,
      entityId: ctx.workspaceId, actor: ctx.actor, data: { types: result.after.length },
    });
    return result.after;
  }
}
