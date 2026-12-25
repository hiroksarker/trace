import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runJql } from './jira.service.js';
import { decide, editedFields, laterKey, type FieldValues } from './refresh.js';

const base: FieldValues = {
  title: 'Pay by card', description: 'd', status: 'todo-id', type: 'story-id', priority: 'medium', severity: null,
  assignee: null, release: null, sprint: null, labels: ['payments'], components: ['c1'], parent: 'FJ-1', points: 3,
};

test('fields Jira changed are taken when Trace left them alone', () => {
  const jira = { ...base, title: 'Pay by card or wallet', status: 'qa-id' };
  assert.deepEqual(decide(jira, base, base, new Set()), { apply: ['title', 'status'], kept: [] });
});

test('a field changed in both places keeps the Trace change', () => {
  const jira = { ...base, title: 'Jira title', priority: 'high' };
  const trace = { ...base, title: 'Trace title' };
  assert.deepEqual(decide(jira, trace, base, new Set()), { apply: ['priority'], kept: ['title'] });
});

test('a Trace edit to a field Jira did not change stays without a report', () => {
  const trace = { ...base, assignee: 'user-1', labels: ['payments', 'urgent'] };
  assert.deepEqual(decide(base, trace, base, new Set()), { apply: [], kept: [] });
});

test('without a snapshot, the item history says what people changed here', () => {
  const jira = { ...base, title: 'New', priority: 'high' };
  const trace = { ...base, priority: 'low' };
  const edited = editedFields(['priority', 'state', 'nonsense']);
  assert.deepEqual([...edited].sort(), ['priority', 'status']);
  assert.deepEqual(decide(jira, trace, null, edited), { apply: ['title'], kept: ['priority'] });
});

test('Jira keys compare by number', () => {
  assert.equal(laterKey('FJ-998', 'FJ-1010'), 'FJ-1010');
  assert.equal(laterKey(null, 'FJ-3'), 'FJ-3');
  assert.equal(laterKey('FJ-3', null), 'FJ-3');
});

test('a later run reads issues created and updated since the last one', () => {
  const now = new Date('2026-12-19T12:00:00Z');
  assert.equal(runJql('project = FJ', null, null, now), 'project = FJ');
  assert.equal(
    runJql('project = FJ', 'FJ-1240', new Date('2026-12-19T11:00:00Z'), now),
    '(project = FJ) AND (key > FJ-1240 OR updated >= -75m)',
  );
  assert.equal(runJql('project = FJ', null, new Date('2026-12-19T11:59:30Z'), now), '(project = FJ) AND (updated >= -16m)');
});

test('points arrive on items copied before Trace read them, and a source without points clears nothing', () => {
  const { points: _, ...old } = base;
  const unsized = { ...base, points: null };
  assert.deepEqual(decide({ ...base, points: 5 }, unsized, old, new Set()), { apply: ['points'], kept: [] });
  assert.deepEqual(decide({ ...base, points: 5 }, { ...base, points: 8 }, old, new Set()), { apply: [], kept: ['points'] }, 'sized in Trace since');
  assert.deepEqual(decide({ ...base, points: undefined }, base, null, new Set()), { apply: [], kept: [] });
});
