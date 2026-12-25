import type { Change } from './store';

/**
 * Shows changes that wait for a connection on top of what the server last said. What is kept from the server stays as
 * it came; each read applies the waiting changes to it, so nothing has to be undone when one is refused.
 */

// The answers are the API's JSON, in every shape it has.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

export interface Context {
  /** The person: their id in this workspace and their name. */
  meId: string;
  meName: string;
  /** What the server last said at an address, without waiting changes. */
  kept(path: string): Promise<Json | undefined>;
}

/** Numbers this high are only ever given here, until the server gives a real one. */
export const TEMP_FROM = 9_000_001;
export const isTemp = (text: string) => /-9\d{6}$/.test(text);

const projectOf = (ref: string) => ref.split('-')[0];
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const iso = (at: number) => new Date(at).toISOString();

/** "2h 30m" in minutes; a day is 8 hours and a week 5 days, as on the server. */
export function minutes(text: string): number {
  const each: Record<string, number> = { w: 2400, d: 480, h: 60, m: 1 };
  return Math.round([...text.toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*([wdhm])/g)].reduce((n, [, v, u]) => n + Number(v) * each[u], 0));
}

/** A change to a ticket or case, in the names its page uses. */
export async function changed(body: Record<string, Json>, project: string, c: Context): Promise<Record<string, Json>> {
  const out: Record<string, Json> = {};
  for (const [field, value] of Object.entries(body)) {
    if (value === undefined || field === 'note') continue;
    if (field === 'state' || field === 'status') {
      const states: Json[] = (await c.kept(`/projects/${project}/workflow`)) ?? [];
      const to = states.find((s) => (field === 'state' ? s.id === value || s.name === value : s.stage === value));
      if (to) Object.assign(out, { state_id: to.id, state: to.name, status: to.stage });
      else out[field] = value;
    } else if (field === 'estimate') {
      out.estimate_minutes = value ? minutes(value) : null;
    } else if (field === 'issueType') {
      const type = ((await c.kept(`/projects/${project}/issue-types`)) ?? []).find((t: Json) => t.id === value || t.name === value);
      if (type) Object.assign(out, { item_type_id: type.id, issue_type: type.name, type: type.base, subtask: type.subtask });
    } else {
      out[snake(field)] = value;
      if (field === 'assigneeId') out.assignee = await nameOf(value as string | null, c);
    }
  }
  return out;
}

async function nameOf(id: string | null, c: Context): Promise<string | null> {
  if (!id) return null;
  const m = ((await c.kept('/members')) ?? []).find((x: Json) => x.id === id);
  return m ? m.name || m.email : null;
}

/** Puts new values on every row about `ref`, wherever it is in an answer. Rows only get the columns they have. */
export function patchRows(data: Json, ref: string, values: Record<string, Json>, whole = false): void {
  if (Array.isArray(data)) return data.forEach((d) => patchRows(d, ref, values));
  if (!data || typeof data !== 'object') return;
  if (data.ref === ref && 'title' in data) {
    for (const [k, v] of Object.entries(values)) {
      if (k === 'fields') data.fields = { ...data.fields, ...v };
      else if (whole || k in data) data[k] = v;
    }
  }
  for (const v of Object.values(data)) if (v && typeof v === 'object') patchRows(v, ref, values);
}

const setIn = (list: Json[], value: Json, on: boolean) => (on ? (list.includes(value) ? list : [...list, value]) : list.filter((x) => x !== value));

