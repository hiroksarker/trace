/**
 * TQL, Trace's query language for work items, in the spirit of Jira's JQL:
 *
 *   type = bug AND severity IN (major, critical) AND status != done ORDER BY priority DESC
 *   state = "Ready for QA" AND component = Payments
 *   issuetype = "QA Subtask" AND subtask = true
 *   assignee = me AND sprint = "Sprint 4"
 *   type = story AND coverage != full AND release = "1.0"
 *   text ~ "checkout" AND updated >= -7d
 *   resolution = "Won't Fix" AND "QA Task Type" = Regression
 *   opensubtasks != "Dev Subtask"
 *
 * A quoted name that is not a field above is one of the project's custom fields.
 * A query compiles to a SQL WHERE clause with numbered parameters, so values
 * never reach the SQL text. Field names and operators come from fixed tables.
 */

export class TqlError extends Error {
  constructor(
    message: string,
    /** Character offset in the query where the problem starts. */
    readonly position: number,
  ) {
    super(`${message} (at character ${position + 1})`);
  }
}

// ---- tokens ----

type TokenKind = 'word' | 'string' | 'op' | 'lparen' | 'rparen' | 'comma' | 'end';
interface Token {
  kind: TokenKind;
  text: string;
  pos: number;
}

const OPS = ['!=', '!~', '>=', '<=', '=', '~', '>', '<'];

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === '(' || ch === ')' || ch === ',') {
      tokens.push({ kind: ch === '(' ? 'lparen' : ch === ')' ? 'rparen' : 'comma', text: ch, pos: i });
      i++;
    } else if (ch === '"' || ch === "'") {
      const start = i++;
      let text = '';
      while (i < input.length && input[i] !== ch) {
        if (input[i] === '\\' && i + 1 < input.length) i++;
        text += input[i++];
      }
      if (i >= input.length) throw new TqlError('unclosed quote', start);
      i++;
      tokens.push({ kind: 'string', text, pos: start });
    } else {
      const op = OPS.find((o) => input.startsWith(o, i));
      if (op) {
        tokens.push({ kind: 'op', text: op, pos: i });
        i += op.length;
        continue;
      }
      const start = i;
      while (i < input.length && /[^\s(),"'=!~<>]/.test(input[i])) i++;
      if (i === start) throw new TqlError(`unexpected "${ch}"`, i);
      tokens.push({ kind: 'word', text: input.slice(start, i), pos: start });
    }
  }
  tokens.push({ kind: 'end', text: '', pos: input.length });
  return tokens;
}

// ---- fields ----

type FieldKind = 'enum' | 'text' | 'date' | 'bool' | 'user' | 'coverage' | 'labels';
interface Field {
  kind: FieldKind;
  /** SQL expression; for `text` with several columns, any of them may match. */
  sql: string[];
  values?: readonly string[];
  /** SQL used for ORDER BY, when the field can be sorted. */
  order?: string;
  /** For `user` fields: the id column, for `= me` and `IS EMPTY`. */
  id?: string;
  /** For a custom field: its value as lower-case JSON when it holds several choices, each of which it equals. */
  several?: string;
}

/** A custom field, by the parameter that holds its name. */
const customField = (name: string): Field => {
  const from = `FROM custom_fields cf WHERE cf.project_id = w.project_id AND lower(cf.name) = lower(btrim(${name}))`;
  return {
    kind: 'text',
    sql: [`(SELECT CASE WHEN cf.kind = 'user' THEN (SELECT cu.email FROM users cu WHERE cu.id::text = w.fields ->> cf.id::text) ELSE w.fields ->> cf.id::text END ${from})`],
    several: `SELECT lower((w.fields -> cf.id::text)::text)::jsonb ${from} AND jsonb_typeof(w.fields -> cf.id::text) = 'array'`,
  };
};

/** A person on the item besides its assignee, by email, such as its reporter. */
const userField = (column: string): Field => {
  const email = `(SELECT x.email FROM users x WHERE x.id = ${column})`;
  return { kind: 'user', sql: [email], order: email, id: column };
};

const rank = (column: string, values: readonly string[]) =>
  `CASE ${column} ${values.map((v, i) => `WHEN '${v}' THEN ${i}`).join(' ')} END`;

export const STATUS_VALUES = ['backlog', 'todo', 'in_progress', 'in_review', 'done'] as const;
const PRIORITY_VALUES = ['none', 'low', 'medium', 'high', 'urgent'] as const;
const SEVERITY_VALUES = ['minor', 'major', 'critical'] as const;
const TYPE_VALUES = ['epic', 'story', 'task', 'bug'] as const;
const COVERAGE_VALUES = ['none', 'partial', 'full'] as const;

