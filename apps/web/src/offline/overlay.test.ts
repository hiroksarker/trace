import { expect, test } from 'vitest';
import { type Context, madeUp, show } from './overlay';
import type { Change } from './store';

/* eslint-disable @typescript-eslint/no-explicit-any */
const pages: Record<string, any> = {
  '/runs/SHOP-RUN-1/tests/SHOP-TC-2': {
    result: { status: 'failed' }, results: [],
    rows: [{ position: 0, cells: [['card', 'Visa']], status: 'passed' }, { position: 1, cells: [['card', 'Amex']], status: 'untested' }],
  },
  '/projects/SHOP/items': [{ ref: 'SHOP-1', title: 'Pay by card', type: 'story', status: 'todo' }, { ref: 'SHOP-2', title: 'Checkout', type: 'epic', status: 'todo' }],
};
const c: Context = { meId: 'u1', meName: 'Mira', kept: async (path) => structuredClone(pages[path]) };
let n = 0;
const change = (method: string, path: string, body: Record<string, unknown> | null = null, more: Partial<Change> = {}): Change =>
  ({ n: ++n, key: `k${n}`, account: 'a', workspace: 'w', at: 1_700_000_000_000, about: '', method, path, body, ...more }) as Change;
const run = () => ({
  ref: 'SHOP-RUN-1', summary: { passed: 1, failed: 0, untested: 1 },
  results: [{ caseRef: 'SHOP-TC-1', status: 'untested', custom_status_id: null }, { caseRef: 'SHOP-TC-2', status: 'passed', custom_status_id: null, rows: { total: 2, done: 1 } }],
});

test('a test result changes its run, the counts and the test’s own list', async () => {
  const ch = change('POST', '/runs/SHOP-RUN-1/results', { caseRef: 'SHOP-TC-1', status: 'failed', message: 'No total' });
  const after = await show('/runs/SHOP-RUN-1', run(), [ch], c);
  expect(after.results[0]).toMatchObject({ status: 'failed', message: 'No total', recorded_by: 'Mira' });
  expect(after.summary).toEqual({ passed: 1, failed: 1, untested: 0 });
  const one = await show('/runs/SHOP-RUN-1/tests/SHOP-TC-1', { result: {}, results: [], rows: [] }, [ch], c);
  expect(one.results).toHaveLength(1);
  // Another run is not touched.
  expect(await show('/runs/SHOP-RUN-9', run(), [ch], c)).toEqual(run());
});

test('a result for one row of test data: the worst row decides, and the row is listed', async () => {
  const ch = change('POST', '/runs/SHOP-RUN-1/results/SHOP-TC-2/rows/1', { status: 'failed', message: 'Too short' });
  const after = await show('/runs/SHOP-RUN-1', run(), [ch], c);
  expect(after.results[1]).toMatchObject({ status: 'failed', rows: { total: 2, done: 2 } });
  const one = await show('/runs/SHOP-RUN-1/tests/SHOP-TC-2', await c.kept('/runs/SHOP-RUN-1/tests/SHOP-TC-2'), [ch], c);
  expect(one.results[0]).toMatchObject({ status: 'failed', row: 'card = Amex', message: 'Too short' });
  expect(one.result.status).toBe('failed');
});

test('a ticket moves to a sprint and to its place in the backlog', async () => {
  const page = () => ({ sprints: { s1: [{ ref: 'SHOP-3', title: 'c' }] }, backlog: [{ ref: 'SHOP-1', title: 'a' }, { ref: 'SHOP-2', title: 'b' }] });
  const refs = (l: { ref: string }[]) => l.map((i) => i.ref);
  const inSprint = await show('/projects/SHOP/backlog', page(), [change('POST', '/projects/SHOP/backlog/rank', { ref: 'SHOP-2', before: 'SHOP-3', sprintId: 's1' })], c);
  expect([refs(inSprint.sprints.s1), refs(inSprint.backlog)]).toEqual([['SHOP-2', 'SHOP-3'], ['SHOP-1']]);
  const above = await show('/projects/SHOP/backlog', page(), [change('POST', '/projects/SHOP/backlog/rank', { ref: 'SHOP-2', before: 'SHOP-1' })], c);
  expect(refs(above.backlog)).toEqual(['SHOP-2', 'SHOP-1']);
});

test('a wiki page made here opens, is in the tree, and takes later edits', async () => {
  const made = change('POST', '/projects/SHOP/docs', { title: 'Trip notes', body: 'One' }, { tempNumber: 9_000_005, tempId: 't-1' });
  const edit = change('PATCH', '/projects/SHOP/docs/9000005', { title: 'Trip notes, day 1', body: 'Two' });
  const path = '/projects/SHOP/docs/9000005';
  expect(await show(path, await madeUp(path, [made, edit], c), [made, edit], c)).toMatchObject({ title: 'Trip notes, day 1', body: 'Two', created_by: 'Mira' });
  expect((await show('/projects/SHOP/docs', [], [made], c)).map((d: any) => d.title)).toEqual(['Trip notes']);
});

test('a list nobody opened is put together from the project’s tickets', async () => {
  expect((await madeUp('/projects/SHOP/items?board=true', [], c)).map((i: any) => i.ref)).toEqual(['SHOP-1']);
  expect((await madeUp('/projects/SHOP/items/pick?text=check&limit=5', [], c)).map((i: any) => i.ref)).toEqual(['SHOP-2']);
  expect(await madeUp('/projects/OTHER/items', [], c)).toBeUndefined();
});

test('an answer in another shape is shown as it is', async () => {
  expect(await show('/runs/SHOP-RUN-1', { odd: true }, [change('POST', '/runs/SHOP-RUN-1/results', { caseRef: 'SHOP-TC-1', status: 'failed' })], c)).toEqual({ odd: true });
});
