import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLeft, joinReruns, knownZone, localDay, perDay, progress, rank, restDays, type ResultEvent, type Status, type TestNow } from './insight.js';

const at = (day: number, hour = 10) => new Date(Date.UTC(2027, 0, day, hour)); // 1 January 2027 is a Friday
const untested = (n: number, from = 0): TestNow[] => Array.from({ length: n }, (_, i) => ({ id: `u${from + i}`, status: 'untested', recordedAt: at(4) }));
/** `n` tests passed on a day, with the results that say so. */
function passedOn(day: number, n: number): [TestNow[], ResultEvent[]] {
  const tests: TestNow[] = Array.from({ length: n }, (_, i) => ({ id: `d${day}-${i}`, status: 'passed', recordedAt: at(day) }));
  return [tests, tests.map((t) => ({ id: t.id, status: 'passed', at: at(day) }))];
}
const base = { createdAt: at(4, 8), closed: false, tz: 'UTC' };

test('the finish date comes from the pace of testing, without estimates', () => {
  const [a, ea] = passedOn(4, 10);
  const [b, eb] = passedOn(5, 20);
  const p = progress([...a, ...b, ...untested(30)], [...ea, ...eb], { ...base, now: at(5, 18) });
  assert.deepEqual(p.points.map((x) => x.left), [60, 50, 30]);
  assert.equal(p.perDay, 15);
  assert.deepEqual(p.forecast, { state: 'on_track', date: '2027-01-07', daysNeeded: 2 });
  assert.equal(progress([...a, ...b, ...untested(30)], [...ea, ...eb], { ...base, now: at(5, 18), due: '2027-01-06' }).forecast.state, 'late');
});

test('a day that has only begun does not slow the forecast', () => {
  const [a, ea] = passedOn(4, 20);
  const [b, eb] = passedOn(5, 1);
  assert.equal(progress([...a, ...b, ...untested(19)], [...ea, ...eb], { ...base, now: at(5, 11) }).perDay, 20);
});

test('a run nobody works on is stalled and gets no made-up date', () => {
  const [a, ea] = passedOn(4, 30);
  const p = progress([...a, ...untested(10)], ea, { ...base, now: at(12) });
  assert.deepEqual(p.forecast, { state: 'stalled', date: null, daysNeeded: 1 });
  assert.equal(p.idleDays, 8);
});

test('rest days are learned, left out of the forecast, and do not make a run stalled', () => {
  const sundayToThursday = [3, 4, 5, 6, 7, 10, 11, 12, 13, 14].map((d) => localDay(at(d), 'UTC'));
  assert.deepEqual(restDays(sundayToThursday), [5, 6]);
  assert.deepEqual(restDays(sundayToThursday.slice(0, 5)), []);
  const [a, ea] = passedOn(7, 10); // a Thursday
  const p = progress([...a, ...untested(10)], ea, { ...base, now: at(10, 6), rest: [5, 6] });
  assert.equal(p.idleDays, 1);
  assert.deepEqual(p.forecast, { state: 'on_track', date: '2027-01-10', daysNeeded: 1 });
});

test('a run that is empty, not started, done or closed says so', () => {
  const now = at(6);
  assert.equal(progress([], [], { ...base, now }).forecast.state, 'empty');
  assert.equal(progress(untested(3), [], { ...base, now }).forecast.state, 'not_started');
  const [a, ea] = passedOn(5, 3);
  assert.deepEqual(progress(a, ea, { ...base, now: at(20) }).forecast, { state: 'done', date: '2027-01-05', daysNeeded: null });
  assert.equal(progress([...a, ...untested(1)], ea, { ...base, now: at(20), closed: true, closedAt: at(6) }).points.at(-1)!.day, '2027-01-06');
});

test('a test set back to retest is left again, and results without history still count', () => {
  const tests: TestNow[] = [{ id: 'a', status: 'retest', recordedAt: at(5) }, { id: 'b', status: 'failed', recordedAt: at(4) }];
  const p = progress(tests, [{ id: 'a', status: 'passed', at: at(4) }, { id: 'a', status: 'retest', at: at(5) }], { ...base, now: at(5, 20) });
  assert.deepEqual(p.points.map((x) => x.left), [2, 0, 1]);
});

