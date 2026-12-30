import { describe, expect, it } from 'vitest';
import { beside, filtered, flat, folders, nextTest, type RunTestRow } from './order';

const row = (n: number, feature: string, status = 'untested', more: Partial<RunTestRow> = {}): RunTestRow =>
  ({ caseRef: `WEB-TC-${n}`, title: `Test ${n}`, feature, status, message: null, recorded_by: 'ann', ...more });

const run = [
  row(1, 'Shop > Cart', 'passed'), row(2, 'Shop > Pay > Cards'), row(3, 'Shop > Pay > Cards', 'failed'),
  row(4, 'Orders > Refunds', 'retest'), row(5, ''), row(6, 'Shop', 'passed'),
];

describe('folders', () => {
  it('nests folders, counts the whole folder and joins a folder that only holds another', () => {
    const [orders, shop, none] = folders(run, run, 'No folder');
    expect([orders.name, orders.tests.length, orders.done, orders.total]).toEqual(['Orders > Refunds', 1, 0, 1]);
    expect([shop.name, shop.done, shop.total]).toEqual(['Shop', 3, 4]);
    expect(shop.children.map((c) => [c.name, c.depth])).toEqual([['Cart', 1], ['Pay > Cards', 1]]);
    expect(none.name).toBe('No folder');
  });
  it('shows no folder without a test, and keeps its progress whole', () => {
    const list = folders(run, filtered(run, { status: 'failed', tester: '', text: '' }), 'No folder');
    expect(list.map((f) => f.name)).toEqual(['Shop']);
    expect(flat(list, new Set()).map((r) => r.caseRef)).toEqual(['WEB-TC-3']);
    expect(list[0].total).toBe(4);
  });
  it('leaves out the tests of a folder that is shut', () => {
    const list = folders(run, run, 'No folder');
    expect(flat(list, new Set(['Shop > Pay > Cards'])).map((r) => r.caseRef)).toEqual(['WEB-TC-4', 'WEB-TC-6', 'WEB-TC-1', 'WEB-TC-5']);
  });
});

describe('filtered', () => {
  const rows = [row(1, 'Pay', 'untested', { assigned_to: 'u1' }), row(2, 'Pay', 'failed', { defect: 'WEB-9' })];
  const f = { status: '' as const, tester: '', text: '' };
  it('finds one tester, nobody, and words anywhere in the test', () => {
    expect(filtered(rows, { ...f, tester: 'u1' })).toHaveLength(1);
    expect(filtered(rows, { ...f, tester: '-' })[0].caseRef).toBe('WEB-TC-2');
    expect(filtered(rows, { ...f, text: 'web-9 pay' })[0].caseRef).toBe('WEB-TC-2');
    expect(filtered(rows, { ...f, text: 'web-9 cart' })).toEqual([]);
  });
});

describe('moving through a run', () => {
  it('goes to the next test left, then back to the top, and stops when none is', () => {
    expect(nextTest(run, 'WEB-TC-2')).toBe('WEB-TC-4');
    expect(nextTest(run, 'WEB-TC-5')).toBe('WEB-TC-2');
    expect(nextTest([row(1, ''), row(2, '', 'passed')], 'WEB-TC-1')).toBeNull();
  });
  it('steps up and down, and starts at the first', () => {
    expect(beside(run, '', 1)).toBe('WEB-TC-1');
    expect(beside(run, 'WEB-TC-1', 1)).toBe('WEB-TC-2');
    expect(beside(run, 'WEB-TC-1', -1)).toBeNull();
  });
});
