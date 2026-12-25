import { lintCase, type Finding } from './design.js';

/** TestRail's case types. */
export const CASE_TYPES = [
  'acceptance', 'accessibility', 'automated', 'compatibility', 'destructive', 'functional', 'other',
  'performance', 'regression', 'security', 'smoke', 'usability',
] as const;
export const CASE_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export const CASE_TEMPLATES = ['steps', 'text'] as const;
/** Zephyr's review status: Draft, then In review, then Approved; Deprecated retires a case. */
export const CASE_STATUSES = ['draft', 'review', 'approved', 'deprecated'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** A project's writing rules for test cases. */
export interface CaseRules {
  /** Every case needs a title, at least one step, and at least one expected result. */
  enforced: boolean;
  /** Every step needs its own expected result. */
  everyStepExpected: boolean;
  /** A case needs a story, epic or acceptance criterion it tests before it can go for review. */
  requireReference: boolean;
  /** Cases go Draft -> In review -> Approved; changing an approved case's steps sends it back to Draft. */
  requireReview: boolean;
  /** Only approved cases can be added to test runs. */
  approvedOnlyInRuns: boolean;
  /** Whoever wrote a case can't approve it. */
  separateReviewer: boolean;
}

export const DEFAULT_RULES: CaseRules = {
  enforced: true, everyStepExpected: false, requireReference: false, requireReview: false, approvedOnlyInRuns: false, separateReviewer: true,
};

export const rulesOf = (raw: unknown): CaseRules => ({ ...DEFAULT_RULES, ...((raw ?? {}) as Partial<CaseRules>) });

export interface CaseDraft {
  title: string;
  template: 'steps' | 'text';
  steps: { action: string; expected?: string; data?: string }[];
  steps_text: string;
  expected_text: string;
}

/** What a case must fix before it can be saved under the project's rules. Empty when it's fine. */
export function writingProblems(c: CaseDraft, rules: CaseRules): string[] {
  if (!rules.enforced) return [];
  const out: string[] = [];
  if (!c.title.trim()) out.push('give it a title');
  if (c.template === 'text') {
    if (!c.steps_text.trim()) out.push('write the steps');
    if (!c.expected_text.trim()) out.push('write the expected result');
    return out;
  }
  const steps = c.steps.filter((s) => s.action?.trim() || s.expected?.trim());
  if (!steps.length) out.push('add at least one step');
  const noAction = steps.findIndex((s) => !s.action?.trim());
  if (noAction >= 0) out.push(`step ${noAction + 1} has an expected result but no action`);
  if (steps.length && !steps.some((s) => s.expected?.trim())) out.push('say what should happen in at least one step');
  if (rules.everyStepExpected) {
    const missing = steps.map((s, i) => (s.expected?.trim() ? 0 : i + 1)).filter(Boolean);
    if (missing.length) out.push(`step${missing.length > 1 ? 's' : ''} ${missing.join(', ')} need${missing.length > 1 ? '' : 's'} an expected result`);
  }
  return out;
}

/**
 * Whether a case may go for review: the writing rules, a reference when the project asks for one,
 * and no error from the test design lint (a case that can't fail). Warnings are shown, not blocking.
 */
export function reviewReadiness(c: CaseDraft, rules: CaseRules, references: number): { problems: string[]; findings: Finding[] } {
  const problems = writingProblems(c, { ...rules, enforced: true });
  if (rules.requireReference && references === 0) problems.push('map it to the story, epic or acceptance criterion it tests');
  const findings =
    c.template === 'text'
      ? lintCase({ title: c.title, steps: [{ action: c.steps_text, expected: c.expected_text }] })
      : lintCase({ title: c.title, steps: c.steps });
  for (const f of findings) if (f.severity === 'error' && !problems.some((p) => p.includes('expected'))) problems.push(f.message);
  return { problems, findings };
}

/** Fields whose change means the case says something new, so an approved case goes back to Draft. */
export const CONTENT_FIELDS = ['title', 'preconditions', 'steps', 'template', 'steps_text', 'expected_text', 'objective', 'data_table'] as const;

/** Turns "1h 30m", "45m", "2h" or "90" (minutes) into minutes. */
export function parseEstimate(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  const m = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?$/.exec(t);
  if (!m || (!m[1] && !m[2])) return null;
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}
