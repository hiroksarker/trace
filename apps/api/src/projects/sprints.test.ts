import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextSprintName, rankBetween, sprintReport, velocity } from './sprints.js';

test('rankBetween puts an item between, above or below its neighbours', () => {
  assert.equal(rankBetween(1024, 2048), 1536);
  assert.equal(rankBetween(2048, null), 3072);
  assert.equal(rankBetween(null, 1024), 0);
  assert.equal(rankBetween(null, null), 0);
});

test('a sprint report splits done, carried, added and removed work', () => {
  const report = sprintReport(
    [{ ref: 'PE-1', points: 3 }, { ref: 'PE-2', points: 5 }, { ref: 'PE-3', points: 2 }],
    [
      { ref: 'PE-1', points: 3, done: true },
      { ref: 'PE-2', points: 8, done: false },
      { ref: 'PE-4', points: 1, done: true },
      { ref: 'PE-5', points: null, done: false },
    ],
  );
  assert.equal(report.committedPoints, 10);
  assert.equal(report.completedPoints, 4);
  assert.equal(report.carriedPoints, 8);
  assert.deepEqual(report.added.map((i) => i.ref), ['PE-4', 'PE-5']);
  assert.deepEqual(report.removed.map((i) => i.ref), ['PE-3']);
  assert.equal(report.unsized, 1);
});

test('a sprint started before scope was kept commits what it holds and adds nothing', () => {
  const report = sprintReport(null, [{ ref: 'PE-1', points: 2, done: true }, { ref: 'PE-2', points: 1.5, done: false }]);
  assert.equal(report.committedPoints, 3.5);
  assert.deepEqual(report.added, []);
});

test('velocity averages the last three completed sprints', () => {
  const r = (completedPoints: number) => sprintReport(null, [{ ref: 'X-1', points: completedPoints, done: true }]);
  const v = velocity([
    { name: 'S1', completed_at: '2027-01-14', report: r(10) },
    { name: 'S3', completed_at: '2027-02-11', report: r(20) },
    { name: 'S2', completed_at: '2027-01-28', report: r(15) },
    { name: 'S0', completed_at: '2026-12-31', report: r(1) },
    { name: 'old', completed_at: '2026-12-01', report: null },
  ]);
  assert.deepEqual(v.sprints.map((s) => s.name), ['S0', 'S1', 'S2', 'S3']);
  assert.equal(v.average, 15);
  assert.equal(velocity([]).average, null);
});

test('the next sprint follows the numbering in use', () => {
  assert.equal(nextSprintName('PE', ['PE Sprint 11', 'PE Sprint 9']), 'PE Sprint 12');
  assert.equal(nextSprintName('WEB', []), 'WEB Sprint 1');
  assert.equal(nextSprintName('WEB', ['Launch']), 'WEB Sprint 1');
});
