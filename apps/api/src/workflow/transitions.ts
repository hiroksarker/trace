import type { RequestContext } from '../common/context.js';
import type { Queryable } from '../db/db.service.js';
import { LINK_LABELS } from '../work-items/links.js';
import { BUG_OF } from '../query/tql.js';

/** What must be true of an item before it enters a status, like a Jira workflow validator. */
export const CHECKS = {
  assignee_set: 'Someone is assigned',
  subtasks_done: 'All its subtasks are done',
  no_open_bugs: 'No bug found in it is still open',
  criteria_covered: 'Every acceptance criterion has a test',
  tests_passed: 'Its tests passed on their latest result',
  note_given: 'The move has a note saying why',
  link_present: 'It has a link',
  fields_set: 'Fields are filled in',
  checklist_done: 'Its checklists are ticked',
} as const;
export type Check = keyof typeof CHECKS;

/** Built-in fields that `fields_set` can ask for; custom fields go by id. */
export const BUILT_IN_FIELDS = {
  resolution: 'Resolution',
  release: 'Release (fix version)',
  assignee: 'Assignee',
  story_points: 'Story points',
  sprint: 'Sprint',
  due_date: 'Due date',
  description: 'Description',
} as const;
export type BuiltInField = keyof typeof BUILT_IN_FIELDS;

/** Settings for a status's entry checks. Every list is optional; empty means "all" or "any". */
export interface CheckOptions {
  /** subtasks_done: only subtasks of these issue types (ids) count. */
  subtaskTypes?: string[];
  /** subtasks_done: subtasks whose title starts with one of these, such as "[PROD]", don't count. */
  skipTitles?: string[];
  /** link_present: the item needs one of these links, such as "is blocked by". */
  links?: string[];
  /** fields_set: built-in field names or custom field ids that must have a value. */
  fields?: string[];
  /** checklist_done: these checklists (ids), where the item's type has them; empty means every checklist it has. */
  checklists?: string[];
}

/** What a move brings with it, so checks see the item as it will be. */
export interface Pending {
  note?: string;
  resolution?: string | null;
  /** Field values set in the same change: built-in names (release, assignee...) or custom field ids. */
  values?: Record<string, unknown>;
  /** Fields the caller will be asked for (the move form); they count as filled. */
  assume?: string[];
}

const filled = (v: unknown) => v !== null && v !== undefined && !(typeof v === 'string' && !v.trim()) && !(Array.isArray(v) && !v.length);

/** Cleans check options: known keys only, short trimmed lists. */
export function cleanOptions(o: unknown): CheckOptions {
  const src = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
  const list = (v: unknown, max = 40) =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))].slice(0, max) : undefined;
  const out: CheckOptions = {};
  for (const k of ['subtaskTypes', 'skipTitles', 'links', 'fields', 'checklists'] as const) {
    const v = list(src[k]);
    if (v?.length) out[k] = v;
  }
  return out;
}

