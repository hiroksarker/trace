/**
 * What a run's results add up to: how fast it goes, when it will be done, and which tests to do first.
 * Fixed rules over plain data, so the same results always give the same answer and nobody has to type estimates.
 */

export type Status = 'untested' | 'passed' | 'failed' | 'blocked' | 'retest' | 'skipped';
export const STATUSES: Status[] = ['passed', 'failed', 'blocked', 'retest', 'skipped', 'untested'];
export type Counts = Record<Status, number> & { total: number };

/** One test of one run, as it stands now. */
export interface TestNow {
  id: string;
  status: Status;
  recordedAt: Date | null;
  /** Given again in a rerun that has no result yet. */
  pending?: boolean;
  /** How long it takes, from past results or the case's estimate. */
  takesMs?: number | null;
}
/** One result, as it was recorded. `row` is one row of test data, which doesn't finish a test by itself. */
export interface ResultEvent { id: string; status: Status; at: Date; row?: boolean }

const DAY = 86_400_000;
/** Days without a result after which a run counts as stalled, rest days left out. */
export const STALLED_AFTER = 3;
/** How many of the latest days with results the pace is taken from. */
const PACE_DAYS = 5;
/** A chart has at most this many points. */
const MAX_POINTS = 90;

export const isLeft = (t: { status: Status; pending?: boolean }) => t.status === 'untested' || t.status === 'retest' || Boolean(t.pending);

export function count(tests: { status: Status }[]): Counts {
  const c = { total: tests.length, passed: 0, failed: 0, blocked: 0, retest: 0, skipped: 0, untested: 0 };
  for (const t of tests) c[t.status]++;
  return c;
}

const formats = new Map<string, Intl.DateTimeFormat>();
/** The date in a time zone, as "2027-01-15". */
export function localDay(at: Date, tz: string): string {
  let f = formats.get(tz);
  if (!f) formats.set(tz, (f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })));
  return f.format(at);
}
export function knownZone(tz: string | undefined): string {
  try {
    if (tz) localDay(new Date(0), tz);
    return tz || 'UTC';
  } catch {
    return 'UTC';
  }
}

export const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export function daysFrom(first: string, last: string): string[] {
  const out: string[] = [];
  for (let d = first; d <= last; d = plusDays(d, 1)) out.push(d);
  return out;
}

/**
 * The weekdays a team doesn't test on, 0 for Sunday, learned from the days it did. Weekends differ between
 * countries, so nothing is assumed: with fewer than ten days to go by, every day counts.
 */
export function restDays(activeDays: string[]): number[] {
  const days = new Set(activeDays);
  if (days.size < 10) return [];
  const worked = new Set([...days].map(weekday));
  return [0, 1, 2, 3, 4, 5, 6].filter((d) => !worked.has(d));
}

export interface Progress {
  /** Tests left at the end of each day; the first point is the start. */
  points: { day: string; left: number }[];
  startedOn: string;
  left: number;
  done: number;
  /** Tests finished on a day the team tests. */
  perDay: number | null;
  /** Days in a row without a result, rest days left out. */
  idleDays: number;
  forecast: {
    state: 'empty' | 'not_started' | 'closed' | 'done' | 'stalled' | 'late' | 'on_track' | 'unknown';
    /** The day it ends, or ended. */
    date: string | null;
    /** Days of testing still needed at this pace. */
    daysNeeded: number | null;
  };
  /** Time the tests left will take, and how many of them that is known for. */
  effort: { ms: number; known: number; of: number };
}