const ISSUE_TYPE = '(SELECT it.name FROM item_types it WHERE it.id = w.item_type_id)';
const COMPONENT_NAMES = `ARRAY(SELECT c.name FROM work_item_components wc JOIN components c ON c.id = wc.component_id WHERE wc.work_item_id = w.id)`;

const EPIC_OF = `(SELECT ep.key || '-' || e.number FROM work_items e JOIN projects ep ON ep.id = e.project_id
  WHERE e.type = 'epic' AND (e.id = w.parent_id OR e.id = parent.parent_id) LIMIT 1)`;
const LINKED_KEYS = `ARRAY(SELECT lp.key || '-' || o.number FROM work_item_links l
  JOIN work_items o ON o.id = CASE WHEN l.source_id = w.id THEN l.target_id ELSE l.source_id END
  JOIN projects lp ON lp.id = o.project_id WHERE w.id IN (l.source_id, l.target_id))`;
/**
 * Matches bugs found in an item: bugs under it, or linked to it as "found in". `b` is the bug.
 * The ids are gathered through the parent and link indexes first; an OR over the two made Postgres
 * compare every open bug with every item.
 */
export const BUG_OF = (item: string) => `b.type = 'bug' AND b.id = ANY(ARRAY(
  SELECT kid.id FROM work_items kid WHERE kid.parent_id = ${item}
  UNION ALL SELECT l.source_id FROM work_item_links l WHERE l.target_id = ${item} AND l.link_type = 'found_in'))`;
export const BUGS_OF = (item: string) => `SELECT 1 FROM work_items b WHERE ${BUG_OF(item)}`;

/** Fields a query can use. The base query must join p, u, r, s and cov (see search.service). */
export const FIELDS: Record<string, Field> = {
  project: { kind: 'text', sql: ['p.key'], order: 'p.key' },
  type: { kind: 'enum', sql: ['w.type'], values: TYPE_VALUES, order: 'w.type' },
  status: { kind: 'enum', sql: ['w.status'], values: STATUS_VALUES, order: rank('w.status', STATUS_VALUES) },
  // The project's own status, such as "Ready for QA"; `status` is its stage.
  state: {
    kind: 'text', sql: ['(SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id)'],
    order: '(SELECT ws.position FROM workflow_states ws WHERE ws.id = w.state_id)',
  },
  // The project's own issue type, such as "QA Subtask"; `type` is its base (epic, story, task or bug).
  issuetype: { kind: 'text', sql: [ISSUE_TYPE], order: '(SELECT it.position FROM item_types it WHERE it.id = w.item_type_id)' },
  subtask: { kind: 'bool', sql: ['COALESCE((SELECT it.subtask FROM item_types it WHERE it.id = w.item_type_id), FALSE)'] },
  priority: { kind: 'enum', sql: ['w.priority'], values: PRIORITY_VALUES, order: rank('w.priority', PRIORITY_VALUES) },
  severity: { kind: 'enum', sql: ['w.severity'], values: SEVERITY_VALUES, order: rank('w.severity', SEVERITY_VALUES) },
  assignee: { kind: 'user', sql: ['u.email'], order: 'u.email', id: 'w.assignee_id' },
  // Who raised it, and who tests it.
  reporter: userField('w.reporter_id'),
  qa: userField('w.qa_assignee_id'),
  release: { kind: 'text', sql: ['r.name'], order: 'r.name' },
  sprint: { kind: 'text', sql: ['s.name'], order: 's.name' },
  title: { kind: 'text', sql: ['w.title'], order: 'w.title' },
  description: { kind: 'text', sql: ['w.description'] },
  text: { kind: 'text', sql: ['w.title', 'w.description'] },
  claimed: { kind: 'bool', sql: ['(w.claimed_by IS NOT NULL)'] },
  claimedby: { kind: 'text', sql: ['w.claimed_by'], order: 'w.claimed_by' },
  created: { kind: 'date', sql: ['w.created_at'], order: 'w.created_at' },
  updated: { kind: 'date', sql: ['w.updated_at'], order: 'w.updated_at' },
  due: { kind: 'date', sql: ['w.due_date'], order: 'w.due_date' },
  // When the item last moved to another status, or when it was created; for SLA rules.
  statuschanged: {
    kind: 'date',
    sql: [`COALESCE((SELECT max(h.at) FROM history h WHERE h.entity_type = 'work_item' AND h.entity_id = w.id
             AND (h.changes ? 'status' OR h.changes ? 'state')), w.created_at)`],
  },
  // True when the item has subtasks and every one is done.
  subtasksdone: {
    kind: 'bool',
    sql: [`(EXISTS (SELECT 1 FROM work_items c JOIN item_types ct ON ct.id = c.item_type_id AND ct.subtask WHERE c.parent_id = w.id)
            AND NOT EXISTS (SELECT 1 FROM work_items c JOIN item_types ct ON ct.id = c.item_type_id AND ct.subtask
                             WHERE c.parent_id = w.id AND c.status <> 'done'))`],
  },
  // The issue types of its subtasks that aren't done yet: `opensubtasks != "Dev Subtask"` once every Dev Subtask is.
  opensubtasks: {
    kind: 'labels',
    sql: [`ARRAY(SELECT ct.name FROM work_items c JOIN item_types ct ON ct.id = c.item_type_id AND ct.subtask
            WHERE c.parent_id = w.id AND c.status <> 'done')`],
  },
  // Why a finished item finished: Done, Duplicate, Won't Fix...; empty while it is open.
  resolution: { kind: 'text', sql: ['w.resolution'], order: 'w.resolution' },
  coverage: { kind: 'coverage', sql: ['cov.level'], values: COVERAGE_VALUES, order: rank('cov.level', COVERAGE_VALUES) },
  labels: { kind: 'labels', sql: ['w.labels'] },
  label: { kind: 'labels', sql: ['w.labels'] },
  // The project's components, such as "Payments"; an item can be in several.
  component: { kind: 'labels', sql: [COMPONENT_NAMES] },
  components: { kind: 'labels', sql: [COMPONENT_NAMES] },
  key: { kind: 'text', sql: [`(p.key || '-' || w.number)`], order: 'p.key, w.number' },
  // The item it sits under, such as `parent = SHOP-2`.
  parent: { kind: 'text', sql: [`(p.key || '-' || parent.number)`] },
  // The epic above it: its parent if that is an epic, else its parent's epic, as Jira's "Epic Link".
  epic: { kind: 'text', sql: [EPIC_OF] },
  // Items linked to it either way (blocks, relates, found in...), such as `linked = SHOP-2`.
  linked: { kind: 'labels', sql: [LINKED_KEYS] },
  // True when a bug found in it (under it, or linked as "found in") is not done yet.
  openbugs: { kind: 'bool', sql: [`EXISTS (${BUGS_OF('w.id')} AND b.status <> 'done')`] },
};

