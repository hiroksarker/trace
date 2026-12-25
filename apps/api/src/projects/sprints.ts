/** Sprint planning rules with no database: backlog rank, a sprint's report and the team's velocity. */

/**
 * An item's place in the backlog and on the board, as SQL on `w`: its rank, or newest first by number.
 * The index work_items_place_idx is on this same expression.
 */
export const PLACE = 'COALESCE(w.rank, -w.number * 1024.0::float8)';

/** A rank between two neighbours: halfway, or 1024 past the one there is, or 0 for an empty list. */
export function rankBetween(above: number | null | undefined, below: number | null | undefined): number {
  const a = above ?? null;
  const b = below ?? null;
  if (a !== null && b !== null) return (a + b) / 2;
  if (a !== null) return a + 1024;
  if (b !== null) return b - 1024;
  return 0;
}

export interface ScopeItem {
  ref: string;
  title?: string;
  points: number | null;
}

export interface SprintItemNow extends ScopeItem {
  done: boolean;
}

export interface SprintReport {
  /** Points the sprint held when it started. */
  committedPoints: number;
  /** Points done by the end, wherever they came from. */
  completedPoints: number;
  /** Items still open, which move on. */
  carriedPoints: number;
  completed: ScopeItem[];
  carried: ScopeItem[];
  /** Items that joined after the start. */
  added: ScopeItem[];
  /** Items that were in it at the start and left before the end. */
  removed: ScopeItem[];
  /** Items with no story points, which the totals can't count. */
  unsized: number;
}

const sum = (list: ScopeItem[]) => Math.round(list.reduce((n, i) => n + (i.points ?? 0), 0) * 10) / 10;
const strip = ({ ref, title, points }: ScopeItem): ScopeItem => ({ ref, ...(title ? { title } : {}), points });

/** What a sprint did: its items now against what it held at the start. Subtasks are left to the caller. */
export function sprintReport(startScope: ScopeItem[] | null, now: SprintItemNow[]): SprintReport {
  const start = new Map((startScope ?? []).map((i) => [i.ref, i]));
  const here = new Set(now.map((i) => i.ref));
  const completed = now.filter((i) => i.done).map(strip);
  const carried = now.filter((i) => !i.done).map(strip);
  // Without a start scope (a sprint started before Trace kept one), nothing counts as added.
  const added = startScope ? now.filter((i) => !start.has(i.ref)).map(strip) : [];
  const removed = [...start.values()].filter((i) => !here.has(i.ref)).map(strip);
  return {
    committedPoints: startScope ? sum([...start.values()]) : sum(now),
    completedPoints: sum(completed),
    carriedPoints: sum(carried),
    completed, carried, added, removed,
    unsized: now.filter((i) => i.points === null).length,
  };
}

/** The team's velocity: points completed in each of the last closed sprints, and their average over three. */
export function velocity(closed: { name: string; completed_at: string; report: SprintReport | null }[]) {
  const sprints = closed
    .filter((s) => s.report)
    .sort((a, b) => a.completed_at.localeCompare(b.completed_at))
    .slice(-6)
    .map((s) => ({ name: s.name, committed: s.report!.committedPoints, completed: s.report!.completedPoints }));
  const last = sprints.slice(-3);
  const average = last.length ? Math.round((last.reduce((n, s) => n + s.completed, 0) / last.length) * 10) / 10 : null;
  return { sprints, average };
}

/** The next sprint's name: "PE Sprint 12" after "PE Sprint 11", or the project key and a count. */
export function nextSprintName(key: string, names: string[]): string {
  let top = 0;
  for (const n of names) {
    const m = /(\d+)\s*$/.exec(n);
    if (m) top = Math.max(top, Number(m[1]));
  }
  const base = names.map((n) => /^(.*?)\s*\d+\s*$/.exec(n)?.[1]).find((b) => b) ?? `${key} Sprint`;
  let name = `${base} ${top + 1}`;
  for (let i = top + 2; names.includes(name); i++) name = `${base} ${i}`;
  return name;
}
