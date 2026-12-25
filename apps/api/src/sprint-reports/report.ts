/**
 * The sprint report's rules, with no database: which sprint came before, what kind of work each item
 * is, and a team's velocity, capacity table and highlights. The service loads the facts these take.
 */

// ---- settings ----

export const SECTIONS = ['highlights', 'velocity', 'capacity', 'last', 'plan', 'people', 'notes'] as const;
export type SectionId = (typeof SECTIONS)[number];
export const COLUMNS = ['status', 'assignee', 'points', 'priority', 'component', 'due'] as const;
export type ColumnId = (typeof COLUMNS)[number];

export interface ReportSettings {
  /** Every section, in the order shown. */
  sections: { id: SectionId; on: boolean }[];
  /** What the ticket lists show besides key and title. */
  columns: ColumnId[];
  /** How many finished sprints the velocity averages. */
  velocityWindow: number;
  /** Which items are production bugs, as TQL. */
  bugQuery: string;
  /** Most of the capacity that production bugs and unplanned work should take, in percent. */
  bugTarget: number;
  unplannedTarget: number;
}

export const DEFAULT_SETTINGS: ReportSettings = {
  sections: SECTIONS.map((id) => ({ id, on: true })),
  columns: ['status', 'assignee', 'points'],
  velocityWindow: 3,
  bugQuery: 'type = bug AND label = production',
  bugTarget: 10,
  unplannedTarget: 20,
};

