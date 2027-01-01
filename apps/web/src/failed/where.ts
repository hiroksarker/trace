import type { RunDetail, StepEvidence } from '../api';

type Result = Pick<RunDetail['results'][number], 'message' | 'evidence'>;

export interface Where {
  /** The step that failed; without one, the last the test came to. */
  step: StepEvidence | null;
  /** False when the test stopped after `step`, not in it. */
  inStep: boolean;
  /** The steps just before, oldest first, and how many came before those. */
  before: StepEvidence[];
  earlier: number;
  /** The first step it never came to. */
  next: StepEvidence | null;
  /** What was wrong, without the name of the step. */
  why: string;
  /** The line in the code of a test from someone's own project, such as e2e/cart.spec.ts:14. */
  line: string | null;
}

const LINE = /^\s+at (?:.*\()?([^\s()]+\.[cm]?[jt]sx?:\d+)(?::\d+)?\)?$/m;

/** Where in its flow a failed test stopped. */
export function whereItFailed(r: Result): Where {
  const steps = r.evidence ?? [];
  const message = (r.message ?? '').trim();
  const failed = steps.findIndex((s) => s.status === 'failed');
  const at = failed >= 0 ? failed : steps.map((s) => s.status).lastIndexOf('passed');
  const step = steps[at] ?? null;
  const first = message.split('\n')[0];
  // The runner puts the step before the reason; here the step is shown on its own.
  const told = step?.action && first.startsWith(`${step.action}: `) ? first.slice(step.action.length + 2) : null;
  const why = told ?? (failed >= 0 && step?.note ? step.note : first);
  return {
    step,
    inStep: failed >= 0,
    before: steps.slice(Math.max(0, at - 2), Math.max(0, at)),
    earlier: Math.max(0, at - 2),
    next: steps[at + 1] ?? null,
    why: why.replace(/\n\s+at [\s\S]*$/, '').trim(),
    line: LINE.exec(message)?.[1] ?? null,
  };
}