/** Runs a status's entry checks on an item; returns the reasons it can't enter, if any. */
export async function failedChecks(
  db: Queryable, itemId: string, checks: Check[], options: CheckOptions = {}, pending: Pending = {},
): Promise<string[]> {
  const out: string[] = [];
  const one = async (sql: string, params: unknown[]) => (await db.query(sql, params)).rows[0]?.n ?? 0;
  for (const c of checks) {
    if (c === 'assignee_set') {
      const assignee = pending.values && 'assignee' in pending.values ? pending.values.assignee : undefined;
      const n = assignee !== undefined ? Number(!filled(assignee)) : await one('SELECT (assignee_id IS NULL)::int AS n FROM work_items WHERE id = $1', [itemId]);
      if (n) out.push('nobody is assigned');
    } else if (c === 'subtasks_done') {
      const n = await one(
        `SELECT count(*)::int AS n FROM work_items c JOIN item_types t ON t.id = c.item_type_id AND t.subtask
         WHERE c.parent_id = $1 AND c.status <> 'done'
           AND (cardinality($2::uuid[]) = 0 OR c.item_type_id = ANY($2::uuid[]))
           AND NOT EXISTS (SELECT 1 FROM unnest($3::text[]) s WHERE left(lower(btrim(c.title)), length(s)) = lower(s))`,
        [itemId, options.subtaskTypes ?? [], options.skipTitles ?? []],
      );
      if (n) out.push(`${n} subtask${n === 1 ? ' is' : 's are'} not done`);
    } else if (c === 'no_open_bugs') {
      const n = await one(
        `SELECT count(*)::int AS n FROM work_items b WHERE b.status <> 'done' AND ${BUG_OF('$1')}`,
        [itemId],
      );
      if (n) out.push(`${n} bug${n === 1 ? ' found in it is' : 's found in it are'} still open`);
    } else if (c === 'criteria_covered') {
      const n = await one(
        `SELECT count(*)::int AS n FROM acceptance_criteria c WHERE c.work_item_id = $1
          AND NOT EXISTS (SELECT 1 FROM criterion_coverage cc WHERE cc.criterion_id = c.id)`,
        [itemId],
      );
      if (n) out.push(`${n} acceptance criteri${n === 1 ? 'on has' : 'a have'} no test`);
    } else if (c === 'tests_passed') {
      // Tests of the item: cases mapped to it or covering its criteria. None at all also fails.
      const n = await one(
        `WITH cases AS (
           SELECT test_case_id AS id FROM case_items WHERE work_item_id = $1
           UNION SELECT cc.test_case_id FROM criterion_coverage cc JOIN acceptance_criteria c ON c.id = cc.criterion_id WHERE c.work_item_id = $1
         ), latest AS (
           SELECT DISTINCT ON (r.test_case_id) r.test_case_id, r.status FROM test_results r
           WHERE r.test_case_id IN (SELECT id FROM cases) AND r.status <> 'untested'
           ORDER BY r.test_case_id, r.recorded_at DESC
         )
         SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM cases) THEN -1
                     ELSE (SELECT count(*)::int FROM cases c LEFT JOIN latest l ON l.test_case_id = c.id
                           WHERE l.status IS DISTINCT FROM 'passed') END AS n`,
        [itemId],
      );
      if (n < 0) out.push('it has no tests');
      else if (n) out.push(`${n} test${n === 1 ? " hasn't" : "s haven't"} passed`);
    } else if (c === 'note_given') {
      if (!pending.note?.trim() && !pending.assume?.includes('note')) out.push('the move needs a note saying why');
    } else if (c === 'link_present') {
      const wanted = LINK_LABELS.filter((l) => !options.links?.length || options.links.some((x) => x.trim().toLowerCase() === l.label));
      const outward = wanted.filter((l) => l.outward).map((l) => l.type);
      const inward = wanted.filter((l) => !l.outward).map((l) => l.type);
      // A link type that reads the same both ways (relates to) counts from either end.
      const both = wanted.filter((l) => l.outward && !LINK_LABELS.some((x) => x.type === l.type && !x.outward)).map((l) => l.type);
      const n = await one(
        `SELECT count(*)::int AS n FROM work_item_links WHERE (source_id = $1 AND link_type = ANY($2))
           OR (target_id = $1 AND link_type = ANY($3))`,
        [itemId, outward, [...inward, ...both]],
      );
      if (!n) out.push(options.links?.length ? `it needs a link: ${options.links.map((l) => `"${l}"`).join(' or ')}` : 'it needs a link to another item');
    } else if (c === 'fields_set') {
      const missing = await missingFields(db, itemId, options.fields ?? [], pending);
      if (missing.length) out.push(`fill in ${missing.map((m) => m.name).join(', ')}`);
    } else if (c === 'checklist_done') {
      const { rows } = await db.query(
        `SELECT c.name, (SELECT count(*)::int FROM unnest(c.items) i(text)
                         WHERE NOT EXISTS (SELECT 1 FROM item_checks k WHERE k.work_item_id = w.id AND k.checklist_id = c.id AND k.text = i.text)) AS open
         FROM work_items w JOIN checklists c ON c.project_id = w.project_id
         WHERE w.id = $1 AND (cardinality($2::uuid[]) = 0 OR c.id = ANY($2::uuid[]))
           -- A checklist only binds the issue types it is for.
           AND (cardinality(c.item_types) = 0 OR w.item_type_id = ANY(c.item_types))
         ORDER BY c.position`,
        [itemId, options.checklists ?? []],
      );
      for (const r of rows) if (r.open) out.push(`"${r.name}" has ${r.open} item${r.open === 1 ? '' : 's'} not ticked`);
    }
  }
  return out;
}