export function progress(
  tests: TestNow[], events: ResultEvent[],
  o: { createdAt: Date; closed: boolean; closedAt?: Date | null; now: Date; tz: string; due?: string | null; rest?: number[] },
): Progress {
  const rest = o.rest ?? [];
  const byTest = new Map<string, ResultEvent[]>();
  for (const e of events) byTest.set(e.id, [...(byTest.get(e.id) ?? []), e]);

  // Every moment a test went from left to done or back.
  const moves: { day: string; by: 1 | -1 }[] = [];
  const active = new Set<string>();
  for (const t of tests) {
    const mine = (byTest.get(t.id) ?? []).sort((a, b) => a.at.getTime() - b.at.getTime());
    for (const e of mine) active.add(localDay(e.at, o.tz));
    // Rows of test data finish a test together, and results from a pipeline or an import have no history: the test itself says when.
    const steps = mine.some((e) => e.row) || !mine.length ? [] : mine.map((e) => ({ left: isLeft(e), at: e.at }));
    if (t.recordedAt && (!steps.length || steps[steps.length - 1].left !== isLeft(t))) {
      if (!isLeft(t) || steps.length) steps.push({ left: isLeft(t), at: t.recordedAt });
      if (t.status !== 'untested') active.add(localDay(t.recordedAt, o.tz));
    }
    let left = true;
    for (const s of steps) {
      if (s.left === left) continue;
      moves.push({ day: localDay(s.at, o.tz), by: s.left ? 1 : -1 });
      left = s.left;
    }
  }

  const today = localDay(o.now, o.tz);
  const worked = [...active].filter((d) => d <= today).sort();
  const created = localDay(o.createdAt, o.tz);
  const startedOn = worked[0] && worked[0] < created ? worked[0] : created;
  const left = tests.filter(isLeft).length;
  const done = tests.length - left;
  const lastWorked = worked.at(-1) ?? null;

  const finishedOn = lastWorked ?? startedOn;
  const closedOn = o.closed ? localDay(o.closedAt ?? o.now, o.tz) : null;
  let end = closedOn ?? (left ? today : finishedOn);
  if (lastWorked && end < lastWorked) end = lastWorked;
  if (end < startedOn) end = startedOn;

  const change = new Map<string, number>();
  for (const m of moves) change.set(m.day, (change.get(m.day) ?? 0) + m.by);
  let now = tests.length;
  const points = [{ day: startedOn, left: now }];
  for (const day of daysFrom(startedOn, end)) points.push({ day, left: (now += change.get(day) ?? 0) });
  points[points.length - 1].left = left;

  // The pace is what the latest days with results got done. A day that has only begun would pull it down, so it counts only when it helps.
  const pace = (days: string[]) => {
    const last = days.slice(-PACE_DAYS);
    return last.length ? last.reduce((n, d) => n - (change.get(d) ?? 0), 0) / last.length : 0;
  };
  const whole = worked.filter((d) => d !== today);
  const best = Math.max(pace(worked), pace(whole));
  const perDay = best > 0 ? Math.round(best * 10) / 10 : null;

  const isRest = (day: string) => rest.includes(weekday(day));
  const idleDays = lastWorked && lastWorked < today ? daysFrom(plusDays(lastWorked, 1), today).filter((d) => !isRest(d)).length : 0;
  const daysNeeded = left && perDay ? Math.ceil(left / best) : null;

  const forecast = ((): Progress['forecast'] => {
    if (closedOn) return { state: 'closed', date: closedOn, daysNeeded: null };
    if (!tests.length) return { state: 'empty', date: null, daysNeeded: null };
    if (!left) return { state: 'done', date: finishedOn, daysNeeded: null };
    if (!worked.length) return { state: 'not_started', date: null, daysNeeded: null };
    // A date would be a guess when nobody is testing, so only the work left is said.
    if (idleDays >= STALLED_AFTER) return { state: 'stalled', date: null, daysNeeded };
    if (!daysNeeded) return { state: 'unknown', date: null, daysNeeded: null };
    // Past a year the day says nothing any more.
    if (daysNeeded > 365) return { state: 'unknown', date: null, daysNeeded };
    let date = lastWorked === today ? today : plusDays(today, -1);
    for (let n = daysNeeded; n > 0; ) if (!isRest((date = plusDays(date, 1)))) n--;
    return { state: o.due && date > o.due ? 'late' : 'on_track', date, daysNeeded };
  })();

  const open = tests.filter(isLeft);
  const known = open.filter((t) => t.takesMs);
  return {
    points: thin(points), startedOn, left, done, perDay, idleDays, forecast,
    effort: { ms: known.reduce((n, t) => n + t.takesMs!, 0), known: known.length, of: open.length },
  };
}

/** Keeps the first and last point and evenly spaced ones between. */
function thin<T>(points: T[]): T[] {
  if (points.length <= MAX_POINTS) return points;
  const step = (points.length - 1) / (MAX_POINTS - 1);
  return Array.from({ length: MAX_POINTS }, (_, i) => points[Math.round(i * step)]);
}

/** Results per day by status, for the days that are asked for. */
export function perDay(events: { status: Status; at: Date }[], tz: string, first: string, last: string) {
  const days = new Map(daysFrom(first, last).map((day) => [day, { day, passed: 0, failed: 0, blocked: 0, retest: 0, skipped: 0 }]));
  for (const e of events) {
    const d = days.get(localDay(e.at, tz));
    if (d && e.status !== 'untested') d[e.status]++;
  }
  return [...days.values()];
}

