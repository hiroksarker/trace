/**
 * How an epic sits on the roadmap. Dates are "YYYY-MM-DD" strings, compared as text.
 *
 * An epic with its own start and due dates uses them. Without them it borrows from its
 * work: the release it (or its stories) ship in sets the end, the sprints its stories sit
 * in set the start and, without a release, the end. With nothing to go on it starts the
 * day it was created and has no end, so it shows as unscheduled.
 */
export interface EpicDates {
  start_date: string | null;
  due_date: string | null;
  created: string;
  release_date: string | null;
  child_release_date: string | null;
  sprint_start: string | null;
  sprint_end: string | null;
}

export type StartFrom = 'set' | 'sprints' | 'created';
export type EndFrom = 'set' | 'release' | 'sprints' | null;

export interface Span {
  start: string;
  end: string | null;
  startFrom: StartFrom;
  endFrom: EndFrom;
}

export function epicSpan(e: EpicDates): Span {
  let end: string | null = null;
  let endFrom: EndFrom = null;
  if (e.due_date) [end, endFrom] = [e.due_date, 'set'];
  else if (e.release_date ?? e.child_release_date) [end, endFrom] = [(e.release_date ?? e.child_release_date)!, 'release'];
  else if (e.sprint_end) [end, endFrom] = [e.sprint_end, 'sprints'];

  let start: string;
  let startFrom: StartFrom;
  if (e.start_date) [start, startFrom] = [e.start_date, 'set'];
  else if (e.sprint_start) [start, startFrom] = [e.sprint_start, 'sprints'];
  else [start, startFrom] = [e.created, 'created'];
  // A borrowed start never lands after the end; a start someone set is kept as it is.
  if (end && start > end && startFrom !== 'set') start = end;
  return { start, end, startFrom, endFrom };
}

export type Health = 'done' | 'late' | 'at_risk' | 'on_track' | 'unscheduled';

/** Late: past its end and not done. At risk: ends within two weeks with less than 70% done, or with open bugs. */
export function health(status: string, end: string | null, done: number, total: number, openBugs: number, today: string): Health {
  if (status === 'done' || (total > 0 && done === total && !openBugs)) return 'done';
  if (!end) return 'unscheduled';
  if (end < today) return 'late';
  if (daysBetween(today, end) <= 14 && ((total > 0 && done / total < 0.7) || openBugs > 0)) return 'at_risk';
  return 'on_track';
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Whole months that hold every date and today, with a month either side of today at least. */
export function timelineRange(dates: (string | null)[], today: string): { from: string; to: string } {
  const all = [...dates.filter((d): d is string => !!d), addMonths(today, -1), addMonths(today, 2)].sort();
  const first = all[0];
  const last = all[all.length - 1];
  const from = `${first.slice(0, 7)}-01`;
  const next = addMonths(`${last.slice(0, 7)}-01`, 1);
  const to = new Date(Date.parse(`${next}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

export function addMonths(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  const want = d.getUTCMonth() + n;
  d.setUTCDate(1);
  d.setUTCMonth(want);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(Number(day.slice(8, 10)), last));
  return d.toISOString().slice(0, 10);
}

/** A pg `date` read as a JS Date (local midnight) or text, as "YYYY-MM-DD". */
export function ymd(d: unknown): string | null {
  if (d == null) return null;
  if (d instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return String(d).slice(0, 10);
}

/** Which finished epics the roadmap keeps, as Jira's "Completed work items" view setting does. */
export const COMPLETED = ['hide', '1m', '3m', '6m', 'all'] as const;
export type Completed = (typeof COMPLETED)[number];

/**
 * Whether a finished epic stays on the roadmap. Open epics always stay. A done epic is hidden
 * with "hide", kept with "all", and otherwise kept when it was finished within that many months.
 */
export function keepEpic(status: string, doneOn: string | null, completed: Completed, today: string): boolean {
  if (status !== 'done' || completed === 'all') return true;
  if (completed === 'hide' || !doneOn) return false;
  return doneOn >= addMonths(today, -Number(completed.slice(0, -1)));
}

/** A child item's bar: its own dates, else its sprint's, else none (not on the timeline yet). */
export function childSpan(c: { start_date: string | null; due_date: string | null; sprint_start: string | null; sprint_end: string | null }): { start: string | null; end: string | null; from: 'set' | 'sprint' | null } {
  if (c.start_date || c.due_date) {
    const start = c.start_date ?? c.sprint_start ?? c.due_date;
    const end = c.due_date ?? c.sprint_end ?? c.start_date;
    return { start, end: end && start && end < start ? start : end, from: 'set' };
  }
  if (c.sprint_start && c.sprint_end) return { start: c.sprint_start, end: c.sprint_end, from: 'sprint' };
  return { start: null, end: null, from: null };
}
