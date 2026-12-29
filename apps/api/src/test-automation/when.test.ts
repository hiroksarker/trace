import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextRun, validTimezone, type Schedule } from './when.js';

const base: Schedule = { every: 'day', step: 1, atTime: '09:00', weekdays: [], monthDay: 1, timezone: 'UTC', startsOn: '2027-01-01', endsOn: null };
const next = (s: Partial<Schedule>, after: string) => nextRun({ ...base, ...s }, new Date(after))?.toISOString().slice(0, 16) ?? null;

test('days, counted from the first one', () => {
  assert.equal(next({}, '2026-12-01T00:00:00Z'), '2027-01-01T09:00');
  assert.equal(next({}, '2027-01-05T08:59:00Z'), '2027-01-05T09:00');
  assert.equal(next({}, '2027-01-05T09:00:00Z'), '2027-01-06T09:00');
  assert.equal(next({ step: 3 }, '2027-01-02T00:00:00Z'), '2027-01-04T09:00');
});

test('hours, weeks and months', () => {
  assert.equal(next({ every: 'hour', step: 6 }, '2027-01-01T15:00:00Z'), '2027-01-01T21:00');
  assert.equal(next({ every: 'hour', step: 6 }, '2026-12-31T00:00:00Z'), '2027-01-01T09:00');
  // 1 January 2027 is a Friday.
  assert.equal(next({ every: 'week', weekdays: [1, 5] }, '2027-01-01T10:00:00Z'), '2027-01-04T09:00');
  assert.equal(next({ every: 'week', weekdays: [5] }, '2027-01-01T10:00:00Z'), '2027-01-08T09:00');
  assert.equal(next({ every: 'month', monthDay: 0 }, '2027-02-01T00:00:00Z'), '2027-02-28T09:00');
  assert.equal(next({ every: 'month', monthDay: 15, step: 2 }, '2027-01-20T00:00:00Z'), '2027-03-15T09:00');
  assert.equal(next({ every: 'month', monthDay: 1, startsOn: '2027-01-10' }, '2027-01-01T00:00:00Z'), '2027-02-01T09:00');
});

test('a time stays the same on the wall when the clocks change', () => {
  const ny = { timezone: 'America/New_York', startsOn: '2027-03-01' };
  assert.equal(next(ny, '2027-03-13T00:00:00Z'), '2027-03-13T14:00');
  assert.equal(next(ny, '2027-03-14T00:00:00Z'), '2027-03-14T13:00');
  // 02:30 doesn't exist that night: it runs once, just after.
  assert.equal(next({ ...ny, atTime: '02:30' }, '2027-03-14T00:00:00Z'), '2027-03-14T07:30');
  assert.equal(next({ timezone: 'Asia/Dhaka', startsOn: '2027-01-01' }, '2027-01-01T04:00:00Z'), '2027-01-02T03:00');
});

test('it ends after its last day', () => {
  assert.equal(next({ endsOn: '2027-01-05' }, '2027-01-05T08:00:00Z'), '2027-01-05T09:00');
  assert.equal(next({ endsOn: '2027-01-05' }, '2027-01-05T09:00:00Z'), null);
  assert.equal(validTimezone('Asia/Dhaka'), true);
  assert.equal(validTimezone('Mars/Base'), false);
});