// ---- which test first ----

/** Why a test should come early. The web app writes the sentence. */
export type Reason =
  | { kind: 'fixed'; ref: string }
  | { kind: 'open_bug'; ref: string }
  | { kind: 'failed_last' }
  | { kind: 'failures'; failed: number; of: number }
  | { kind: 'flaky'; flips: number }
  | { kind: 'never' }
  | { kind: 'stale'; days: number }
  | { kind: 'priority'; priority: 'critical' | 'high' };

export interface History {
  caseRef: string;
  priority: string;
  /** Results in other runs, newest first. */
  past: { status: Status; at: Date }[];
  openBugs: string[];
  /** Bugs this case found that are done now, and when. */
  fixedBugs: { ref: string; at: Date }[];
}

export const POINTS = { fixed: 60, failedLast: 40, openBug: 25, perFailure: 10, critical: 20, high: 10, never: 15, flaky: 10, stale: 8 } as const;
const RECENT = 5;
const STALE_DAYS = 60;

export function rank(tests: History[], now: Date) {
  return tests
    .map((t) => {
      const reasons: Reason[] = [];
      let score = 0;
      const add = (points: number, r: Reason) => ((score += points), reasons.push(r));
      const past = t.past.slice(0, RECENT);
      const lastPass = t.past.find((p) => p.status === 'passed')?.at;
      const fixed = t.fixedBugs.filter((b) => !lastPass || b.at > lastPass).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
      if (fixed) add(POINTS.fixed, { kind: 'fixed', ref: fixed.ref });
      if (t.openBugs.length) add(POINTS.openBug, { kind: 'open_bug', ref: t.openBugs[0] });
      const failed = past.filter((p) => p.status === 'failed').length;
      if (past[0]?.status === 'failed') score += POINTS.failedLast;
      score += failed * POINTS.perFailure;
      if (failed > 1 || (failed === 1 && past[0].status !== 'failed')) reasons.push({ kind: 'failures', failed, of: past.length });
      else if (failed === 1) reasons.push({ kind: 'failed_last' });
      const sure = past.filter((p) => p.status === 'passed' || p.status === 'failed');
      const flips = sure.slice(1).filter((p, i) => p.status !== sure[i].status).length;
      if (flips >= 3) add(POINTS.flaky, { kind: 'flaky', flips });
      if (!t.past.length) add(POINTS.never, { kind: 'never' });
      else {
        const days = Math.floor((now.getTime() - t.past[0].at.getTime()) / DAY);
        if (days > STALE_DAYS) add(POINTS.stale, { kind: 'stale', days });
      }
      if (t.priority === 'critical' || t.priority === 'high') add(POINTS[t.priority], { kind: 'priority', priority: t.priority });
      return { caseRef: t.caseRef, score, level: score >= 50 ? 'high' : score >= 20 ? 'medium' : 'low', reasons } as const;
    })
    .sort((a, b) => b.score - a.score || a.caseRef.localeCompare(b.caseRef, 'en', { numeric: true }));
}

// ---- reruns ----

/**
 * A rerun repeats tests of an earlier run. Together they are one test, so its newest result counts and the one before is
 * replaced. Runs that aren't reruns, such as one for each browser, stay apart: a pass in one must not hide a failure in another.
 */
export function joinReruns<T extends { runId: string; caseId: string; status: Status; recordedAt: Date | null; pending?: boolean }>(
  tests: T[], runs: { id: string; rerunOf: string | null; createdAt: Date }[],
): { tests: T[]; replaced: number } {
  const parent = new Map(runs.map((r) => [r.id, r.rerunOf]));
  const order = new Map([...runs].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((r, i) => [r.id, i]));
  const rootOf = (id: string) => {
    const seen = new Set<string>();
    for (let p = parent.get(id); p && parent.has(p) && !seen.has(p); p = parent.get(id)) seen.add((id = p));
    return id;
  };
  const groups = new Map<string, T[]>();
  for (const t of tests) {
    const key = `${rootOf(t.runId)} ${t.caseId}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const out: T[] = [];
  for (const group of groups.values()) {
    const newest = group.sort((a, b) => order.get(b.runId)! - order.get(a.runId)!);
    const shown = newest.find((t) => t.status !== 'untested') ?? newest[0];
    out.push(shown !== newest[0] ? { ...shown, pending: true } : shown);
  }
  return { tests: out, replaced: tests.length - out.length };
}