/** A ticket made here, as its page shows it. */
async function newItem(ch: Change, project: string, c: Context): Promise<Json> {
  const b = ch.body as Json;
  const values = await changed(
    Object.fromEntries(Object.entries(b).filter(([k]) => !['criteria', 'type'].includes(k) && !(k === 'issueType' && !b.issueType))), project, c,
  );
  const states: Json[] = (await c.kept(`/projects/${project}/workflow`)) ?? [];
  const first = states.find((s) => !s.side);
  return {
    ref: `${project}-${ch.tempNumber}`, id: ch.tempId, type: b.type ?? 'task', issue_type: null, item_type_id: null, subtask: false,
    description: '', priority: 'medium', severity: null, parent_ref: null, release_id: null, sprint_id: null, claimed_by: null,
    status: first?.stage ?? 'backlog', state_id: first?.id ?? null, state: first?.name ?? null,
    labels: [], components: [], story_points: null, start_date: null, due_date: null, assignee_id: null, assignee: null,
    reporter_id: c.meId, qa_assignee_id: null, estimate_minutes: null, resolution: null, fields: {}, subtasks_total: 0, subtasks_done: 0,
    created_at: iso(ch.at), updated_at: iso(ch.at),
    criteria: (b.criteria ?? []).map((text: string, i: number) => ({ id: `${ch.tempId}-${i}`, text, covered_by: [] })),
    links: [], subtasks: [], issue_links: [], bugs: [], children: [], checklists: [], starred: false,
    ...values,
  };
}

const newCase = (ch: Change, project: string): Json => ({
  ref: `${project}-TC-${ch.tempNumber}`, id: ch.tempId, title: '', feature: '', preconditions: '', steps: [], data_table: null, automation_key: null,
  tags: [], items: [], template: 'steps', case_type: 'functional', priority: 'medium', estimate_minutes: null, objective: '', steps_text: '',
  expected_text: '', status: 'draft', created_by: null, reviewed_by: null, reviewed_at: null, review_note: null, created_at: iso(ch.at), updated_at: iso(ch.at),
  ...Object.fromEntries(Object.entries(ch.body ?? {}).filter(([k, v]) => k !== 'itemRefs' && k !== 'estimate' && v !== undefined).map(([k, v]) => [snake(k), v])),
});

const newDoc = (ch: Change, project: string, c: Context): Json => {
  const b = ch.body as Json;
  return {
    id: ch.tempId, number: ch.tempNumber, ref: `${project}-DOC-${ch.tempNumber}`, project_key: project, parent_id: null, title: b.title, emoji: b.emoji ?? '',
    body: b.body ?? '', content: null, status: 'draft', verified_until: null, version: 1, created_by: c.meName, updated_by: c.meName,
    created_at: iso(ch.at), updated_at: iso(ch.at), breadcrumbs: [], owner: null, refs: [], backlinks: [], children: [], open_comments: 0, open_tasks: 0,
    freshness: { changed: [], expired: false }, position: 1_000_000, space: null, link: null,
  };
};

// As the server adds up a test's rows: the worst one decides.
const WORST = ['failed', 'blocked', 'retest', 'untested', 'passed', 'skipped'];

function setResult(run: Json, caseRef: string, status: string, custom: string | null, message: string | null, ch: Change, c: Context) {
  const row = run.results?.find((r: Json) => r.caseRef === caseRef);
  if (!row) return;
  const count = (o: Json, k: string | null, by: number) => k && o && (o[k] = Math.max(0, (o[k] ?? 0) + by));
  count(run.summary, row.status, -1);
  count(run.summary, status, 1);
  run.custom ??= {};
  count(run.custom, row.custom_status_id, -1);
  count(run.custom, custom, 1);
  Object.assign(row, { status, custom_status_id: custom, message, recorded_by: c.meName, recorded_at: iso(ch.at) });
  const ms = (ch.body as Json)?.durationMs;
  if (ms) row.duration_ms = ms;
}

function addToTree(nodes: Json[], page: Json, parent: number | null | undefined) {
  nodes.push({ ...page, parent_id: nodes.find((n) => n.number === parent)?.id ?? null });
}

/** Something people may do without a connection. Anything not here says it needs one. */
export interface Kind {
  method: string;
  /** Where it is sent. */
  path: RegExp;
  /** What it makes gets a number and an id here until the server gives real ones. */
  makes?: true;
  /** The page whose values it changes, to notice a teammate's change to the same field. */
  page?: (m: string[]) => string;
  /** The answer the app expects, when it isn't the page itself. */
  answer: (ch: Change, m: string[], read: (path: string) => Promise<Json>, c: Context) => Promise<Json> | Json;
  /** Shows the change in the answer kept for `path`. */
  show?: (data: Json, path: string, ch: Change, m: string[], c: Context) => Promise<void> | void;
}

