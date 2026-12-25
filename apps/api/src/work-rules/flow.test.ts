import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flow } from './flow.js';

const h = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 3_600_000);

test('time in each status, items in it now, and loops back to a status', () => {
  const starts = [
    { item: 'a', state: 'In Progress', created: h(0) },
    { item: 'b', state: 'In Progress', created: h(0) },
  ];
  const moves = [
    { item: 'a', to: 'QA In Progress', at: h(10) },
    { item: 'a', to: 'Fix Required', at: h(14) },
    { item: 'a', to: 'In Progress', at: h(16) },
    { item: 'a', to: 'QA In Progress', at: h(20) },
    { item: 'a', to: 'QA In Progress', at: h(21) }, // a repeat of the same status is no move
    { item: 'b', to: 'QA In Progress', at: h(30) },
  ];
  const { states, items } = flow(starts, moves, h(0), h(40));
  const row = (s: string) => states.find((x) => x.state === s)!;
  assert.equal(row('In Progress').totalHours, 10 + 4 + 30);
  assert.equal(row('In Progress').entries, 3);
  assert.equal(row('In Progress').reentered, 1, 'a came back to In Progress');
  assert.equal(row('QA In Progress').now, 2);
  assert.equal(row('QA In Progress').totalHours, 4 + 20 + 10);
  assert.equal(row('Fix Required').items, 1);
  assert.deepEqual(items.find((i) => i.item === 'a')!.entries, { 'In Progress': 2, 'QA In Progress': 2, 'Fix Required': 1 });
});

test('only the part of a stay inside the window counts', () => {
  const { states } = flow([{ item: 'a', state: 'To Do', created: h(0) }], [{ item: 'a', to: 'Done', at: h(30) }], h(20), h(40));
  assert.equal(states.find((s) => s.state === 'To Do')!.totalHours, 10);
  assert.equal(states.find((s) => s.state === 'To Do')!.entries, 0, 'entered before the window');
  assert.equal(states.find((s) => s.state === 'Done')!.totalHours, 10);
  assert.equal(states.find((s) => s.state === 'Done')!.now, 1);
});
