import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releaseOrder, toRow } from './list.js';

test('a release row says which of Jira\'s three groups it is in', () => {
  const base = { id: '1', name: 'v1', todo: 1, in_progress: 2, done: 3, total: 6 };
  assert.equal(toRow({ ...base, status: 'planned', archived: false }).status, 'unreleased');
  assert.equal(toRow({ ...base, status: 'released', archived: false }).status, 'released');
  // Archived wins over released, as on Jira's page.
  assert.equal(toRow({ ...base, status: 'released', archived: true }).status, 'archived');
  assert.deepEqual(toRow({ ...base, status: 'planned' }).progress, { todo: 1, inProgress: 2, done: 3, total: 6 });
  assert.equal(toRow({ ...base, status: 'planned', past: true }).overdue, true);
  assert.equal(toRow({ ...base, status: 'released', past: true }).overdue, false);
  assert.equal(toRow({ ...base, status: 'planned', driver_id: 'u1', driver_name: 'Ann', driver_email: 'a@x' }).driver?.name, 'Ann');
});

test('releases read newest first inside each group, unreleased before released before archived', () => {
  const r = (name: string, status: 'unreleased' | 'released' | 'archived', position: number | null, created = 0) => ({ name, status, position, created });
  const list = [
    r('old archived', 'archived', 0),
    r('7.05', 'released', 1),
    r('6.0.9', 'unreleased', 2),
    r('7.07', 'unreleased', 3),
    r('made in Trace', 'unreleased', null, 5),
    r('made in Trace earlier', 'unreleased', null, 1),
    r('6.1.9', 'unreleased', 5),
  ];
  assert.deepEqual(
    [...list].sort(releaseOrder).map((x) => x.name),
    ['made in Trace', 'made in Trace earlier', '6.1.9', '7.07', '6.0.9', '7.05', 'old archived'],
  );
});