test('rows of test data finish a test only together', () => {
  const p = progress(
    [{ id: 'a', status: 'untested', recordedAt: at(4) }], [{ id: 'a', status: 'passed', at: at(4), row: true }], { ...base, now: at(4, 20) },
  );
  assert.equal(p.left, 1);
  assert.equal(p.points.at(-1)!.left, 1);
});

test('the time left is what the tests took before', () => {
  const p = progress([{ ...untested(1)[0], takesMs: 60_000 }, ...untested(2, 1)], [], { ...base, now: at(4) });
  assert.deepEqual(p.effort, { ms: 60_000, known: 1, of: 3 });
});

test('a long run keeps its chart small, with the first and last day', () => {
  const p = progress(untested(5), [], { ...base, now: new Date(Date.UTC(2027, 11, 31)) });
  assert.equal(p.points.length, 90);
  assert.equal(p.points.at(-1)!.day, '2027-12-31');
});

test('days are those of the reader', () => {
  assert.equal(localDay(at(4, 20), 'Asia/Dhaka'), '2027-01-05');
  assert.equal(knownZone('Mars/Base'), 'UTC');
  const days = perDay([{ status: 'failed', at: at(4, 20) }, { status: 'untested', at: at(4) }], 'Asia/Dhaka', '2027-01-04', '2027-01-05');
  assert.deepEqual(days.map((d) => d.failed), [0, 1]);
});

test('test first: a fix nobody checked, then failures, each with its reason', () => {
  const past = (...s: Status[]) => s.map((status, i) => ({ status, at: at(20 - i) }));
  const one = { priority: 'medium', openBugs: [], fixedBugs: [] };
  const list = rank([
    { ...one, caseRef: 'WEB-TC-1', past: past('passed', 'passed') },
    { ...one, caseRef: 'WEB-TC-2', past: past('failed', 'passed') },
    { ...one, caseRef: 'WEB-TC-3', past: past('failed', 'passed'), fixedBugs: [{ ref: 'WEB-9', at: at(21) }] },
    { ...one, caseRef: 'WEB-TC-4', past: [] },
    { ...one, caseRef: 'WEB-TC-5', past: past('passed'), fixedBugs: [{ ref: 'WEB-8', at: at(2) }] },
    { ...one, caseRef: 'WEB-TC-6', past: past('passed', 'failed', 'passed', 'failed'), priority: 'critical' },
  ], at(22));
  assert.deepEqual(list.map((x) => x.caseRef.slice(-1)), ['3', '2', '6', '4', '1', '5']);
  assert.deepEqual(list[0].reasons, [{ kind: 'fixed', ref: 'WEB-9' }, { kind: 'failed_last' }]);
  assert.deepEqual(list[2].reasons, [{ kind: 'failures', failed: 2, of: 4 }, { kind: 'flaky', flips: 3 }, { kind: 'priority', priority: 'critical' }]);
  assert.deepEqual(list[4].reasons, []); // passes every time: nothing to say
  assert.deepEqual(list[5].reasons, []); // the fix was checked already
});

test('a rerun replaces the result before it, and other runs never hide a failure', () => {
  const runs = [
    { id: 'chrome', rerunOf: null, createdAt: at(4) }, { id: 'safari', rerunOf: null, createdAt: at(5) },
    { id: 'again', rerunOf: 'chrome', createdAt: at(6) }, { id: 'third', rerunOf: 'again', createdAt: at(7) },
  ];
  const t = (runId: string, caseId: string, status: Status) => ({ runId, caseId, status, recordedAt: at(7) });
  const { tests, replaced } = joinReruns([
    t('chrome', 'pay', 'failed'), t('safari', 'pay', 'failed'), t('again', 'pay', 'failed'), t('third', 'pay', 'passed'),
    t('chrome', 'login', 'failed'), t('again', 'login', 'untested'),
  ], runs);
  assert.equal(replaced, 3);
  assert.deepEqual(tests.map((x) => [x.runId, x.caseId, x.status]), [['third', 'pay', 'passed'], ['safari', 'pay', 'failed'], ['chrome', 'login', 'failed']]);
  // The failure still shows, and the test waits for its rerun.
  assert.equal(isLeft(tests[2]), true);
});