const ITEM = '([A-Z][A-Z0-9]{1,9}-\\d+)';
const activityOf = (path: string, ref: string) => path === `/items/${ref}/activity`;
const at = (re: string) => new RegExp(`^${re}$`);

export const KINDS: Kind[] = [
  {
    method: 'POST', path: at('/projects/([^/]+)/items'), makes: true,
    answer: (ch, [project], _read, c) => newItem(ch, project, c),
    async show(data, path, ch, [project], c) {
      const item = await newItem(ch, project, c);
      const [page, query = ''] = path.split('?');
      const q = new URLSearchParams(query);
      if (page === `/projects/${project}/items`) data.unshift(item);
      else if (page === `/projects/${project}/items/pick`) {
        const text = (q.get('text') ?? '').toLowerCase();
        if (!text || item.title.toLowerCase().includes(text)) data.unshift({ ref: item.ref, title: item.title, type: item.type, status: item.status });
      } else if (page === `/projects/${project}/backlog`) {
        if (item.sprint_id && data.sprints[item.sprint_id]) data.sprints[item.sprint_id].push(item);
        else if (!item.sprint_id && q.get('offset') === '0' && item.type !== 'epic') {
          data.backlog.push(item);
          data.total++;
        }
      } else if (page === '/home/mine' && item.assignee_id === c.meId) {
        data.push({ ...item, project_key: project, project_name: project, sprint: null, sprint_ends: null, roles: ['assignee'], qa_assignee: null, reporter: c.meName, starred: false });
      } else if (item.parent_ref && page === `/items/${item.parent_ref}`) {
        const list = item.subtask ? 'subtasks' : data.type === 'epic' ? 'children' : item.type === 'bug' ? 'bugs' : 'subtasks';
        (data[list] ??= []).push({ ...item, open_bugs: 0 });
      }
    },
  },
  {
    method: 'PATCH', path: at(`/items/${ITEM}`), page: ([ref]) => `/items/${ref}`,
    answer: (_ch, [ref], read) => read(`/items/${ref}`),
    async show(data, path, ch, [ref], c) {
      const page = path.split('?')[0];
      const values = { ...(await changed(ch.body ?? {}, projectOf(ref), c)), updated_at: iso(ch.at) };
      patchRows(data, ref, values, page === `/items/${ref}`);
      if (page === `/items/${ref}/transitions` && 'state_id' in values && Array.isArray(data)) for (const t of data) t.current = t.id === values.state_id;
      if (page.endsWith('/backlog') && 'sprint_id' in values) place(data, ref, (values.sprint_id as string | null) ?? null);
    },
  },
  {
    method: 'POST', path: at('/projects/([^/]+)/backlog/rank'),
    answer: (ch) => ({ ref: (ch.body as Json).ref, rank: 0, sprintId: (ch.body as Json).sprintId ?? null }),
    show(data, path, ch, [project]) {
      const b = ch.body as Json;
      const page = path.split('?')[0];
      if (b.sprintId !== undefined) patchRows(data, b.ref, { sprint_id: b.sprintId });
      if (page === `/projects/${project}/backlog`) place(data, b.ref, b.sprintId, b.after, b.before);
    },
  },
  {
    method: 'POST', path: at(`/items/${ITEM}/comments`), makes: true,
    answer: (ch) => ({ id: ch.tempId }),
    show(data, path, ch, [ref], c) {
      if (!activityOf(path, ref)) return;
      const b = ch.body as Json;
      data.comments.push({
        id: ch.tempId, parent_id: b.parentId ?? null, author_id: c.meId, author: c.meName, body: b.body, created_at: iso(ch.at), edited_at: null,
        deleted: false, reactions: [],
      });
    },
  },
  {
    method: 'PATCH', path: at(`/items/${ITEM}/comments/([^/]+)`),
    answer: (_ch, [, id]) => ({ id }),
    show(data, path, ch, [ref, id]) {
      const said = activityOf(path, ref) && data.comments.find((x: Json) => x.id === id);
      if (said) Object.assign(said, { body: (ch.body as Json).body, edited_at: iso(ch.at) });
    },
  },
  {
    method: 'DELETE', path: at(`/items/${ITEM}/comments/([^/]+)`),
    answer: (_ch, [, id]) => ({ id }),
    show(data, path, _ch, [ref, id]) {
      if (!activityOf(path, ref)) return;
      const answered = data.comments.some((x: Json) => x.parent_id === id);
      if (answered) Object.assign(data.comments.find((x: Json) => x.id === id) ?? {}, { deleted: true, body: '' });
      else data.comments = data.comments.filter((x: Json) => x.id !== id);
    },
  },
  {
    method: 'PUT', path: at(`/items/${ITEM}/comments/([^/]+)/reactions`),
    answer: (_ch, [, id]) => ({ id }),
    show(data, path, ch, [ref, id], c) {
      const said = activityOf(path, ref) && data.comments.find((x: Json) => x.id === id);
      if (!said) return;
      const { emoji, on } = ch.body as Json;
      const r = said.reactions.find((x: Json) => x.emoji === emoji);
      if (r) Object.assign(r, { mine: on, people: setIn(r.people, c.meName, on) });
      else if (on) said.reactions.push({ emoji, people: [c.meName], mine: true });
      said.reactions = said.reactions.filter((x: Json) => x.people.length);
    },
  },
  {
    method: 'POST', path: at(`/items/${ITEM}/worklogs`), makes: true,
    answer: (ch) => ({ id: ch.tempId }),
    show(data, path, ch, [ref], c) {
      if (!activityOf(path, ref)) return;
      const b = ch.body as Json;
      const spent = minutes(b.time);
      data.worklogs.unshift({ id: ch.tempId, author_id: c.meId, author: c.meName, minutes: spent, worked_on: b.workedOn ?? iso(ch.at).slice(0, 10), note: b.note ?? '', created_at: iso(ch.at) });
      data.time.spent += spent;
      if (data.time.remaining !== null) data.time.remaining = Math.max(0, data.time.remaining - spent);
    },
  },
  {
    method: 'DELETE', path: at(`/items/${ITEM}/worklogs/([^/]+)`),
    answer: (_ch, [, id]) => ({ id }),
    show(data, path, _ch, [ref, id]) {
      const w = activityOf(path, ref) && data.worklogs.find((x: Json) => x.id === id);
      if (!w) return;
      data.worklogs = data.worklogs.filter((x: Json) => x !== w);
      data.time.spent -= w.minutes;
    },
  },
  {
    method: 'POST', path: at(`/items/${ITEM}/attachments\\?.*`), makes: true,
    answer: (ch, _m, _read, c) => newFile(ch, c),
    show: (data, path, ch, [ref], c) => void (activityOf(path, ref) && data.attachments.push(newFile(ch, c))),
  },
  {
    method: 'DELETE', path: at(`/items/${ITEM}/attachments/([^/]+)`),
    answer: (_ch, [, id]) => ({ id }),
    show: (data, path, _ch, [ref, id]) => void (activityOf(path, ref) && (data.attachments = data.attachments.filter((x: Json) => x.id !== id))),
  },
  ...(['PUT', 'DELETE'] as const).flatMap((method): Kind[] => [
    {
      method, path: at(`/items/${ITEM}/star`),
      answer: () => ({ starred: method === 'PUT' }),
      show: (data, path, _ch, [ref]) => patchRows(data, ref, { starred: method === 'PUT' }, path === `/items/${ref}`),
    },
    {
      method, path: at(`/items/${ITEM}/watch`),
      answer: () => ({}),
      show(data, path, _ch, [ref], c) {
        if (!activityOf(path, ref)) return;
        data.watching = method === 'PUT';
        data.watchers = data.watchers.filter((w: Json) => w.id !== c.meId);
        if (data.watching) data.watchers.push({ id: c.meId, name: c.meName });
      },
    },
  ]),
  {
    method: 'PUT', path: at(`/items/${ITEM}/checks`),
    answer: async (_ch, [ref], read) => (await read(`/items/${ref}`)).checklists,
    show(data, path, ch, [ref], c) {
      if (path !== `/items/${ref}`) return;
      const b = ch.body as Json;
      const line = data.checklists?.find((l: Json) => l.id === b.checklist || l.name === b.checklist)?.items.find((i: Json) => i.text === b.text);
      if (line) Object.assign(line, { done: b.done, by: b.done ? c.meName : null, at: b.done ? iso(ch.at) : null });
    },
  },
  {
    method: 'POST', path: at(`/items/${ITEM}/links`), makes: true,
    answer: async (_ch, [ref], read) => (await read(`/items/${ref}`)).issue_links,
    async show(data, path, ch, [ref], c) {
      if (path !== `/items/${ref}`) return;
      const b = ch.body as Json;
      const all: Json[] = (await c.kept(`/projects/${projectOf(b.ref)}/items`)) ?? [];
      const other = (await c.kept(`/items/${b.ref}`)) ?? all.find((i) => i.ref === b.ref) ?? { title: b.ref, type: 'task', status: 'backlog', priority: 'medium' };
      (data.issue_links ??= []).push({
        id: ch.tempId, link_type: b.label, label: b.label, outward: true, ref: b.ref, title: other.title, type: other.type, status: other.status,
        state: other.state ?? null, issue_type: other.issue_type ?? null, priority: other.priority,
      });
    },
  },
  {
    method: 'DELETE', path: at(`/items/${ITEM}/links/([^/]+)`),
    answer: async (_ch, [ref], read) => (await read(`/items/${ref}`)).issue_links,
    show: (data, path, _ch, [ref, id]) => void (path === `/items/${ref}` && (data.issue_links = data.issue_links?.filter((l: Json) => l.id !== id))),
  },
  {
    method: 'POST', path: at('/runs/([^/]+)/results'),
    answer: (_ch, [run], read) => read(`/runs/${run}`),
    show(data, path, ch, [run], c) {
      const b = ch.body as Json;
      if (path === `/runs/${run}`) setResult(data, b.caseRef, b.status, b.customStatusId ?? null, b.message ?? null, ch, c);
      if (path === `/runs/${run}/tests/${b.caseRef}`) {
        data.result = { status: b.status, message: b.message ?? null, duration_ms: b.durationMs ?? null, recorded_by: c.meName, recorded_at: iso(ch.at) };
        data.results.unshift({ status: b.status, row: null, message: b.message ?? null, durationMs: b.durationMs ?? null, by: c.meName, at: iso(ch.at) });
        for (const r of data.rows) Object.assign(r, { status: b.status, message: null, recorded_by: c.meName, recorded_at: iso(ch.at) });
      }
    },
  },
  {
    method: 'POST', path: at('/runs/([^/]+)/results/bulk'),
    answer: (_ch, [run], read) => read(`/runs/${run}`),
    show(data, path, ch, [run], c) {
      const b = ch.body as Json;
      if (path === `/runs/${run}`) for (const ref of b.caseRefs ?? []) setResult(data, ref, b.status, b.customStatusId ?? null, b.message ?? null, ch, c);
    },
  },
  {
    method: 'POST', path: at('/runs/([^/]+)/results/([^/]+)/rows/(\\d+)'),
    answer: (_ch, [run], read) => read(`/runs/${run}`),
    async show(data, path, ch, [run, caseRef, position], c) {
      const b = ch.body as Json;
      const isRun = path === `/runs/${run}`;
      if (!isRun && path !== `/runs/${run}/tests/${caseRef}`) return;
      // The run's own row needs the test's rows to add up.
      const test = isRun ? await c.kept(`/runs/${run}/tests/${caseRef}`) : data;
      const row = test?.rows.find((r: Json) => r.position === Number(position));
      if (!row) return;
      Object.assign(row, { status: b.status, message: b.message ?? null, recorded_by: c.meName, recorded_at: iso(ch.at) });
      const all = WORST.find((s) => test.rows.some((r: Json) => r.status === s)) ?? 'untested';
      if (isRun) {
        setResult(data, caseRef, all, null, b.message ?? null, ch, c);
        const line = data.results?.find((r: Json) => r.caseRef === caseRef);
        if (line?.rows) line.rows.done = test.rows.filter((r: Json) => r.status !== 'untested').length;
      } else {
        data.result = { ...data.result, status: all, message: b.message ?? null, recorded_by: c.meName, recorded_at: iso(ch.at) };
        data.results.unshift({ status: b.status, row: row.cells.map((x: string[]) => x.join(' = ')).join(', '), message: b.message ?? null, durationMs: null, by: c.meName, at: iso(ch.at) });
      }
    },
  },
  {
    method: 'POST', path: at('/projects/([^/]+)/cases'), makes: true,
    answer: (ch, [project]) => newCase(ch, project),
    show: (data, path, ch, [project]) => void (path === `/projects/${project}/cases` && data.unshift(newCase(ch, project))),
  },
  {
    method: 'PATCH', path: at('/cases/([^/]+)'), page: ([ref]) => `/cases/${ref}`,
    answer: (_ch, [ref], read) => read(`/cases/${ref}`),
    show(data, path, ch, [ref]) {
      const values = Object.fromEntries(Object.entries(ch.body ?? {}).filter(([k]) => k !== 'estimate').map(([k, v]) => [snake(k), v]));
      patchRows(data, ref, { ...values, updated_at: iso(ch.at) }, path === `/cases/${ref}`);
    },
  },
  {
    method: 'POST', path: at('/projects/([^/]+)/docs'), makes: true,
    answer: (ch, [project], _read, c) => newDoc(ch, project, c),
    show: (data, path, ch, [project], c) => void (path === `/projects/${project}/docs` && addToTree(data, newDoc(ch, project, c), (ch.body as Json).parent)),
  },
  {
    method: 'PATCH', path: at('/projects/([^/]+)/docs/(\\d+)'),
    answer: (_ch, [project, n], read) => read(`/projects/${project}/docs/${n}`),
    show(data, path, ch, [project, n], c) {
      const b = ch.body as Json;
      const values: Json = { updated_at: iso(ch.at), updated_by: c.meName };
      for (const k of ['title', 'emoji', 'status'] as const) if (b[k] !== undefined) values[k] = b[k];
      patchRows(data, `${project}-DOC-${n}`, values);
      if (path === `/projects/${project}/docs/${n}` && b.body !== undefined) Object.assign(data, { body: b.body, content: b.content ?? null });
    },
  },
  {
    method: 'POST', path: at('/projects/([^/]+)/docs/(\\d+)/comments'), makes: true,
    answer: (_ch, [project, n], read) => read(`/projects/${project}/docs/${n}/comments`),
    show(data, path, ch, [project, n], c) {
      if (path !== `/projects/${project}/docs/${n}/comments`) return;
      const b = ch.body as Json;
      data.push({ id: ch.tempId, body: b.body, quote: b.quote ?? '', actor: c.meName, author: c.meName, author_id: c.meId, resolved_at: null, resolved_by: null, created_at: iso(ch.at) });
    },
  },
  {
    method: 'POST', path: at('/notifications/([^/]+)/(read|unread)'),
    answer: async (_ch, _m, read) => read('/notifications/unread').catch(() => ({ unread: 0 })),
    show(data, path, _ch, [id, to]) {
      const n = path.startsWith('/notifications?') && data.notifications.find((x: Json) => x.id === id);
      if (n) n.read = to === 'read';
      if (path === '/notifications/unread') data.unread = Math.max(0, data.unread + (to === 'read' ? -1 : 1));
    },
  },
];

