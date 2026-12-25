import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { STATUSES } from '../work-items/work-items.dto.js';
import { LINK_LABELS } from '../work-items/links.js';
import { BUILT_IN_FIELDS, CHECKS, cleanOptions, type Check, type CheckOptions } from './transitions.js';

export type Stage = (typeof STATUSES)[number];

export interface WorkflowState {
  id: string;
  name: string;
  stage: Stage;
  position: number;
  /** The issue types (ids) that use this status; empty means every type. */
  item_types: string[];
  /** A side status (Blocked, On Hold): open from any status, and an item can go back where it came from. */
  side: boolean;
  /** Work items in this status now. */
  items: number;
}

export interface StateInput {
  /** Leave out for a new status. */
  id?: string;
  name: string;
  stage: Stage;
  /** Issue type ids or names; leave out or empty for every type. */
  itemTypes?: string[];
  side?: boolean;
}

export const MAX_STATES = 40;

export const STAGE_NAMES: Record<Stage, string> = {
  backlog: 'Backlog', todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done',
};

/** A project's status by id or name (case-insensitive), or a 400 that lists the ones it has. */
export async function stateFor(db: Queryable, projectId: string, idOrName: string): Promise<{ id: string; name: string; stage: Stage }> {
  const byId = /^[0-9a-f-]{36}$/i.test(idOrName);
  const { rows } = await db.query(
    `SELECT id, name, stage FROM workflow_states WHERE project_id = $1 AND ${byId ? 'id = $2::uuid' : 'lower(name) = lower(btrim($2))'}`,
    [projectId, idOrName],
  );
  if (rows[0]) return rows[0];
  const { rows: all } = await db.query('SELECT name FROM workflow_states WHERE project_id = $1 ORDER BY position', [projectId]);
  throw new BadRequestException(`"${idOrName}" is not a status in this project; use one of: ${all.map((r) => r.name).join(', ')}`);
}

