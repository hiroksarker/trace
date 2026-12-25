import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillDays, parseWidgets, sortGroups } from './widgets.js';

test('parseWidgets fills defaults and accepts every widget type', () => {
  const { widgets, errors } = parseWidgets([
    { id: 'a', type: 'count', title: 'Open bugs', query: 'type = bug AND status != done' },
    { id: 'b', type: 'breakdown', title: 'By status', query: '', groupBy: 'status', width: 2 },
    { id: 'c', type: 'trend', title: 'Sprint', query: 'sprint = "Sprint 4"' },
    { id: 'd', type: 'list', title: 'Urgent', query: 'priority = urgent' },
    { id: 'e', type: 'runs', title: 'Runs', project: 'WEB' },
    { id: 'f', type: 'readiness', title: '2.0', releaseId: '2af08c61-923f-4c23-972f-5f5213c09777' },
  ]);
  assert.equal(errors, undefined);
  assert.equal(widgets!.length, 6);
  assert.equal(widgets![0].width, 1);
  assert.equal((widgets![0] as { tone: string }).tone, 'open');
  assert.equal(widgets![1].width, 2);
  assert.equal((widgets![2] as { days: number }).days, 14);
  assert.equal((widgets![3] as { limit: number }).limit, 10);
});

test('parseWidgets names the widget and field that are wrong', () => {
  const { errors } = parseWidgets([
    { id: 'a', type: 'count', title: 'ok', query: '' },
    { id: 'b', type: 'breakdown', title: 'bad', query: '', groupBy: 'colour' },
  ]);
  assert.equal(errors!.length, 1);
  assert.match(errors![0], /^widgets\[1\]\.groupBy: /);
});

test('parseWidgets refuses unknown types, duplicate ids and too many widgets', () => {
  assert.ok(parseWidgets([{ id: 'a', type: 'pie', title: 'x', query: '' }]).errors);
  const dup = parseWidgets([
    { id: 'a', type: 'count', title: 'x', query: '' },
    { id: 'a', type: 'count', title: 'y', query: '' },
  ]);
  assert.match(dup.errors![0], /unique/);
  const many = Array.from({ length: 25 }, (_, i) => ({ id: `w${i}`, type: 'count', title: 't', query: '' }));
  assert.match(parseWidgets(many).errors![0], /at most 24/);
});

test('sortGroups follows the workflow for status and the count otherwise', () => {
  const status = sortGroups('status', [
    { key: 'done', n: 9 }, { key: 'todo', n: 1 }, { key: 'in_progress', n: 3 },
  ]);
  assert.deepEqual(status.map((g) => g.key), ['todo', 'in_progress', 'done']);
  const people = sortGroups('assignee', [
    { key: 'b@x.io', n: 2 }, { key: 'a@x.io', n: 2 }, { key: 'c@x.io', n: 5 },
  ]);
  assert.deepEqual(people.map((g) => g.key), ['c@x.io', 'a@x.io', 'b@x.io']);
});

test('fillDays gives one point per day and carries the open count over gaps', () => {
  const points = fillDays(
    [
      { day: '2026-12-15', open: 5, created: 5, done: 0 },
      { day: '2026-12-18', open: 3, created: 0, done: 2 },
    ],
    5,
    '2026-12-19',
  );
  assert.deepEqual(points.map((p) => p.day), ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']);
  assert.deepEqual(points.map((p) => p.open), [5, 5, 5, 3, 3]);
  assert.equal(points[1].done, 0);
});