/** Stored settings over the defaults. Sections added to Trace later join at the end, switched on. */
export function withDefaults(stored: Partial<ReportSettings> | null | undefined): ReportSettings {
  const s = { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
  const known = s.sections.filter((x, i, all) => SECTIONS.includes(x.id) && all.findIndex((y) => y.id === x.id) === i);
  return {
    ...s,
    sections: [...known, ...SECTIONS.filter((id) => !known.some((x) => x.id === id)).map((id) => ({ id, on: true }))],
    columns: COLUMNS.filter((c) => s.columns.includes(c)),
  };
}

// ---- which sprint came before ----

export interface SprintInfo {
  id: string;
  name: string;
  goal: string;
  goalOutcome: string | null;
  state: 'future' | 'active' | 'closed';
  startsOn: string | null;
  endsOn: string | null;
  completedAt: string | null;
  createdAt: string;
}

/** "DevOps Sprint 91" and "DevOps Sprint 90" are one series: the name without its numbers. */
export const seriesOf = (name: string) => name.toLowerCase().replace(/\d+/g, ' ').replace(/\s+/g, ' ').trim();

const when = (s: SprintInfo) => s.startsOn ?? s.completedAt?.slice(0, 10) ?? s.createdAt.slice(0, 10);
const byNumber = (a: SprintInfo, b: SprintInfo) => a.name.localeCompare(b.name, undefined, { numeric: true });
const inOrder = (a: SprintInfo, b: SprintInfo) => when(a).localeCompare(when(b)) || byNumber(a, b);

/**
 * The finished sprints before `sprint`, oldest first. Projects copied from Jira can run several
 * teams' sprints side by side, so those of the same series count when there are any.
 */
export function sprintsBefore(sprint: SprintInfo, all: SprintInfo[]): SprintInfo[] {
  const before = all.filter((s) => s.id !== sprint.id && s.state === 'closed' && (sprint.state !== 'closed' || inOrder(s, sprint) < 0)).sort(inOrder);
  const series = before.filter((s) => seriesOf(s.name) === seriesOf(sprint.name));
  return series.length ? series : before;
}

/**
 * The sprint a plan starts from: the one before it. While planning ahead that is the sprint still
 * running, because what it doesn't finish is carried over; otherwise the last finished one.
 */
export function sprintToPlanFrom(sprint: SprintInfo, all: SprintInfo[]): SprintInfo | null {
  const finished = sprintsBefore(sprint, all).at(-1) ?? null;
  if (sprint.state !== 'future') return finished;
  const running = all.filter((s) => s.state === 'active').sort(inOrder);
  const same = (s: SprintInfo | null) => !!s && seriesOf(s.name) === seriesOf(sprint.name);
  return running.filter(same).at(-1) ?? (same(finished) ? finished : (running.at(-1) ?? finished));
}

/** The sprint to open the report on: the running one, else the next one, else the last finished. */
export function sprintToShow(all: SprintInfo[]): SprintInfo | null {
  const of = (state: SprintInfo['state']) => all.filter((s) => s.state === state).sort(inOrder);
  return of('active').at(-1) ?? of('future')[0] ?? of('closed').at(-1) ?? null;
}

// ---- items ----

export interface ReportItem {
  ref: string;
  title: string;
  type: string;
  state: string | null;
  stage: string;
  points: number | null;
  priority: string;
  assignee: { id: string; name: string } | null;
  due: string | null;
  components: string[];
}

/** What became of an item in a sprint. */
export type Outcome = 'done' | 'open' | 'carried' | 'removed';
/** Why it is in the sprint; each point counts under one of these. */
export type Kind = 'carryover' | 'planned' | 'bug' | 'unplanned';

export interface Entry extends ReportItem {
  outcome: Outcome;
  kind: Kind;
  /** In the sprint when it started, so part of the plan. */
  committed: boolean;
  /** How many sprints before this one it was carried over from. */
  carriedTimes: number;
}

/** Carried work was planned once already, so it goes first; then production bugs, then what came in after the start. */
export function kindOf(i: { committed: boolean; carriedTimes: number; productionBug: boolean }): Kind {
  if (i.committed && i.carriedTimes) return 'carryover';
  if (i.productionBug) return 'bug';
  return i.committed ? 'planned' : 'unplanned';
}

const round = (n: number) => Math.round(n * 10) / 10;
const sum = (list: { points: number | null }[]) => round(list.reduce((n, i) => n + (i.points ?? 0), 0));

// ---- the report ----

export interface CapacityRow {
  id: Kind;
  planned: number;
  /** Points finished; null until the sprint starts. */
  actual: number | null;
  /** Everything taken on for this row, finished or not, against capacity: what the target is about. */
  taken: number;
  share: number | null;
  target: number | null;
  over: boolean;
}

export interface Highlight {
  tone: 'good' | 'warn' | 'info';
  text: string;
}

export interface TeamReport {
  /** Null for the work no team claims, or for a whole project that has no teams. */
  teamId: string | null;
  name: string;
  /** Points planned at the start and finished: what later sprints read as this team's velocity. */
  committed: number;
  completed: number;
  velocity: { sprints: { id: string; name: string; committed: number; completed: number }[]; average: number | null };
  capacity: {
    points: number | null;
    /** Where the capacity comes from. */
    source: 'sprint' | 'team' | 'velocity' | null;
    rows: CapacityRow[];
    remaining: { planned: number | null; actual: number | null };
  };
  /** `running`: it hasn't closed yet, so `carried` is what is still open in it. */
  last: { id: string; name: string; running: boolean; committed: number; completed: number; carried: number; items: Entry[] } | null;
  plan: { points: number; done: number; unsized: number; items: Entry[] };
  people: { id: string | null; name: string; items: number; points: number; done: number }[];
  highlights: Highlight[];
  notes: string;
}

export interface TeamInput {
  id: string | null;
  name: string;
  capacity: number | null;
  setAside: boolean;
  /** People listed even when they have nothing yet. */
  members: { id: string; name: string }[];
  /** This sprint's own capacity and notes. */
  plan: { capacity: number | null; notes: string } | null;
  entries: Entry[];
  last: { id: string; name: string; running: boolean; entries: Entry[] } | null;
  /** Finished sprints before this one, oldest first. */
  history: { id: string; name: string; committed: number; completed: number }[];
}

/** A finished sprint's two numbers for a team: what it set out to do and what it did. */
export function sprintTotals(entries: Entry[]) {
  return { committed: sum(entries.filter((e) => e.committed)), completed: sum(entries.filter((e) => e.outcome === 'done')) };
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const pts = (points: number) => `${points} ${points === 1 ? 'point' : 'points'}`;
const list = (refs: string[]) => (refs.length > 4 ? `${refs.slice(0, 4).join(', ')} and ${refs.length - 4} more` : refs.join(', '));

export function teamReport(t: TeamInput, settings: ReportSettings, state: SprintInfo['state']): TeamReport {
  const started = state !== 'future';
  const here = t.entries.filter((e) => e.outcome !== 'removed');
  const recent = t.history.slice(-settings.velocityWindow);
  const average = recent.length ? round(recent.reduce((s, h) => s + h.completed, 0) / recent.length) : null;

  // A velocity of 0 means nobody sized the work yet, which says nothing about capacity.
  const [points, source]: [number | null, TeamReport['capacity']['source']] =
    t.plan?.capacity != null ? [t.plan.capacity, 'sprint'] : t.capacity != null ? [t.capacity, 'team'] : average ? [average, 'velocity'] : [null, null];
  const targets: Partial<Record<Kind, number>> = { bug: settings.bugTarget, unplanned: settings.unplannedTarget };
  const rows = (['carryover', 'planned', 'bug', 'unplanned'] as const).map((id): CapacityRow => {
    const all = t.entries.filter((e) => e.kind === id);
    const target = targets[id] ?? null;
    const reserve = t.setAside && target !== null && points !== null ? Math.round((points * target) / 100) : 0;
    const taken = sum(all.filter((e) => e.outcome !== 'removed'));
    const share = points ? Math.round((taken / points) * 100) : null;
    return {
      id, planned: Math.max(reserve, sum(all.filter((e) => e.committed))), actual: started ? sum(all.filter((e) => e.outcome === 'done')) : null,
      taken, share, target, over: target !== null && points !== null && taken > (points * target) / 100,
    };
  });
  const planned = round(rows.reduce((s, r) => s + r.planned, 0));
  const totals = sprintTotals(t.entries);
  const left = points === null ? null : round(points - planned);

  const last = t.last && {
    id: t.last.id, name: t.last.name, running: t.last.running, ...sprintTotals(t.last.entries),
    carried: sum(t.last.entries.filter((e) => e.outcome === 'carried' || e.outcome === 'open')), items: t.last.entries,
  };

  // Its members first, then whoever else has its work, then what nobody has.
  const people = new Map<string | null, TeamReport['people'][number]>(t.members.map((m) => [m.id, { id: m.id, name: m.name, items: 0, points: 0, done: 0 }]));
  for (const e of here) {
    const id = e.assignee?.id ?? null;
    const p = people.get(id) ?? { id, name: e.assignee?.name ?? 'Unassigned', items: 0, points: 0, done: 0 };
    p.items++;
    p.points = round(p.points + (e.points ?? 0));
    if (e.outcome === 'done') p.done = round(p.done + (e.points ?? 0));
    people.set(id, p);
  }

  const unsized = here.filter((e) => e.points === null);
  return {
    teamId: t.id, name: t.name, ...totals,
    velocity: { sprints: t.history.slice(-6), average },
    capacity: { points, source, rows, remaining: { planned: left, actual: points === null || !started ? null : round(points - totals.completed) } },
    last,
    plan: { points: sum(here), done: totals.completed, unsized: unsized.length, items: t.entries },
    people: [...people.values()].sort((a, b) => Number(a.id === null) - Number(b.id === null) || b.points - a.points || a.name.localeCompare(b.name)),
    highlights: highlights({ state, here, last, rows, left, points, unsized, totals }),
    notes: t.plan?.notes ?? '',
  };
}

/** What someone reading the tables should notice, worst first. Each line says which rule it comes from by its numbers. */
function highlights(f: {
  state: SprintInfo['state'];
  here: Entry[];
  last: TeamReport['last'];
  rows: CapacityRow[];
  left: number | null;
  points: number | null;
  unsized: Entry[];
  totals: { committed: number; completed: number };
}): Highlight[] {
  const out: Highlight[] = [];
  const warn = (text: string) => out.push({ tone: 'warn', text });
  const open = f.here.filter((e) => e.outcome !== 'done');
  if (f.state !== 'closed') {
    if (f.left !== null && f.left < 0) warn(`The plan is ${pts(-f.left)} over the capacity of ${f.points}. Move something out or agree what can slip.`);
    const stuck = open.filter((e) => e.carriedTimes >= 2);
    if (stuck.length) warn(`${n(stuck.length, 'ticket')} already carried over two or more times: ${list(stuck.map((e) => e.ref))}. Split ${stuck.length === 1 ? 'it' : 'them'} or find what is blocking.`);
    if (f.unsized.length) warn(`${n(f.unsized.length, 'ticket has', 'tickets have')} no story points, so the totals are low: ${list(f.unsized.map((e) => e.ref))}.`);
    const nobody = open.filter((e) => !e.assignee);
    if (nobody.length) warn(`${n(nobody.length, 'ticket has', 'tickets have')} no assignee: ${list(nobody.map((e) => e.ref))}.`);
  }
  for (const r of f.rows) {
    if (r.over) warn(`${r.id === 'bug' ? 'Production bugs take' : 'Unplanned work takes'} ${r.share}% of capacity (${pts(r.taken)}); the target is under ${r.target}%.`);
  }
  if (f.state === 'closed' && f.totals.committed > 0) {
    const share = Math.round((f.totals.completed / f.totals.committed) * 100);
    out.push({ tone: share >= 80 ? 'good' : 'warn', text: `Finished ${f.totals.completed} of ${pts(f.totals.committed)} planned (${share}%).` });
  }
  if (f.last?.running) {
    if (f.last.carried) {
      const after = f.left === null ? null : round(f.left - f.last.carried);
      const then = after === null ? '' : after < 0 ? ` With all of it, this plan is ${pts(-after)} over capacity.` : ` With all of it, there is room for ${pts(after)} more.`;
      out.push({ tone: 'info', text: `${f.last.name} still has ${pts(f.last.carried)} open. What isn't finished carries over.${then}` });
    }
  } else if (f.state !== 'closed' && f.last && f.last.committed > 0) {
    const share = Math.round((f.last.completed / f.last.committed) * 100);
    out.push({
      tone: share >= 80 ? 'good' : 'info',
      text: `${f.last.name} finished ${f.last.completed} of ${pts(f.last.committed)} planned (${share}%)${f.last.carried ? ` and left ${pts(f.last.carried)} unfinished` : ''}.`,
    });
  }
  // With work still to carry over, the line above already says how much room that leaves.
  if (f.state !== 'closed' && f.left !== null && f.left > 0 && f.here.length && !(f.last?.running && f.last.carried)) out.push({ tone: 'info', text: `There is room for ${pts(f.left)} more.` });
  return out;
}

/** What the page shows, and what is kept when the sprint closes. */
export interface SprintReportData {
  sprint: SprintInfo;
  /** One per team in the team order, then "No team" when some work has none; or the project alone. */
  teams: TeamReport[];
  /** Everything, each ticket once even when two teams count it. */
  total: { committed: number; completed: number; points: number; items: number };
  /** Tickets that count for more than one team. */
  shared: string[];
}