const newFile = (ch: Change, c: Context): Json => {
  const q = new URLSearchParams(ch.path.split('?')[1]);
  return { id: ch.tempId, file_name: q.get('name'), mime: q.get('type'), size: ch.file?.size ?? 0, author_id: c.meId, author: c.meName, created_at: iso(ch.at) };
};

/** Moves a ticket to its sprint, or its place, on a backlog page. */
function place(data: Json, ref: string, sprint: string | null | undefined, after?: string, before?: string) {
  const lists: Json[][] = [...Object.values(data.sprints as Record<string, Json[]>), data.backlog];
  const from = lists.find((l) => l.some((i) => i.ref === ref));
  if (!from) return;
  const to = sprint === undefined ? from : sprint === null ? data.backlog : data.sprints[sprint];
  const [item] = from.splice(from.findIndex((i) => i.ref === ref), 1);
  if (!to) return;
  const below = before ? to.findIndex((i: Json) => i.ref === before) : -1;
  const above = after ? to.findIndex((i: Json) => i.ref === after) : -1;
  to.splice(below >= 0 ? below : above >= 0 ? above + 1 : to.length, 0, item);
}

export function kindOf(method: string, path: string): { kind: Kind; m: string[] } | null {
  for (const kind of KINDS) {
    if (kind.method !== method) continue;
    const m = kind.path.exec(path);
    if (m) return { kind, m: m.slice(1) };
  }
  return null;
}