const OPS_BY_KIND: Record<FieldKind, string[]> = {
  enum: ['=', '!=', 'in', 'not in', 'empty', 'not empty'],
  text: ['=', '!=', '~', '!~', 'in', 'not in', 'empty', 'not empty'],
  user: ['=', '!=', 'in', 'not in', 'empty', 'not empty'],
  date: ['=', '!=', '>', '>=', '<', '<='],
  bool: ['=', '!='],
  coverage: ['=', '!=', 'in', 'not in'],
  labels: ['=', '!=', 'in', 'not in', 'empty', 'not empty'],
};

// ---- compile ----

export interface Compiled {
  /** SQL boolean expression; `TRUE` for an empty query. */
  where: string;
  params: unknown[];
  orderBy: string;
}

export interface CompileOptions {
  /** The caller's user id, for `assignee = me`. */
  userId: string;
  /** Number of parameters the caller already uses before the query's own. */
  paramOffset?: number;
  /** Today's date, for relative dates such as `-7d`; defaults to now. */
  now?: Date;
}

const MAX_DEPTH = 25;
const MAX_CLAUSES = 60;

export function compile(query: string, opts: CompileOptions): Compiled {
  if (query.length > 2000) throw new TqlError('query is longer than 2000 characters', 2000);
  const tokens = tokenize(query);
  const params: unknown[] = [];
  const offset = opts.paramOffset ?? 0;
  let at = 0;
  let clauses = 0;

  const peek = () => tokens[at];
  const next = () => tokens[at++];
  const isWord = (t: Token, w: string) => t.kind === 'word' && t.text.toLowerCase() === w;
  const param = (value: unknown) => {
    params.push(value);
    return `$${offset + params.length}`;
  };
  const expect = (kind: TokenKind, what: string) => {
    const t = next();
    if (t.kind !== kind) throw new TqlError(`expected ${what}`, t.pos);
    return t;
  };

  function value(): Token {
    const t = next();
    if (t.kind !== 'word' && t.kind !== 'string') throw new TqlError('expected a value', t.pos);
    return t;
  }

  function list(): Token[] {
    expect('lparen', '"(" to start a list');
    const out = [value()];
    while (peek().kind === 'comma') {
      next();
      out.push(value());
    }
    expect('rparen', '")" to close the list');
    return out;
  }

  function enumValue(name: string, f: Field, t: Token): string {
    const v = t.text.toLowerCase().replace(/[\s-]/g, '_');
    if (!f.values!.includes(v)) {
      throw new TqlError(`${name} is one of ${f.values!.join(', ')}; got "${t.text}"`, t.pos);
    }
    return v;
  }

  function dateValue(t: Token): Date {
    // -7d is seven days ago; +2d is two days from now.
    const rel = /^([-+])(\d{1,4})([dwmh])$/i.exec(t.text);
    if (rel && t.kind === 'word') {
      const n = Number(rel[2]) * (rel[1] === '+' ? -1 : 1);
      const ms = { h: 3600e3, d: 86400e3, w: 7 * 86400e3, m: 30 * 86400e3 }[rel[3].toLowerCase() as 'h' | 'd' | 'w' | 'm'];
      return new Date((opts.now ?? new Date()).getTime() - n * ms);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(t.text) && !Number.isNaN(Date.parse(t.text))) return new Date(t.text);
    throw new TqlError(`dates look like 2026-12-31, -7d or +2d; got "${t.text}"`, t.pos);
  }

  /** SQL for `field op value` with one value. */
  function single(name: string, f: Field, op: string, t: Token): string {
    if (f.kind === 'bool') {
      const v = t.text.toLowerCase();
      if (v !== 'true' && v !== 'false') throw new TqlError(`${name} is true or false`, t.pos);
      return `${f.sql[0]} ${op === '=' ? '=' : 'IS DISTINCT FROM'} ${v.toUpperCase()}`;
    }
    if (f.kind === 'date') {
      const d = dateValue(t);
      const col = f.sql[0];
      if (op === '=' || op === '!=') {
        // A day matches anything inside it.
        const day = d.toISOString().slice(0, 10);
        const inDay = `${col} >= ${param(day)}::date AND ${col} < ${param(day)}::date + 1`;
        return op === '=' ? `(${inDay})` : `NOT (${inDay})`;
      }
      return `${col} ${op} ${param(d.toISOString())}`;
    }
    if (f.kind === 'user' && isWord(t, 'me') && t.kind === 'word') {
      const col = f.id ?? 'w.assignee_id';
      return op === '=' ? `${col} = ${param(opts.userId)}` : `${col} IS DISTINCT FROM ${param(opts.userId)}`;
    }
    if (f.kind === 'labels') {
      // labels = x means the item has the label x (any case); != means it doesn't. Same for components.
      const has = `EXISTS (SELECT 1 FROM unnest(${f.sql[0]}) l WHERE lower(l) = lower(${param(t.text)}))`;
      return op === '=' ? has : `NOT ${has}`;
    }
    if (f.kind === 'enum' || f.kind === 'coverage') {
      const p = param(enumValue(name, f, t));
      return op === '=' ? `${f.sql[0]} = ${p}` : `${f.sql[0]} IS DISTINCT FROM ${p}`;
    }
    // text and user
    if (op === '~' || op === '!~') {
      const p = param(`%${t.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      const any = f.sql.map((c) => `${c} ILIKE ${p}`).join(' OR ');
      return op === '~' ? `(${any})` : `NOT COALESCE(${any}, FALSE)`;
    }
    const p = param(t.text);
    // A custom field can hold several choices; it equals each of them.
    const any = [
      ...f.sql.map((c) => `lower(${c}) = lower(${p})`),
      ...(f.several ? [`(${f.several}) @> to_jsonb(lower(${p}))`] : []),
    ].join(' OR ');
    return op === '=' ? `(${any})` : `NOT COALESCE(${any}, FALSE)`;
  }

  function clause(): string {
    if (++clauses > MAX_CLAUSES) throw new TqlError(`a query can have at most ${MAX_CLAUSES} conditions`, peek().pos);
    const fieldTok = next();
    if (fieldTok.kind !== 'word' && fieldTok.kind !== 'string') throw new TqlError('expected a field name', fieldTok.pos);
    const name = fieldTok.text.toLowerCase();
    // A quoted name that isn't a built-in field is a custom field of the item's project, read as text (a person as their email).
    // Object.hasOwn, so a name like "constructor" or "__proto__" is treated as a custom field, not a prototype member.
    const f: Field | undefined =
      (Object.hasOwn(FIELDS, name) ? FIELDS[name] : undefined) ??
      (fieldTok.kind === 'string' && name.trim() ? customField(param(fieldTok.text)) : undefined);
    if (!f) {
      throw new TqlError(`unknown field "${fieldTok.text}"; fields are ${Object.keys(FIELDS).join(', ')}, or a custom field in quotes`, fieldTok.pos);
    }

    let op: string;
    const t = peek();
    if (t.kind === 'op') op = next().text;
    else if (isWord(t, 'in')) (next(), (op = 'in'));
    else if (isWord(t, 'not') && isWord(tokens[at + 1], 'in')) (at += 2, (op = 'not in'));
    else if (isWord(t, 'is')) {
      next();
      const not = isWord(peek(), 'not') ? (next(), true) : false;
      const e = next();
      if (!isWord(e, 'empty') && !isWord(e, 'null')) throw new TqlError('expected EMPTY after IS', e.pos);
      op = not ? 'not empty' : 'empty';
    } else throw new TqlError(`expected an operator after ${name}`, t.pos);

    if (!OPS_BY_KIND[f.kind].includes(op)) {
      throw new TqlError(`${name} does not support ${op.toUpperCase()}`, t.pos);
    }

    if (op === 'empty' || op === 'not empty') {
      if (f.kind === 'labels') return `cardinality(${f.sql[0]}) ${op === 'empty' ? '=' : '>'} 0`;
      const col = f.kind === 'user' ? (f.id ?? 'w.assignee_id') : f.sql[0];
      return `${col} IS ${op === 'empty' ? '' : 'NOT '}NULL`;
    }
    if (op === 'in' || op === 'not in') {
      const parts = list().map((v) => single(name, f, '=', v));
      return op === 'in' ? `(${parts.join(' OR ')})` : `NOT COALESCE(${parts.join(' OR ')}, FALSE)`;
    }
    if ((op === '>' || op === '<' || op === '>=' || op === '<=') && f.kind !== 'date') {
      throw new TqlError(`${name} cannot be compared with ${op}`, t.pos);
    }
    return single(name, f, op, value());
  }

  function factor(depth: number): string {
    if (depth > MAX_DEPTH) throw new TqlError('the query is nested too deeply', peek().pos);
    if (isWord(peek(), 'not') && !isWord(tokens[at + 1], 'in')) {
      next();
      return `NOT COALESCE(${factor(depth + 1)}, FALSE)`;
    }
    if (peek().kind === 'lparen') {
      next();
      const inner = expr(depth + 1);
      expect('rparen', '")"');
      return `(${inner})`;
    }
    return clause();
  }

  function term(depth: number): string {
    const parts = [factor(depth)];
    while (isWord(peek(), 'and')) {
      next();
      parts.push(factor(depth));
    }
    return parts.length > 1 ? `(${parts.join(' AND ')})` : parts[0];
  }

  function expr(depth: number): string {
    const parts = [term(depth)];
    while (isWord(peek(), 'or')) {
      next();
      parts.push(term(depth));
    }
    return parts.length > 1 ? `(${parts.join(' OR ')})` : parts[0];
  }

  const atOrder = () => isWord(peek(), 'order') && isWord(tokens[at + 1], 'by');
  const where = peek().kind === 'end' || atOrder() ? 'TRUE' : expr(0);

  const order: string[] = [];
  if (atOrder()) {
    at += 2;
    do {
      if (order.length) next(); // comma
      const ft = next();
      const f = ft.kind === 'word' && Object.hasOwn(FIELDS, ft.text.toLowerCase()) ? FIELDS[ft.text.toLowerCase()] : undefined;
      if (!f?.order) throw new TqlError(`cannot sort by "${ft.text}"`, ft.pos);
      let dir = 'ASC';
      if (isWord(peek(), 'asc') || isWord(peek(), 'desc')) dir = next().text.toUpperCase();
      order.push(
        ...f.order.split(', ').map((col) => `${col} ${dir} NULLS LAST`),
      );
    } while (peek().kind === 'comma');
  }
  if (peek().kind !== 'end') throw new TqlError(`unexpected "${peek().text}"`, peek().pos);
  order.push('p.key ASC', 'w.number ASC');
  return { where, params, orderBy: order.join(', ') };
}
