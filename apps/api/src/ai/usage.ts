/** The arithmetic behind "Trace's own AI" on the AI quality page. */

type Step = { action?: string; expected?: string };

/** Whether two lists of steps say the same, whatever the spaces around the words. */
export function sameSteps(a: Step[], b: Step[]): boolean {
  const flat = (steps: Step[]) => JSON.stringify(steps.map((s) => [(s.action ?? '').trim(), (s.expected ?? '').trim()]));
  return flat(a) === flat(b);
}

/** What people decided about AI texts and drafts. */
export interface Decisions {
  unchanged: number;
  edited: number;
  rejected: number;
}

export const decided = (d: Decisions) => d.unchanged + d.edited + d.rejected;

/** Under this many decisions a rate says little. */
export const MIN_DECISIONS = 30;

export interface Rate {
  value: number;
  /** The range the true rate is in, 95 times out of 100 (Wilson's interval). */
  low: number;
  high: number;
}

export function rate(kept: number, of: number): Rate | null {
  if (!of) return null;
  const z = 1.96;
  const p = kept / of;
  const mid = (p + (z * z) / (2 * of)) / (1 + (z * z) / of);
  const half = (z / (1 + (z * z) / of)) * Math.sqrt((p * (1 - p)) / of + (z * z) / (4 * of * of));
  return { value: p, low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

export type Comparison = 'better' | 'worse' | 'no_clear_difference' | 'too_few';

/**
 * Whether people kept more of the newer version's work than the older one's. Says so only when chance
 * is an unlikely reason: the 95% interval of the difference (Newcombe's) must leave out zero.
 */
export function compare(newer: Decisions, older: Decisions): Comparison {
  const [n, o] = [decided(newer), decided(older)];
  if (n < MIN_DECISIONS || o < MIN_DECISIONS) return 'too_few';
  const a = rate(n - newer.rejected, n)!;
  const b = rate(o - older.rejected, o)!;
  const diff = a.value - b.value;
  if (diff - Math.hypot(a.value - a.low, b.high - b.value) > 0) return 'better';
  if (diff + Math.hypot(a.high - a.value, b.value - b.low) < 0) return 'worse';
  return 'no_clear_difference';
}
