/** Earned value: is the project getting what it pays for, and what will it cost in the end? No database. */

export interface ValueInput {
  /** The budget at completion: planned costs plus approved changes. */
  budget: number;
  /** What was spent so far. */
  actual: number;
  /** How much of the work is done, 0 to 1. */
  complete: number;
  /** Days such as 2027-03-31. */
  startsOn: string | null;
  endsOn: string | null;
  today: string;
}

export interface EarnedValue {
  budget: number;
  actual: number;
  /** The budget of the work that is done. */
  earned: number;
  /** The budget of the work that should be done by today, spread evenly between the dates; null without dates. */
  planned: number | null;
  /** Earned for each unit spent: under 1 costs more than planned. */
  costIndex: number | null;
  /** Earned for each unit planned: under 1 is behind. */
  scheduleIndex: number | null;
  /** What the whole project will cost if it goes on like this. */
  forecast: number | null;
  /** The budget minus the forecast; negative is over. */
  variance: number | null;
  verdict: 'no_budget' | 'not_started' | 'on_track' | 'watch' | 'over';
  reasons: string[];
}

const cents = (v: number) => Math.round(v * 100) / 100;
const DAY = 86_400_000;

/** The share of the time between two days that has passed, 0 to 1. */
export function elapsed(startsOn: string | null, endsOn: string | null, today: string): number | null {
  if (!startsOn || !endsOn) return null;
  const [a, b, t] = [startsOn, endsOn, today].map((d) => Date.parse(`${d}T00:00:00Z`));
  if (!(b > a)) return null;
  // Both the first and the last day count as working days.
  return Math.min(1, Math.max(0, (t - a + DAY) / (b - a + DAY)));
}

export function earnedValue(i: ValueInput): EarnedValue {
  const time = elapsed(i.startsOn, i.endsOn, i.today);
  const earned = cents(i.budget * i.complete);
  const planned = time === null ? null : cents(i.budget * time);
  const costIndex = i.budget > 0 && i.actual > 0 && earned > 0 ? cents(earned / i.actual) : null;
  const scheduleIndex = i.budget > 0 && planned ? cents(earned / planned) : null;
  // From the unrounded index, so the forecast doesn't jump with its second decimal.
  const forecast = costIndex === null ? null : cents(i.budget / (earned / i.actual));
  const reasons: string[] = [];
  if (costIndex !== null && costIndex < 1) reasons.push(`Each 1.00 spent has earned ${costIndex.toFixed(2)} of planned work`);
  if (scheduleIndex !== null && scheduleIndex < 1) reasons.push(`${Math.round(i.complete * 100)}% of the work is done and ${Math.round((time ?? 0) * 100)}% of the time has passed`);
  if (i.budget > 0 && i.actual > i.budget) reasons.push('More was spent than the whole budget');
  const verdict = !(i.budget > 0) ? 'no_budget'
    : i.actual > i.budget || (costIndex !== null && costIndex < 0.9) ? 'over'
      : i.actual > 0 && earned === 0 ? 'watch'
        : (costIndex !== null && costIndex < 1) || (scheduleIndex !== null && scheduleIndex < 0.9) ? 'watch'
          : i.actual === 0 && earned === 0 ? 'not_started' : 'on_track';
  if (verdict === 'watch' && !reasons.length) reasons.push('Money was spent and no work is done yet');
  return {
    budget: cents(i.budget), actual: cents(i.actual), earned, planned, costIndex, scheduleIndex, forecast,
    variance: forecast === null ? null : cents(i.budget - forecast), verdict, reasons,
  };
}

export interface Snapshot {
  /** The numbers of the work items in scope that day. */
  items: number[];
  points: number;
  releases: { id: string; name: string; date: string | null }[];
  endsOn: string | null;
  budget: number;
}

export interface Drift {
  added: number[];
  removed: number[];
  points: number;
  /** Releases whose date moved, came or went. */
  dates: { name: string; from: string | null; to: string | null }[];
  endsOn: { from: string | null; to: string | null } | null;
  budget: { from: number; to: number } | null;
}

/** What changed between a baseline and now. */
export function drift(before: Snapshot, now: Snapshot): Drift {
  const was = new Set(before.items);
  const is = new Set(now.items);
  const dates = [
    ...before.releases.map((r) => ({ name: r.name, from: r.date, to: now.releases.find((x) => x.id === r.id)?.date ?? null })),
    ...now.releases.filter((r) => !before.releases.some((x) => x.id === r.id)).map((r) => ({ name: r.name, from: null, to: r.date })),
  ].filter((d) => d.from !== d.to);
  return {
    added: now.items.filter((i) => !was.has(i)), removed: before.items.filter((i) => !is.has(i)),
    points: Math.round((now.points - before.points) * 10) / 10, dates,
    endsOn: before.endsOn === now.endsOn ? null : { from: before.endsOn, to: now.endsOn },
    budget: before.budget === now.budget ? null : { from: before.budget, to: now.budget },
  };
}
