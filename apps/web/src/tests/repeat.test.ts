import { expect, test } from 'vitest';
import type { DataRowResult, SharedSteps } from '../api';
import { blankStep, dataGap, fill, fromDraft, moved, nextRow, numbers, paste, pasted, stepGaps, tidy, toDraft, unusedColumns } from './repeat';

const signIn = { id: 'S', title: 'Sign in', steps: [{ action: 'Go to /login' }, { action: 'Sign in', expected: 'See the shop' }] } as SharedSteps;

test('a shared set is one row in the form and one step sent to the server', () => {
  const rows = toDraft([
    { action: 'Go to /login', shared: 'S', part: 0 }, { action: 'Sign in', expected: 'See the shop', shared: 'S', part: 1 }, { action: 'Pay', expected: 'Paid', data: '4242' },
  ]);
  expect(rows).toHaveLength(2);
  expect(numbers(rows, [signIn])).toEqual([1, 3]);
  expect(fromDraft([...rows, blankStep()])).toEqual([{ action: 'Go to /login', shared: 'S', part: 0 }, { action: 'Pay', expected: 'Paid', data: '4242' }]);
});

test('a shared set counts towards what a case needs', () => {
  const row = { action: 'Sign in', expected: '', data: '', shared: 'S' };
  expect(stepGaps([row], [signIn], null)).toEqual([]);
  expect(stepGaps([{ ...blankStep(), action: 'Pay' }], [signIn], null)).toEqual(['an expected result']);
  expect(stepGaps([row], [signIn], { everyStepExpected: true } as never)).toEqual(['an expected result on every step']);
});

test('steps move, and stay put at the ends', () => {
  expect(moved([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
  expect(moved([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
});

test('test data fills steps, and names columns nothing uses', () => {
  expect(fill('Pay with { Card }, {other}', [['card', 'Visa']])).toBe('Pay with Visa, {other}');
  expect(unusedColumns(['card', 'Result', ''], ['Pay with { card }'])).toEqual(['Result']);
});

test('a table pasted from a spreadsheet grows to fit', () => {
  expect(pasted('just words')).toBeNull();
  const block = pasted('Visa\tPaid\r\nAmex\tRefused\r\n')!;
  expect(paste({ columns: ['card'], rows: [['']] }, 0, 0, block)).toEqual({ columns: ['card', ''], rows: [['Visa', 'Paid'], ['Amex', 'Refused']] });
  expect(dataGap({ columns: ['card', ''], rows: [['Visa', 'Paid']] })).toMatch(/name for every column/);
  expect(dataGap({ columns: ['card'], rows: [['']] })).toMatch(/a row/);
  expect(tidy({ columns: [''], rows: [['']] })).toBeNull();
});

test('after a row the next untested one opens', () => {
  const rows = ['passed', 'untested', 'untested'].map((status, position) => ({ position, status })) as DataRowResult[];
  expect(nextRow(rows, 1)).toBe(2);
  expect(nextRow(rows, 2)).toBe(1);
  expect(nextRow(rows.slice(0, 2), 1)).toBeNull();
});