/** Pages nobody opened before that can still be put together from what is here. */
export async function madeUp(path: string, changes: Change[], c: Context): Promise<Json | undefined> {
  const [page, query = ''] = path.split('?');
  const q = new URLSearchParams(query);
  const item = /^\/items\/([^/]+)(\/.*)?$/.exec(page);
  const made = (ref: string) => changes.find((ch) => ch.tempNumber && ref.endsWith(`-${ch.tempNumber}`));
  if (item) {
    const [, ref, part] = item;
    const project = projectOf(ref);
    if (part === '/transitions') {
      return (await c.kept(`/projects/${project}/workflow`))?.map((s: Json) => ({ id: s.id, name: s.name, stage: s.stage, current: false, allowed: true, reason: null, side: s.side }));
    }
    const ch = made(ref);
    if (!ch) return undefined;
    if (!part) return newItem(ch, project, c);
    if (part === '/activity') {
      return { comments: [], history: [], worklogs: [], attachments: [], watchers: [], watching: false, time: { estimate: null, spent: 0, remaining: null }, pinned: [], pastSprints: [], ruleRuns: [], refs: [], links: {} };
    }
    if (part === '/tests') return { item: ref, tests: [], summary: { total: 0, passed: 0, failed: 0, blocked: 0, retest: 0, untested: 0 } };
    if (part === '/test-drafts' || part === '/docs') return [];
    return undefined;
  }
  if (page === '/search') return search(q.get('q') ?? '', c);
  const kase = /^\/cases\/([^/]+)(\/history|\/results)?$/.exec(page);
  if (kase) {
    const ch = made(kase[1]);
    if (ch) return kase[2] === '/history' ? [] : kase[2] ? { tests: [], defects: [] } : { ...newCase(ch, projectOf(kase[1])), covers: [] };
    if (kase[2]) return undefined;
    // The list of cases has all but the titles of the tickets a case tests.
    const row = ((await c.kept(`/projects/${projectOf(kase[1])}/cases`)) ?? []).find((x: Json) => x.ref === kase[1]);
    return row && { ...row, items: row.items.map((ref: string) => ({ ref, title: ref, type: 'story' })), covers: [] };
  }
  const doc = /^\/projects\/([^/]+)\/docs\/(\d+)(\/.*)?$/.exec(page);
  if (doc) {
    const ch = made(`-${doc[2]}`);
    return ch ? (doc[3] ? [] : newDoc(ch, doc[1], c)) : undefined;
  }
  const items = /^\/projects\/([^/]+)\/items(\/pick)?$/.exec(page);
  if (items) {
    const all: Json[] | undefined = await c.kept(`/projects/${items[1]}/items`);
    if (!all || !items[2]) return all && (q.has('board') ? all.filter((i) => i.type !== 'epic') : all);
    const text = (q.get('text') ?? '').toLowerCase();
    return all.filter((i) => !text || i.title.toLowerCase().includes(text) || i.ref.toLowerCase().includes(text)).slice(0, Number(q.get('limit') ?? 20))
      .map((i) => ({ ref: i.ref, title: i.title, type: i.type, status: i.status }));
  }
  return undefined;
}

