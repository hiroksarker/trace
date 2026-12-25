import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveColumns } from './boards.service.js';

const states = [
  { id: 'a', name: 'To do', stage: 'todo' as const },
  { id: 'b', name: 'In progress', stage: 'in_progress' as const },
  { id: 'c', name: 'Ready for QA', stage: 'in_review' as const },
  { id: 'd', name: 'Done', stage: 'done' as const },
];

test('a board without its own columns has one per status', () => {
  const r = resolveColumns(null, states);
  assert.equal(r.custom, false);
  assert.deepEqual(r.columns.map((c) => c.name), ['To do', 'In progress', 'Ready for QA', 'Done']);
  assert.deepEqual(r.unmapped, []);
});

test('custom columns group statuses and leave the rest unmapped', () => {
  const r = resolveColumns([{ name: 'Doing', states: ['b', 'c'] }, { name: 'Shipped', states: ['d'] }], states);
  assert.equal(r.custom, true);
  assert.deepEqual(r.columns.map((c) => [c.name, c.states.map((s) => s.name)]), [
    ['Doing', ['In progress', 'Ready for QA']],
    ['Shipped', ['Done']],
  ]);
  assert.deepEqual(r.unmapped.map((s) => s.name), ['To do']);
});

test('statuses removed from the workflow drop out, and a status shows in one column only', () => {
  const r = resolveColumns([{ name: 'One', states: ['gone', 'a'] }, { name: 'Two', states: ['a', 'b'] }], states);
  assert.deepEqual(r.columns.map((c) => c.states.map((s) => s.id)), [['a'], ['b']]);
  assert.deepEqual(r.unmapped.map((s) => s.id), ['c', 'd']);
});

test('a column keeps its WIP limit', () => {
  const r = resolveColumns([{ name: 'Doing', states: ['b'], wip: 4 }, { name: 'Done', states: ['d'] }], states);
  assert.deepEqual(r.columns.map((c) => c.wip), [4, null]);
});