/** The fields among `wanted` that the item (with `pending` applied) leaves empty. */
export async function missingFields(
  db: Queryable, itemId: string, wanted: string[], pending: Pending = {},
): Promise<{ id: string; name: string }[]> {
  if (!wanted.length) return [];
  const { rows } = await db.query(
    `SELECT w.resolution, w.release_id, w.assignee_id, w.story_points, w.sprint_id, w.due_date, w.description, w.fields,
       -- Only fields the item's type shows can be asked for.
       COALESCE((SELECT json_agg(json_build_object('id', f.id, 'name', f.name)) FROM custom_fields f WHERE f.project_id = w.project_id
                   AND (cardinality(f.item_types) = 0 OR w.item_type_id = ANY(f.item_types))), '[]') AS custom
     FROM work_items w WHERE w.id = $1`,
    [itemId],
  );
  const item = rows[0];
  if (!item) return [];
  const builtIn: Record<BuiltInField, unknown> = {
    resolution: pending.resolution !== undefined ? pending.resolution : item.resolution,
    release: item.release_id, assignee: item.assignee_id, story_points: item.story_points, sprint: item.sprint_id,
    due_date: item.due_date, description: item.description,
  };
  const out: { id: string; name: string }[] = [];
  for (const key of wanted) {
    if (pending.assume?.includes(key)) continue;
    if (key in BUILT_IN_FIELDS) {
      const k = key as BuiltInField;
      const v = pending.values && k in pending.values ? pending.values[k] : builtIn[k];
      if (!filled(v)) out.push({ id: k, name: BUILT_IN_FIELDS[k] });
      continue;
    }
    const field = (item.custom as { id: string; name: string }[]).find((f) => f.id === key);
    if (!field) continue; // a removed field, or one this type doesn't show, asks for nothing
    const v = pending.values && key in pending.values ? pending.values[key] : item.fields?.[key];
    if (!filled(v)) out.push({ id: key, name: field.name });
  }
  return out;
}

export interface TargetState {
  id: string;
  name: string;
  enter_roles: string[];
  enter_checks: Check[];
}

export interface MoveItem {
  id: string;
  project_id: string;
  state_id: string | null;
  item_type_id?: string | null;
  labels?: string[];
  prev_state_id?: string | null;
}

/**
 * Why `ctx` can't move the item from its status to `to`, or null when it can.
 * A status kept for other issue types is refused whatever the project enforces. The rest
 * (moves, roles, checks) only apply when the project enforces transitions. Workspace owners
 * and admins skip role conditions, but not checks: a status's checks hold for everyone,
 * automation included.
 */