/** A project's own statuses, in board order, each tied to one of the five stages. */
@Injectable()
export class WorkflowService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  async get(ctx: RequestContext, key: string): Promise<WorkflowState[]> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return this.states(this.db, project.id);
  }

  private async states(db: Queryable, projectId: string): Promise<WorkflowState[]> {
    const { rows } = await db.query(
      `SELECT s.id, s.name, s.stage, s.position, s.item_types, s.side, count(w.id)::int AS items
       FROM workflow_states s LEFT JOIN work_items w ON w.state_id = s.id
       WHERE s.project_id = $1 GROUP BY s.id ORDER BY s.position`,
      [projectId],
    );
    return rows;
  }

  /**
   * Replaces the workflow with `states`, in order. A status left out is removed; its items
   * move to the status named in `moves` (old id -> new id or name), which must be given when
   * it has any. Changing a status's stage moves its items to that stage.
   */
  async set(ctx: RequestContext, key: string, input: { states: StateInput[]; moves?: Record<string, string> }) {
    const states = input.states.map((s) => ({ ...s, name: s.name.trim().replace(/\s+/g, ' ') }));
    if (!states.length) throw new BadRequestException('a workflow needs at least one status');
    if (states.length > MAX_STATES) throw new BadRequestException(`a workflow has at most ${MAX_STATES} statuses`);
    const names = new Set<string>();
    for (const s of states) {
      if (!s.name) throw new BadRequestException('every status needs a name');
      if (names.has(s.name.toLowerCase())) throw new BadRequestException(`"${s.name}" is in the workflow twice`);
      names.add(s.name.toLowerCase());
    }
    const result = await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const before = await this.states(tx, project.id);
      const known = new Map(before.map((s) => [s.id, s]));
      for (const s of states) if (s.id && !known.has(s.id)) throw new BadRequestException(`status ${s.id} is not in this project`);
      const kept = new Set(states.flatMap((s) => (s.id ? [s.id] : [])));
      const removed = before.filter((s) => !kept.has(s.id));

      const { rows: typeRows } = await tx.query('SELECT id, name FROM item_types WHERE project_id = $1', [project.id]);
      const typesOf = (s: StateInput) =>
        [...new Set((s.itemTypes ?? []).map((want) => {
          const t = typeRows.find((x) => x.id === want || x.name.toLowerCase() === want.trim().toLowerCase());
          if (!t) throw new BadRequestException(`"${want}" is not an issue type in ${project.key}; use one of: ${typeRows.map((x) => x.name).join(', ')}`);
          return t.id as string;
        }))];
      if (!states.some((s) => !s.side && !(s.itemTypes ?? []).length)) {
        // Items made with a bare stage need somewhere to land whatever their type.
        throw new BadRequestException('keep at least one status that every issue type uses and that is not a side status');
      }

      // Park names and positions out of the way, so renames and reorders can't collide.
      await tx.query(`UPDATE workflow_states SET name = '~' || id, position = position + 1000 WHERE project_id = $1`, [project.id]);
      const ids: string[] = [];
      for (const [position, s] of states.entries()) {
        if (s.id) {
          await tx.query('UPDATE workflow_states SET name = $2, stage = $3, position = $4, item_types = $5, side = $6 WHERE id = $1', [
            s.id, s.name, s.stage, position, typesOf(s), !!s.side,
          ]);
          if (known.get(s.id)!.stage !== s.stage) {
            await tx.query('UPDATE work_items SET status = $2, updated_at = now() WHERE state_id = $1', [s.id, s.stage]);
          }
          ids.push(s.id);
        } else {
          const { rows } = await tx.query(
            'INSERT INTO workflow_states (project_id, name, stage, position, item_types, side) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
            [project.id, s.name, s.stage, position, typesOf(s), !!s.side],
          );
          ids.push(rows[0].id);
        }
      }
      const byName = new Map(states.map((s, i) => [s.name.toLowerCase(), ids[i]]));
      for (const gone of removed) {
        const target = input.moves?.[gone.id];
        const to = target && (byName.get(target.trim().toLowerCase()) ?? (ids.includes(target) ? target : undefined));
        if (gone.items && !to) {
          throw new BadRequestException(`"${gone.name}" has ${gone.items} item(s); say which status they move to`);
        }
        if (to) {
          const { rows } = await tx.query('SELECT stage FROM workflow_states WHERE id = $1', [to]);
          await tx.query('UPDATE work_items SET state_id = $2, status = $3, updated_at = now() WHERE state_id = $1', [gone.id, to, rows[0].stage]);
        }
        await tx.query('DELETE FROM workflow_states WHERE id = $1', [gone.id]);
      }
      const after = await this.states(tx, project.id);
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'workflow.changed', target: project.key,
        details: { statuses: after.map((s) => `${s.name} (${s.stage}${s.side ? ', side' : ''}${s.item_types.length ? `, ${s.item_types.length} type(s)` : ''})`), removed: removed.map((s) => s.name) },
      }, tx);
      return { project, after };
    });
    this.events.publish({
      type: 'workflow.changed', workspaceId: ctx.workspaceId, projectKey: result.project.key, ref: result.project.key,
      entityId: ctx.workspaceId, actor: ctx.actor, data: { statuses: result.after.length },
    });
    return result.after;
  }

  /** The project's transitions: whether they're enforced, each status's allowed moves, and its entry rules. */
  async transitions(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [p, states, moves, fields, checklists] = await Promise.all([
      this.db.query('SELECT transitions_enforced FROM projects WHERE id = $1', [project.id]),
      this.db.query(
        `SELECT id, name, stage, enter_roles, enter_checks, check_options AS options, item_types, side
         FROM workflow_states WHERE project_id = $1 ORDER BY position`,
        [project.id],
      ),
      this.db.query(
        `SELECT x.from_state_id AS "from", x.to_state_id AS "to", x.labels, x.item_types, x.roles FROM workflow_transitions x
         JOIN workflow_states s ON s.id = x.from_state_id WHERE s.project_id = $1`,
        [project.id],
      ),
      this.db.query('SELECT id, name FROM custom_fields WHERE project_id = $1 ORDER BY position', [project.id]),
      this.db.query('SELECT id, name FROM checklists WHERE project_id = $1 ORDER BY position', [project.id]),
    ]);
    return {
      enforced: p.rows[0].transitions_enforced as boolean,
      states: states.rows,
      transitions: moves.rows as { from: string; to: string; labels: string[]; item_types: string[]; roles: string[] }[],
      checks: Object.entries(CHECKS).map(([id, label]) => ({ id, label })),
      // What the checks' settings can name.
      fields: [
        ...Object.entries(BUILT_IN_FIELDS).map(([id, name]) => ({ id, name })),
        ...fields.rows.map((f) => ({ id: f.id as string, name: f.name as string })),
      ],
      checklists: checklists.rows as { id: string; name: string }[],
      linkLabels: [...new Set(LINK_LABELS.map((l) => l.label))],
    };
  }

  /** Replaces the project's transitions and entry rules in one go. */
  async setTransitions(ctx: RequestContext, key: string, input: TransitionsInput) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query('SELECT id FROM workflow_states WHERE project_id = $1', [project.id]);
      const ids = new Set(rows.map((r) => r.id));
      const { rows: roles } = await tx.query('SELECT id FROM project_roles WHERE project_id = $1', [project.id]);
      const roleIds = new Set(roles.map((r) => r.id));
      for (const t of input.transitions) {
        if (!ids.has(t.from) || !ids.has(t.to)) throw new BadRequestException('a transition names a status that is not in this project');
      }
      if (input.enforced) {
        // Every status needs a way in or out, or items get stuck; refuse a workflow that strands one.
        // Side statuses are open from anywhere and lead back, so they need none.
        const { rows: sides } = await tx.query('SELECT id FROM workflow_states WHERE project_id = $1 AND side', [project.id]);
        const side = new Set(sides.map((r) => r.id));
        for (const id of ids) {
          if (side.has(id)) continue;
          if (!input.transitions.some((t) => t.from === id || t.to === id)) {
            const { rows: n } = await tx.query('SELECT name FROM workflow_states WHERE id = $1', [id]);
            throw new BadRequestException(`"${n[0].name}" has no transition in or out; add one or turn enforcement off`);
          }
        }
      }
      await tx.query(
        `DELETE FROM workflow_transitions x USING workflow_states s WHERE s.id = x.from_state_id AND s.project_id = $1`,
        [project.id],
      );
      const { rows: typeRows } = await tx.query('SELECT id FROM item_types WHERE project_id = $1', [project.id]);
      const typeIds = new Set(typeRows.map((r) => r.id));
      for (const t of input.transitions) {
        const labels = [...new Set((t.labels ?? []).map((l) => l.trim()).filter(Boolean))].slice(0, 10);
        const types = [...new Set(t.itemTypes ?? [])];
        const who = [...new Set(t.roles ?? [])];
        if (types.some((x) => !typeIds.has(x))) throw new BadRequestException('a transition names an issue type that is not in this project');
        if (who.some((x) => !roleIds.has(x))) throw new BadRequestException('a transition names a role that is not in this project');
        if (t.from !== t.to) {
          await tx.query(
            `INSERT INTO workflow_transitions (from_state_id, to_state_id, labels, item_types, roles) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT DO NOTHING`,
            [t.from, t.to, labels, types, who],
          );
        }
      }
      for (const [stateId, rule] of Object.entries(input.rules ?? {})) {
        if (!ids.has(stateId)) continue;
        if (!Array.isArray(rule.roles) || !Array.isArray(rule.checks) || rule.checks.some((c) => !(c in CHECKS))) {
          throw new BadRequestException(`rules need roles and checks; checks are: ${Object.keys(CHECKS).join(', ')}`);
        }
        if (rule.roles.some((r) => !roleIds.has(r))) throw new BadRequestException('a rule names a role that is not in this project');
        const options = cleanOptions(rule.options);
        for (const l of options.links ?? []) {
          if (!LINK_LABELS.some((x) => x.label === l.toLowerCase())) {
            throw new BadRequestException(`"${l}" is not a link; use one of: ${[...new Set(LINK_LABELS.map((x) => x.label))].join(', ')}`);
          }
        }
        if (options.links) options.links = options.links.map((l) => l.toLowerCase());
        await tx.query('UPDATE workflow_states SET enter_roles = $2, enter_checks = $3, check_options = $4 WHERE id = $1', [
          stateId, rule.roles, rule.checks, JSON.stringify(options),
        ]);
      }
      await tx.query('UPDATE projects SET transitions_enforced = $2 WHERE id = $1', [project.id, input.enforced]);
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'workflow.changed', target: project.key,
        details: { transitions: input.transitions.length, enforced: input.enforced },
      }, tx);
    });
    return this.transitions(ctx, key);
  }
}

export interface TransitionsInput {
  enforced: boolean;
  /** `labels`: only items with one of these labels may take the move (empty: any item). */
  transitions: { from: string; to: string; labels?: string[]; itemTypes?: string[]; roles?: string[] }[];
  rules?: Record<string, { roles: string[]; checks: Check[]; options?: CheckOptions }>;
}
