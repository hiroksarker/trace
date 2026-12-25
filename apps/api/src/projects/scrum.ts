/**
 * Scrum rules with no database, from the Scrum Guide (2020) and the Scrum Alliance CSPO and CSD
 * learning objectives: when a backlog item is refined enough to plan, what a Sprint Review records,
 * and how a Sprint Retrospective turns its improvements into work.
 */

/** Why a backlog item isn't ready to plan into a sprint yet. */
export type RefinementGap = 'points' | 'description' | 'criteria';

export const REFINEMENT_LABELS: Record<RefinementGap, string> = {
  points: 'no story points',
  description: 'no description',
  criteria: 'no acceptance criteria',
};

/**
 * What a backlog item still needs before the team can plan it: a size, a description, and, for a
 * story, acceptance criteria to say when it is done. An empty list means it is ready.
 */
export function refinementGaps(item: {
  type: string;
  story_points: number | null | undefined;
  description: string | null | undefined;
  criteria_count?: number | null;
}): RefinementGap[] {
  const gaps: RefinementGap[] = [];
  if (item.story_points === null || item.story_points === undefined) gaps.push('points');
  if (!item.description?.trim()) gaps.push('description');
  if (item.type === 'story' && !item.criteria_count) gaps.push('criteria');
  return gaps;
}

/** The same rule as SQL on `w`: true when the item still needs refinement. Keep the two in step. */
export const NEEDS_REFINEMENT = (w: string) =>
  `(${w}.story_points IS NULL OR btrim(${w}.description) = ''
    OR (${w}.type = 'story' AND NOT EXISTS (SELECT 1 FROM acceptance_criteria ac WHERE ac.work_item_id = ${w}.id)))`;

/** Whether the Sprint Goal was met, as the Sprint Review decides. */
export const GOAL_OUTCOMES = ['met', 'partly', 'not_met'] as const;
export type GoalOutcome = (typeof GOAL_OUTCOMES)[number];

/**
 * The outcome the sprint's work suggests, for the review to confirm or change: met when every
 * committed point (or item) was done, partly when at least half was, otherwise not met.
 */
export function suggestedOutcome(report: { committedPoints: number; completedPoints: number; completed: unknown[]; carried: unknown[] }): GoalOutcome {
  const share = report.committedPoints > 0
    ? report.completedPoints / report.committedPoints
    : report.completed.length + report.carried.length > 0 ? report.completed.length / (report.completed.length + report.carried.length) : 0;
  if (!report.carried.length && share >= 1) return 'met';
  return share >= 0.5 ? 'partly' : 'not_met';
}

/** The label that marks the work a retrospective created, so the team can find and count it. */
export const RETRO_LABEL = 'retro-action';

/**
 * Improvement items from a retrospective's text: one per line, with list markers ("-", "*", "1.",
 * "[ ]") taken off, blank and repeated lines dropped, at most ten, each at most 300 characters.
 */
export function retroActions(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ xX]?\])\s*/, '').replace(/\s+/g, ' ').trim();
    if (!line || seen.has(line.toLowerCase())) continue;
    seen.add(line.toLowerCase());
    out.push(line.slice(0, 300));
    if (out.length === 10) break;
  }
  return out;
}

/** A Product Goal as the API returns it. */
export interface ProductGoalRow {
  id: string;
  statement: string;
  measure: string;
  state: 'active' | 'achieved' | 'abandoned';
  note: string;
  created_by: string;
  created_at: string;
  closed_at: string | null;
}
