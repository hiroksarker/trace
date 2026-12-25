import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_RULES, parseEstimate, reviewReadiness, writingProblems, type CaseDraft } from './authoring.js';

const draft = (p: Partial<CaseDraft> = {}): CaseDraft => ({ title: 'Pay', template: 'steps', steps: [], steps_text: '', expected_text: '', ...p });

test('a case needs a title, a step and an expected result', () => {
  assert.deepEqual(writingProblems(draft(), DEFAULT_RULES), ['add at least one step']);
  assert.deepEqual(writingProblems(draft({ steps: [{ action: 'Open checkout' }] }), DEFAULT_RULES), ['say what should happen in at least one step']);
  assert.deepEqual(writingProblems(draft({ steps: [{ action: 'Go to /cart' }, { action: 'Pay', expected: 'Order shows Paid' }] }), DEFAULT_RULES), []);
  assert.deepEqual(writingProblems(draft({ steps: [{ action: '', expected: 'x' }] }), DEFAULT_RULES), ['step 1 has an expected result but no action']);
  assert.deepEqual(writingProblems(draft({ title: ' ' }), { ...DEFAULT_RULES, enforced: false }), []);
});

test('strict projects want an expected result on every step', () => {
  const steps = [{ action: 'a' }, { action: 'b', expected: 'B' }, { action: 'c' }];
  assert.deepEqual(writingProblems(draft({ steps }), { ...DEFAULT_RULES, everyStepExpected: true }), ['steps 1, 3 need an expected result']);
});

test('text template needs steps and an expected result', () => {
  assert.deepEqual(writingProblems(draft({ template: 'text', steps_text: '1. Pay' }), DEFAULT_RULES), ['write the expected result']);
});

test('review needs a reference when asked, and no case that cannot fail', () => {
  const ok = draft({ steps: [{ action: 'Pay with 4242', expected: 'The order status is "Paid"' }] });
  assert.deepEqual(reviewReadiness(ok, { ...DEFAULT_RULES, requireReference: true }, 0).problems, ['map it to the story, epic or acceptance criterion it tests']);
  assert.deepEqual(reviewReadiness(ok, DEFAULT_RULES, 0).problems, []);
  const vague = draft({ steps: [{ action: 'Pay', expected: 'It works' }] });
  assert.equal(reviewReadiness(vague, DEFAULT_RULES, 1).problems.length, 1);
});

test('estimates read like TestRail', () => {
  assert.equal(parseEstimate('1h 30m'), 90);
  assert.equal(parseEstimate('45m'), 45);
  assert.equal(parseEstimate('2h'), 120);
  assert.equal(parseEstimate('15'), 15);
  assert.equal(parseEstimate('soon'), null);
});
