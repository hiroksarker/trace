import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanData, fill, overall, stepsForEveryRow, type Cells } from './case-data.js';
import { detach, expandShared, setProblem, setsIn, type CaseStep } from './shared-steps.js';

test('test data is tidied, and says what is wrong with it', () => {
  assert.deepEqual(cleanData({ columns: [' card ', 'result'], rows: [['Visa', ' Paid '], ['', '']] }), { columns: ['card', 'result'], rows: [['Visa', 'Paid']] });
  assert.equal(cleanData({ columns: [], rows: [] }), null);
  assert.equal(cleanData(null), null);
  assert.throws(() => cleanData({ columns: ['card', 'Card'], rows: [['a', 'b']] }), /two columns/);
  assert.throws(() => cleanData({ columns: ['card'], rows: [['a', 'b']] }), /row 1 has 2 values for 1 columns/);
  assert.throws(() => cleanData({ columns: ['{x}'], rows: [['a']] }), /can't name a column/);
  assert.throws(() => cleanData({ columns: ['card'], rows: [['']] }), /at least one row/);
});

test('a row fills the names it knows and leaves other braces alone', () => {
  const cells: Cells = [['card', 'Visa'], ['total due', '$5 & $&']];
  assert.equal(fill('Pay {total due} with { Card } and {"json": 1} {other}', cells), 'Pay $5 & $& with Visa and {"json": 1} {other}');
});

test('the browser runner follows the steps once for each row', () => {
  const steps = [{ action: 'Type "{card}" into "Card"', expected: 'See "{result}"' }];
  assert.deepEqual(stepsForEveryRow(steps, { columns: ['card', 'result'], rows: [['4242', 'Paid'], ['4000', 'Refused']] }).map((s) => [s.action, s.expected]), [
    ['Type "4242" into "Card"', 'See "Paid"'], ['Type "4000" into "Card"', 'See "Refused"'],
  ]);
  assert.equal(stepsForEveryRow(steps, null), steps);
});

test('one failed row fails the test, and it is not finished while a row is untested', () => {
  const row = (v: string, status: string, message: string | null = null) => ({ cells: [['card', v]] as Cells, status, message });
  assert.deepEqual(overall([row('Visa', 'passed'), row('Amex', 'failed', 'charged twice'), row('Visa 2', 'untested')]), { status: 'failed', message: 'card = Amex: charged twice' });
  assert.equal(overall([row('Visa', 'passed'), row('Amex', 'untested')]).status, 'untested');
  assert.deepEqual(overall([row('Visa', 'passed'), row('Amex', 'skipped')]), { status: 'passed', message: null });
  assert.equal(overall([row('Visa', 'skipped')]).status, 'skipped');
});

test('a changed shared set replaces each use of it, however long the old copy was', () => {
  const own: CaseStep = { action: 'Pay', expected: 'Paid' };
  const old: CaseStep[] = [{ action: 'Old 1', shared: 'S', part: 0 }, { action: 'Old 2', shared: 'S', part: 1 }];
  const sets = new Map([['S', [{ action: 'New 1' }, { action: 'New 2' }, { action: 'New 3', data: 'ann' }]]]);
  const out = expandShared([...old, own, ...old, ...old, { action: 'Other', shared: 'T', part: 0 }], sets);
  assert.deepEqual(out.map((s) => s.action), ['New 1', 'New 2', 'New 3', 'Pay', 'New 1', 'New 2', 'New 3', 'New 1', 'New 2', 'New 3', 'Other']);
  assert.deepEqual(out[2], { action: 'New 3', expected: '', data: 'ann', shared: 'S', part: 2 });
  assert.deepEqual(setsIn(out), ['S', 'T']);
  assert.deepEqual(detach(out, 'S').filter((s) => s.shared).map((s) => s.action), ['Other']);
  assert.equal(setProblem('Sign in', [{ action: ' ' }]), 'step 1 has no action');
  assert.equal(setProblem('Sign in', [{ action: 'Go' }]), null);
});

test('a {{variable}} is not a column, even with the same name', () => {
  assert.equal(fill('Type "{{email}}" for {email}, {"qty":{qty}}', [['email', 'a@example.com'], ['qty', '2']]), 'Type "{{email}}" for a@example.com, {"qty":2}');
});