export async function transitionProblem(
  db: Queryable,
  ctx: RequestContext,
  item: MoveItem,
  to: string,
  pending: Pending = {},
): Promise<string | null> {
  if (item.state_id === to) return null;
  const { rows: s } = await db.query(
    `SELECT t.id, t.name, t.enter_roles, t.enter_checks, t.check_options, t.item_types, t.side,
       f.name AS from_name, COALESCE(f.side, false) AS from_side, p.transitions_enforced,
       (SELECT it.name FROM item_types it WHERE it.id = $3) AS type_name,
       (SELECT json_build_object('labels', x.labels, 'types', x.item_types, 'roles', x.roles)
          FROM workflow_transitions x WHERE x.from_state_id = f.id AND x.to_state_id = t.id) AS move
     FROM workflow_states t JOIN projects p ON p.id = t.project_id
     LEFT JOIN workflow_states f ON f.id = $2
     WHERE t.id = $1`,
    [to, item.state_id, item.item_type_id ?? null],
  );
  const target = s[0];
  if (!target) return null;
  if (target.item_types.length && !(item.item_type_id && target.item_types.includes(item.item_type_id))) {
    return `"${target.name}" is not a status for ${target.type_name ?? 'this type of'} items`;
  }
  if (!target.transitions_enforced || !item.state_id) return null;

  // Side statuses are open from anywhere, and an item in one can go back where it came from.
  const back = target.from_side && item.prev_state_id === to;
  if (!target.side && !back) {
    const move = target.move as { labels: string[]; types: string[]; roles: string[] } | null;
    const forType = (types: string[]) => !types.length || (!!item.item_type_id && types.includes(item.item_type_id));
    if (!move || !forType(move.types)) {
      const { rows: next } = await db.query(
        `SELECT t.name FROM workflow_transitions x JOIN workflow_states t ON t.id = x.to_state_id
         WHERE x.from_state_id = $1 AND (cardinality(t.item_types) = 0 OR $2::uuid = ANY(t.item_types))
           AND (cardinality(x.item_types) = 0 OR $2::uuid = ANY(x.item_types)) ORDER BY t.position`,
        [item.state_id, item.item_type_id ?? null],
      );
      return `the workflow has no move from "${target.from_name}" to "${target.name}"${move ? ` for ${target.type_name ?? 'this type of'} items` : ''}` +
        (next.length ? `; from "${target.from_name}" it can go to ${next.map((r) => `"${r.name}"`).join(', ')}` : '');
    }
    if (move.labels.length && !move.labels.some((l) => (item.labels ?? []).some((x) => x.toLowerCase() === l.toLowerCase()))) {
      return `only items labelled ${move.labels.map((l) => `"${l}"`).join(' or ')} can move from "${target.from_name}" to "${target.name}"`;
    }
    if (move.roles.length) {
      const problem = await roleProblem(db, ctx, item.project_id, move.roles, `move items from "${target.from_name}" to "${target.name}"`);
      if (problem) return problem;
    }
  }
  if (target.enter_roles.length) {
    const problem = await roleProblem(db, ctx, item.project_id, target.enter_roles, `move items to "${target.name}"`);
    if (problem) return problem;
  }
  const failed = await failedChecks(db, item.id, target.enter_checks, cleanOptions(target.check_options), pending);
  if (failed.length) return `it can't move to "${target.name}" yet: ${failed.join('; ')}`;
  return null;
}

/** Why `ctx` isn't in one of `roleIds` in the project, or null when they are. Owners always are, and admins who administer the project. */
async function roleProblem(db: Queryable, ctx: RequestContext, projectId: string, roleIds: string[], what: string): Promise<string | null> {
  const { rows: m } = await db.query('SELECT via, role_ids, permissions FROM project_access($1, $2)', [projectId, ctx.userId]);
  if (m[0]?.via === 'owner' || (ctx.role === 'admin' && m[0]?.permissions.includes('administer'))) return null;
  if (m[0]?.role_ids.some((id: string) => roleIds.includes(id))) return null;
  const { rows: roles } = await db.query('SELECT name FROM project_roles WHERE id = ANY($1) ORDER BY position', [roleIds]);
  return `only ${roles.map((r) => r.name).join(' or ')} can ${what}`;
}

/**
 * What a move into `to` will ask for that a form can collect: a note, and fields that are
 * empty now. Only when the project enforces transitions; `fields` are built-in names or custom ids.
 */
export async function moveAsks(db: Queryable, item: MoveItem, to: string): Promise<{ note: boolean; fields: { id: string; name: string }[] }> {
  const { rows } = await db.query(
    `SELECT t.enter_checks, t.check_options FROM workflow_states t JOIN projects p ON p.id = t.project_id
     WHERE t.id = $1 AND p.transitions_enforced`,
    [to],
  );
  if (!rows[0]) return { note: false, fields: [] };
  const checks: Check[] = rows[0].enter_checks;
  const options = cleanOptions(rows[0].check_options);
  return {
    note: checks.includes('note_given'),
    fields: checks.includes('fields_set') ? await missingFields(db, item.id, options.fields ?? []) : [],
  };
}
