import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMonths, childSpan, epicSpan, health, keepEpic, timelineRange, ymd } from './roadmap.js';

const none = { start_date: null, due_date: null, release_date: null, child_release_date: null, sprint_start: null, sprint_end: null };

test('an epic uses its own dates first, then its release and sprints', () => {
  assert.deepEqual(epicSpan({ ...none, created: '2027-01-05', start_date: '2027-02-01', due_date: '2027-04-30', release_date: '2027-06-01' }),
    { start: '2027-02-01', end: '2027-04-30', startFrom: 'set', endFrom: 'set' });
  assert.deepEqual(epicSpan({ ...none, created: '2027-01-05', sprint_start: '2027-01-10', sprint_end: '2027-02-20', child_release_date: '2027-03-15' }),
    { start: '2027-01-10', end: '2027-03-15', startFrom: 'sprints', endFrom: 'release' });
  assert.deepEqual(epicSpan({ ...none, created: '2027-01-05', sprint_start: '2027-01-10', sprint_end: '2027-02-20' }),
    { start: '2027-01-10', end: '2027-02-20', startFrom: 'sprints', endFrom: 'sprints' });
  // The epic's own release wins over its stories' releases.
  assert.equal(epicSpan({ ...none, created: '2027-01-05', release_date: '2027-03-01', child_release_date: '2027-05-01' }).end, '2027-03-01');
  assert.deepEqual(epicSpan({ ...none, created: '2027-01-05' }), { start: '2027-01-05', end: null, startFrom: 'created', endFrom: null });
  // A borrowed start after the end moves back to the end; a start someone set stays.
  assert.equal(epicSpan({ ...none, created: '2027-05-01', release_date: '2027-03-01' }).start, '2027-03-01');
  assert.equal(epicSpan({ ...none, created: '2027-01-01', start_date: '2027-04-01', release_date: '2027-03-01' }).start, '2027-04-01');
});

test('health: done, late, at risk, on track, unscheduled', () => {
  const today = '2027-03-01';
  assert.equal(health('done', '2027-01-01', 0, 0, 0, today), 'done');
  assert.equal(health('in_progress', '2027-04-01', 4, 4, 0, today), 'done');
  assert.equal(health('in_progress', '2027-04-01', 4, 4, 1, today), 'on_track');
  assert.equal(health('in_progress', '2027-02-28', 9, 10, 0, today), 'late');
  assert.equal(health('in_progress', '2027-03-10', 5, 10, 0, today), 'at_risk');
  assert.equal(health('in_progress', '2027-03-10', 9, 10, 1, today), 'at_risk');
  assert.equal(health('in_progress', '2027-03-10', 9, 10, 0, today), 'on_track');
  assert.equal(health('todo', '2027-06-10', 0, 10, 0, today), 'on_track');
  assert.equal(health('todo', null, 0, 3, 0, today), 'unscheduled');
});

test('the timeline covers whole months and today', () => {
  assert.deepEqual(timelineRange(['2027-02-14', null, '2027-05-02'], '2027-03-01'), { from: '2027-02-01', to: '2027-05-31' });
  assert.deepEqual(timelineRange([], '2027-03-15'), { from: '2027-02-01', to: '2027-05-31' });
  assert.deepEqual(timelineRange(['2026-11-30'], '2027-01-10'), { from: '2026-11-01', to: '2027-03-31' });
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonths('2027-01-15', -2), '2026-11-15');
  assert.equal(ymd(new Date(2027, 2, 9)), '2027-03-09');
  assert.equal(ymd('2027-03-09'), '2027-03-09');
  assert.equal(ymd(null), null);
});

test('done epics leave the roadmap unless the completed setting keeps them', () => {
  const today = '2027-06-15';
  assert.equal(keepEpic('in_progress', null, 'hide', today), true);
  assert.equal(keepEpic('done', '2027-06-01', 'hide', today), false);
  assert.equal(keepEpic('done', '2026-01-01', 'all', today), true);
  assert.equal(keepEpic('done', '2027-05-20', '1m', today), true);
  assert.equal(keepEpic('done', '2027-05-01', '1m', today), false);
  assert.equal(keepEpic('done', '2027-04-01', '3m', today), true);
  assert.equal(keepEpic('done', '2027-01-01', '6m', today), true);
  assert.equal(keepEpic('done', '2026-12-01', '6m', today), false);
});

test('a child item uses its own dates, then its sprint, else has no bar', () => {
  const none = { start_date: null, due_date: null, sprint_start: null, sprint_end: null };
  assert.deepEqual(childSpan({ ...none, start_date: '2027-02-01', due_date: '2027-02-10', sprint_start: '2027-01-01', sprint_end: '2027-01-14' }),
    { start: '2027-02-01', end: '2027-02-10', from: 'set' });
  assert.deepEqual(childSpan({ ...none, due_date: '2027-02-10', sprint_start: '2027-02-01', sprint_end: '2027-02-14' }),
    { start: '2027-02-01', end: '2027-02-10', from: 'set' });
  assert.deepEqual(childSpan({ ...none, sprint_start: '2027-02-01', sprint_end: '2027-02-14' }), { start: '2027-02-01', end: '2027-02-14', from: 'sprint' });
  assert.deepEqual(childSpan(none), { start: null, end: null, from: null });
});
