import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Analysis } from './requirements.js';
import { applyEdit, changesSince, difference, keepPeoplesWork } from './versions.js';

const design = (): Analysis => ({
  summary: '', actor: '',
  acceptance_criteria: [
    { id: 'AC-1', text: 'Visa is accepted', derived: false, source: 'Ticket' },
    { id: 'AC-2', text: 'Pay is disabled while paying', derived: true, source: 'Spec' },
  ],
  business_rules: [{ id: 'BR-1', text: 'Orders over 5000 need approval', source: 'Spec' }, { id: 'BR-2', text: 'One coupon per order', source: 'Spec' }],
  must_never_happen: [{ id: 'NV-1', text: 'A shopper is charged twice', why: '' }],
  open_questions: ['Which cards?'], assumptions: [],
});

test('an edit keeps ids, marks what a person wrote and remembers what they took out', () => {
  const after = applyEdit(design(), {
    criteria: [], rules: [{ id: 'BR-1', text: 'Orders over 9000 need approval' }, { text: 'Refunds go to the same card' }],
    never: [{ id: 'NV-1', text: 'A shopper is charged twice' }], questions: ['Which banks?', ' '],
  }, 'Rina', ['BR-7']);
  assert.deepEqual(after.acceptance_criteria.map((c) => c.id), ['AC-1'], "the ticket's own criterion can't be taken out here");
  assert.deepEqual(after.business_rules.map((r) => [r.id, r.text, r.edited_by]), [
    ['BR-1', 'Orders over 9000 need approval', 'Rina'], ['BR-8', 'Refunds go to the same card', 'Rina'],
  ], 'a new line never takes an id a test still points at');
  assert.equal(after.must_never_happen[0].edited_by, undefined);
  assert.deepEqual(after.taken_out, ['Pay is disabled while paying', 'One coupon per order']);
  assert.deepEqual(after.open_questions, ['Which banks?']);
});

test('a later version by AI keeps what people wrote and leaves out what they took out', () => {
  const before = applyEdit(design(), { criteria: [], rules: [{ id: 'BR-1', text: 'Orders over 9000 need approval' }], never: [{ id: 'NV-1', text: 'A shopper is charged twice' }], questions: [] }, 'Rina');
  const now = design();
  now.business_rules = [{ id: 'BR-1', text: 'One coupon per order.', source: 'Spec' }, { id: 'BR-2', text: 'Cards expire', source: 'Spec' }];
  const { analysis, gone } = keepPeoplesWork(now, before);
  assert.deepEqual(analysis.business_rules.map((r) => [r.id, r.text]), [['BR-2', 'Cards expire'], ['BR-3', 'Orders over 9000 need approval']]);
  assert.deepEqual(gone, ['AC-2', 'BR-1']);
  assert.deepEqual(analysis.taken_out, before.taken_out);
});

test('the difference names new lines by id and lost ones by text', () => {
  const now = design();
  now.business_rules = [{ id: 'BR-1', text: 'One coupon per order', source: '' }, { id: 'BR-2', text: 'Cards expire', source: '' }];
  assert.deepEqual(difference(design(), now), { added: ['BR-2'], removed: ['Orders over 5000 need approval'] });
});

test('a requirement that changed after a version says what changed', () => {
  const then = { title: 'Pay', description: 'By card', criteria: ['Visa'] };
  assert.deepEqual(changesSince(then, { ...then, description: 'By  card ' }), []);
  assert.deepEqual(changesSince(then, { ...then, criteria: ['Visa', 'Amex'] }, [{ ref: '#3', label: 'Spec', version: 2 }], new Map([['#3', 4]])), [{ what: 'criteria' }, { what: 'wiki', label: 'Spec' }]);
  assert.deepEqual(changesSince(undefined, then), [], 'versions from before this was kept');
});
