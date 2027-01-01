import { expect, test } from 'vitest';
import type { StepEvidence } from '../api';
import { whereItFailed } from './where';

const step = (n: number, status: StepEvidence['status'], more: Partial<StepEvidence> = {}): StepEvidence =>
  ({ step: n, action: `Step ${n}`, expected: '', readAs: null, status, note: null, ms: 1, shot: null, ...more });

test('shows the failed step with what came just before and what was never reached', () => {
  const w = whereItFailed({
    message: 'Step 4 (Step 4): no button called "Pay"',
    evidence: [1, 2, 3].map((n) => step(n, 'passed')).concat(step(4, 'failed', { note: 'no button called "Pay"' }), step(5, 'skipped')),
  });
  expect([w.step?.step, w.inStep, w.earlier, w.before.map((s) => s.step), w.next?.step, w.why]).toEqual([4, true, 1, [2, 3], 5, 'no button called "Pay"']);
});

test('a test from code says the line, and its reason without the step', () => {
  const w = whereItFailed({
    message: 'See "Soup": element(s) not found\n\nError: expect(locator).toBeVisible() failed\n    at e2e/cart.spec.ts:14:42\n\nLocator: getByText(\'Soup\')',
    evidence: [step(1, 'passed'), step(2, 'failed', { action: 'See "Soup"', note: 'Error: expect(locator).toBeVisible() failed' })],
  });
  expect([w.why, w.line, w.next]).toEqual(['element(s) not found', 'e2e/cart.spec.ts:14', null]);
});

test('without a failed step it is the last one that worked, and without steps only the reason', () => {
  const late = whereItFailed({ message: 'It took longer than 30 seconds.', evidence: [step(1, 'passed'), step(2, 'passed')] });
  expect([late.step?.step, late.inStep, late.why]).toEqual([2, false, 'It took longer than 30 seconds.']);
  const unit = whereItFailed({ message: 'Expected 3, received 2\n\nError: x\n    at sum (src/sum.test.js:5:3)' });
  expect([unit.step, unit.why, unit.line]).toEqual([null, 'Expected 3, received 2', 'src/sum.test.js:5']);
  expect(whereItFailed({ message: null }).why).toBe('');
});