/** What the server would answer at `path` had it got every waiting change. */
export async function show(path: string, data: Json, changes: Change[], c: Context): Promise<Json> {
  for (const ch of changes) {
    const k = kindOf(ch.method, ch.path);
    try {
      await k?.kind.show?.(data, path, ch, k.m, c);
    } catch {
      // An answer in a shape this change doesn't know: it is shown without the change.
    }
  }
  return data;
}

/** What each field a change sets is now, to compare with later. */
export async function baseOf(ch: Change, now: Json, c: Context): Promise<Record<string, unknown>> {
  const project = projectOf(now.ref);
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(ch.body ?? {})) {
    if (field === 'fields') for (const id of Object.keys(value as object)) out[`fields.${id}`] = now.fields?.[id] ?? null;
    else for (const k of Object.keys(await changed({ [field]: value }, project, c))) out[k] = now[k] ?? null;
  }
  return out;
}

/** The fields someone else changed since `base`, to something other than what this change wants. */
export async function clashes(ch: Change, now: Json, c: Context): Promise<NonNullable<Change['clash']>> {
  const out: NonNullable<Change['clash']> = [];
  const project = projectOf(now.ref);
  const compare = (field: string, base: string, mine: unknown, theirs: unknown, name = mine, theirName = theirs) => {
    if (!ch.base || !(base in ch.base) || same(theirs, ch.base[base]) || same(theirs, mine)) return;
    out.push({ field, mine: name, theirs: theirName });
  };
  for (const [field, value] of Object.entries(ch.body ?? {})) {
    if (field === 'fields') {
      for (const [id, v] of Object.entries(value as object)) compare(`fields.${id}`, `fields.${id}`, v, now.fields?.[id] ?? null);
      continue;
    }
    const mine = await changed({ [field]: value }, project, c);
    // One field may set several columns (a status sets its stage too); the first says it.
    const k = Object.keys(mine)[0];
    if (!k) continue;
    if (k === 'state_id') compare(field, k, mine.state_id, now.state_id, mine.state, now.state);
    else if (k === 'assignee_id') compare(field, k, value, now.assignee_id, mine.assignee, await nameOf(now.assignee_id, c));
    else if (field === 'reporterId' || field === 'qaAssigneeId') compare(field, k, mine[k], now[k], await nameOf(mine[k], c), await nameOf(now[k], c));
    else if (field === 'sprintId' || field === 'releaseId') {
      const kept = await c.kept(`/projects/${project}`);
      const name = (id: unknown) => kept?.[field === 'sprintId' ? 'sprints' : 'releases']?.find((x: Json) => x.id === id)?.name ?? null;
      compare(field, k, mine[k], now[k], name(mine[k]), name(now[k]));
    } else compare(field, k, mine[k], now[k]);
  }
  return out;
}

