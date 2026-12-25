import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duplicates, lintCase, owedChecks, rulesFor, suggestCharters, tierFor } from './design.js';

test('requirement wording triggers the rules it owes', () => {
  assert.deepEqual(rulesFor('A cart holds at most 20 items').map((r) => r.id), ['limit']);
  assert.deepEqual(rulesFor('A cart holds at most a few items').map((r) => r.id), [], 'a limit needs a number');
  assert.ok(rulesFor('Only admins can refund an order').some((r) => r.id === 'permission'));
  assert.ok(rulesFor('Only admins can refund an order').some((r) => r.id === 'submit'));
});

test('risk tiers: security and personal data are high, limits medium, the rest low', () => {
  assert.equal(tierFor('Only admins can delete a project').tier, 'high');
  assert.equal(tierFor('Upload up to 5 files').tier, 'medium');
  assert.equal(tierFor('Show the logo in the header').tier, 'low');
  assert.equal(tierFor('Show the logo', { criticalBugs: 1 }).tier, 'high');
  assert.equal(tierFor('Show the logo', { priority: 'high' }).tier, 'medium');
});

test('weak cases are flagged with the reason', () => {
  const codes = (steps: { action: string; expected?: string }[]) => lintCase({ title: 't', steps }).map((f) => f.code);
  assert.deepEqual(codes([]), ['no_steps']);
  assert.deepEqual(codes([{ action: 'Open the page' }]), ['no_expected']);
  assert.ok(codes([{ action: 'Open the page', expected: 'Works as expected' }]).includes('vague_expected'));
  assert.ok(codes([{ action: 'Open the page', expected: 'The page is shown' }]).includes('shown_only'));
  assert.ok(codes([{ action: 'Pay', expected: 'Either a receipt or an error appears' }]).includes('two_outcomes'));
  assert.ok(codes([{ action: 'Save the address', expected: 'A toast appears' }]).includes('no_state_checked'));
  assert.deepEqual(codes([{ action: 'Save the address', expected: 'The address list shows "12 High St" and the count is 2' }]), []);
});

test('owed checks are covered by wording in a linked case', () => {
  const cases = [
    { ref: 'A-TC-1', title: 'Cart accepts exactly 20 items', steps: [{ action: 'Add 20 items', expected: 'Cart total shows 20' }] },
    { ref: 'A-TC-2', title: 'Cart rejects the 21st item', steps: [{ action: 'Add 21 items', expected: 'The 21st is refused' }] },
  ];
  const owed = owedChecks('A cart holds at most 20 items', cases);
  assert.deepEqual(owed.map((o) => [o.check, o.coveredBy]), [['limit_below', null], ['limit_at', 'A-TC-1'], ['limit_above', 'A-TC-2']]);
});

test('near-duplicate cases are paired', () => {
  const c = (ref: string, title: string) => ({ ref, title, steps: [{ action: 'Sign in with the saved password', expected: 'The dashboard lists 3 projects' }] });
  const pairs = duplicates([c('A-TC-1', 'Sign in with a saved password'), c('A-TC-2', 'Sign in with saved password'), c('A-TC-3', 'Export a report as CSV')]);
  assert.deepEqual(pairs.map((p) => [p.a.ref, p.b.ref]), [['A-TC-1', 'A-TC-2']]);
});

test('charters follow the risk: an open session always, timing ones for submits', () => {
  const kinds = (t: string, o = {}) => suggestCharters(t, o).map((s) => s.kind.kind);
  assert.deepEqual(kinds('Show the logo'), ['open_session']);
  assert.ok(kinds('The customer pays by card').includes('double_submit'));
  assert.ok(kinds('Only admins can see exports of customer details').includes('data_exposure'));
  assert.ok(kinds('Show the logo', { noCriteria: true }).includes('unspecified'));
});
