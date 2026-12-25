import type { Queryable } from '../db/db.service.js';
import { fence } from './guard.js';

/**
 * What a project's people did with earlier AI drafts, shown to the model as examples. Only drafts a person
 * accepted are used, only from the same project, and only a few: more would teach the model to copy itself.
 */

export const REJECT_REASONS = ['wrong', 'vague', 'duplicate', 'not_needed', 'other'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

const REASON_TEXT: Record<RejectReason, string> = {
  wrong: 'it tests something the requirement does not say',
  vague: 'the steps or expected results are too vague to follow',
  duplicate: 'the team already has this test',
  not_needed: 'it is not worth testing',
  other: 'another reason',
};

export interface TeamFeedback {
  accepted: { title: string; preconditions: string; steps: { action?: string; expected?: string }[] }[];
  rejected: { title: string; reason: RejectReason; note: string }[];
}

const MAX_ACCEPTED = 3;
const MAX_REJECTED = 5;
const DAYS = 90;
const MAX_STEPS = 8;
const MAX_TEXT = 300;

const short = (s: string | null | undefined) => {
  const t = (s ?? '').trim().replace(/\s+/g, ' ');
  return fence(t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}…` : t);
};

/** The project's latest decisions; accepted cases are read as they are now, with people's own edits. */
export async function loadFeedback(db: Queryable, projectId: string): Promise<TeamFeedback> {
  const { rows: accepted } = await db.query(
    `SELECT t.title, t.preconditions, t.steps FROM ai_drafts d JOIN test_cases t ON t.id = d.result_id
     WHERE d.project_id = $1 AND d.status = 'accepted' AND d.decided_at > now() - make_interval(days => $2)
       AND t.deleted_at IS NULL AND jsonb_array_length(t.steps) > 0
     ORDER BY d.decided_at DESC LIMIT ${MAX_ACCEPTED}`,
    [projectId, DAYS],
  );
  const { rows: rejected } = await db.query(
    `SELECT payload->>'title' AS title, reject_reason AS reason, COALESCE(reject_note, '') AS note FROM ai_drafts
     WHERE project_id = $1 AND status = 'rejected' AND reject_reason IS NOT NULL AND decided_at > now() - make_interval(days => $2)
     ORDER BY decided_at DESC LIMIT ${MAX_REJECTED}`,
    [projectId, DAYS],
  );
  return { accepted, rejected };
}

/** The lines a prompt adds; none when nobody has decided anything yet. */
export function feedbackPrompt(feedback: TeamFeedback | undefined): string[] {
  if (!feedback || (!feedback.accepted.length && !feedback.rejected.length)) return [];
  return [
    '<team_feedback>',
    ...feedback.accepted.map((c) =>
      [
        '<accepted_example>',
        `Title: ${short(c.title)}`,
        ...(c.preconditions?.trim() ? [`Preconditions: ${short(c.preconditions)}`] : []),
        ...c.steps.slice(0, MAX_STEPS).map((s, i) => `${i + 1}. ${short(s.action)}${s.expected?.trim() ? ` Expected: ${short(s.expected)}` : ''}`),
        '</accepted_example>',
      ].join('\n'),
    ),
    ...feedback.rejected.map((r) => `<rejected>${short(r.title)}. Why: ${REASON_TEXT[r.reason]}${r.note.trim() ? ` (${short(r.note)})` : ''}</rejected>`),
    '</team_feedback>',
  ];
}