/** Runs a search over the tickets on this device. It knows the plain ones: `field = value`, `!=` and `text ~`, joined by AND. */
async function search(query: string, c: Context): Promise<Json | undefined> {
  const [where, order] = query.split(/\s*\bORDER BY\b\s*/i);
  const tests: ((i: Json) => boolean)[] = [];
  for (const part of where.split(/\s+AND\s+/i).map((p) => p.trim()).filter(Boolean)) {
    const [, field, op, raw] = /^(\w+)\s*(!=|=|~)\s*("[^"]*"|[^\s"()]+)$/.exec(part) ?? [];
    if (!field) return undefined;
    const value = raw.replace(/^"|"$/g, '').toLowerCase();
    const of: Record<string, (i: Json) => unknown> = {
      project: (i) => i.ref.split('-')[0], key: (i) => i.ref, type: (i) => i.type, status: (i) => i.status, state: (i) => i.state, priority: (i) => i.priority,
      severity: (i) => i.severity, title: (i) => i.title, text: (i) => `${i.ref} ${i.title}`, parent: (i) => i.parent_ref,
    };
    const read = of[field.toLowerCase()];
    if (!read || (op === '~') !== (field === 'text' || field === 'title')) return undefined;
    tests.push((i) => {
      const v = String(read(i) ?? '').toLowerCase();
      return op === '~' ? v.includes(value) : (v === value) === (op === '=');
    });
  }
  const items: Json[] = [];
  let any = false;
  for (const p of (await c.kept('/projects')) ?? []) {
    const list = await c.kept(`/projects/${p.key}/items`);
    any ||= !!list;
    items.push(...(list ?? []).filter((i: Json) => tests.every((t) => t(i))));
  }
  if (!any) return undefined;
  if (!order) items.sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));
  return { total: items.length, items: items.slice(0, 100).map((i) => ({ sprint: null, release: null, coverage: null, assignee: null, ...i })) };
}
