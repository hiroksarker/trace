import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, type Entry, kindOf, seriesOf, type SprintInfo, sprintsBefore, sprintToPlanFrom, sprintToShow, type TeamInput, teamReport, withDefaults } from './report.js';

const sprint = (name: string, state: SprintInfo['state'], startsOn: string | null = null): SprintInfo => ({
  id: name, name, goal: '', goalOutcome: null, state, startsOn, endsOn: null, completedAt: null, createdAt: '2026-01-01T00:00:00.000Z',
});
let next = 1;
const entry = (points: number | null, more: Partial<Entry> = {}): Entry => ({
  ref: `WEB-${next++}`, title: 'x', type: 'story', state: 'To do', stage: 'todo', points, priority: 'medium', assignee: { id: 'sam', name: 'Sam' },
  due: null, components: [], outcome: 'open', kind: 'planned', committed: true, carriedTimes: 0, ...more,
});
const team = (more: Partial<TeamInput>): TeamInput => ({
  id: 't', name: 'Web', capacity: null, setAside: false, members: [], plan: null, entries: [], last: null, history: [], ...more,
});
const past = (...done: number[]) => done.map((completed, i) => ({ id: `p${i}`, name: `Sprint ${i}`, committed: 20, completed }));

test('the sprint before is the last finished one of the same series, when sprints run side by side', () => {
  const all = [
    sprint('Sprint 91', 'closed', '2026-11-18'), sprint('Sprint 92', 'closed', '2026-12-02'), sprint('Infra Sprint 40', 'closed', '2026-12-09'),
    sprint('Sprint 93', 'active', '2026-12-16'), sprint('Sprint 94', 'future'),
  ];
  assert.deepEqual(sprintsBefore(all[3], all).map((s) => s.name), ['Sprint 91', 'Sprint 92']);
  assert.deepEqual(sprintsBefore(all[1], all).map((s) => s.name), ['Sprint 91'], 'a finished sprint looks back from itself');
  assert.deepEqual(sprintsBefore(sprint('Launch', 'active', '2026-12-16'), all).length, 3, 'a new name falls back to every sprint');
  assert.equal(seriesOf('Infra Sprint 40'), 'infra sprint');
  assert.equal(sprintToShow(all)?.name, 'Sprint 93');
  assert.equal(sprintToShow([]), null);
});

test('planning ahead starts from the sprint still running', () => {
  const all = [
    sprint('Sprint 92', 'closed', '2026-12-02'), sprint('Sprint 93', 'active', '2026-12-16'), sprint('Infra Sprint 41', 'active', '2026-12-17'),
    sprint('Sprint 94', 'future'), sprint('Launch', 'future'), sprint('Infra Sprint 42', 'future'),
  ];
  const from = (i: number) => sprintToPlanFrom(all[i], all)?.name;
  assert.equal(from(3), 'Sprint 93');
  assert.equal(from(5), 'Infra Sprint 41');
  assert.equal(from(4), 'Infra Sprint 41', 'a new name takes the latest one running');
  assert.equal(from(1), 'Sprint 92', 'a running sprint starts from the finished one');
  assert.equal(sprintToPlanFrom(all[3], [all[0], all[2], all[3]])?.name, 'Sprint 92', "another team's running sprint is not this one's");
  const r = teamReport(team({
    capacity: 10, entries: [entry(4)], last: { id: 'a', name: 'Sprint 93', running: true, entries: [entry(5, { outcome: 'done' }), entry(8)] },
  }), DEFAULT_SETTINGS, 'future');
  assert.equal(r.last?.carried, 8);
  assert.deepEqual(r.highlights.map((h) => h.text), [
    "Sprint 93 still has 8 points open. What isn't finished carries over. With all of it, this plan is 2 points over capacity.",
  ]);
});

test('each item counts under one kind of work', () => {
  assert.equal(kindOf({ committed: true, carriedTimes: 1, productionBug: true }), 'carryover');
  assert.equal(kindOf({ committed: false, carriedTimes: 0, productionBug: true }), 'bug');
  assert.equal(kindOf({ committed: false, carriedTimes: 1, productionBug: false }), 'unplanned', 'an old ticket pulled in mid-sprint was not in the plan');
  assert.equal(kindOf({ committed: true, carriedTimes: 0, productionBug: false }), 'planned');
});

test('capacity less each kind of work is what remains, planned and finished', () => {
  const r = teamReport(team({
    capacity: 72, setAside: true,
    entries: [
      entry(3, { kind: 'carryover', outcome: 'done', carriedTimes: 1 }), entry(40), entry(8, { outcome: 'done' }),
      entry(16, { kind: 'unplanned', committed: false, outcome: 'done' }), entry(5, { outcome: 'removed' }),
    ],
  }), DEFAULT_SETTINGS, 'active');
  const row = Object.fromEntries(r.capacity.rows.map((x) => [x.id, x]));
  assert.equal(row.carryover.planned, 3);
  assert.equal(row.planned.planned, 53, 'what was taken out was still planned');
  assert.equal(row.bug.planned, 7, '10% of 72 held back');
  assert.equal(row.unplanned.planned, 14, '20% of 72 held back');
  assert.deepEqual(r.capacity.remaining, { planned: 72 - 3 - 53 - 7 - 14, actual: 72 - 27 });
  assert.equal(row.unplanned.over, true, '16 points came in and the target is 14.4');
  assert.equal(r.plan.points, 67, 'taken out, so not in the sprint now');
  assert.ok(r.highlights.some((h) => /5 points over the capacity of 72/.test(h.text)), JSON.stringify(r.highlights));
  assert.ok(r.highlights.some((h) => /Unplanned work takes 22%/.test(h.text)));
});

test("capacity is the sprint's own, else the team's, else its velocity", () => {
  const history = past(100, 10, 20, 21);
  assert.deepEqual(teamReport(team({ history }), DEFAULT_SETTINGS, 'future').capacity.points, 17, 'the last three');
  assert.equal(teamReport(team({ history }), DEFAULT_SETTINGS, 'future').capacity.source, 'velocity');
  assert.equal(teamReport(team({ history, capacity: 30 }), DEFAULT_SETTINGS, 'future').capacity.source, 'team');
  assert.equal(teamReport(team({ history, capacity: 30, plan: { capacity: 0, notes: '' } }), DEFAULT_SETTINGS, 'future').capacity.points, 0, 'everyone is away');
  const unsized = teamReport(team({ history: past(0, 0) }), DEFAULT_SETTINGS, 'future').capacity;
  assert.deepEqual([unsized.points, unsized.remaining.planned], [null, null], 'nobody sized the work, so there is no capacity to guess');
});

test('a sprint that has not started has no actual points', () => {
  const r = teamReport(team({ capacity: 10, entries: [entry(4)] }), DEFAULT_SETTINGS, 'future');
  assert.ok(r.capacity.rows.every((x) => x.actual === null));
  assert.deepEqual(r.capacity.remaining, { planned: 6, actual: null });
});

test('highlights name tickets that keep coming back, lack points or have nobody', () => {
  const back = entry(5, { carriedTimes: 2, kind: 'carryover' });
  const bare = entry(null, { assignee: null });
  const text = teamReport(team({ entries: [back, bare] }), DEFAULT_SETTINGS, 'active').highlights.map((h) => h.text).join('\n');
  assert.match(text, new RegExp(`1 ticket already carried over two or more times: ${back.ref}`));
  assert.match(text, new RegExp(`1 ticket has no story points.*${bare.ref}`));
  assert.match(text, new RegExp(`1 ticket has no assignee: ${bare.ref}`));
});

test('people are the members, then others with work, then unassigned', () => {
  const r = teamReport(team({ members: [{ id: 'ann', name: 'Ann' }], entries: [entry(2, { outcome: 'done' }), entry(9, { assignee: null })] }), DEFAULT_SETTINGS, 'active');
  assert.deepEqual(r.people.map((p) => [p.name, p.points, p.done]), [['Sam', 2, 2], ['Ann', 0, 0], ['Unassigned', 9, 0]]);
});

test('settings keep their order, and new sections join at the end', () => {
  const s = withDefaults({ sections: [{ id: 'plan', on: true }, { id: 'last', on: false }, { id: 'plan', on: false }], columns: ['due', 'status'] });
  assert.deepEqual(s.sections.slice(0, 2), [{ id: 'plan', on: true }, { id: 'last', on: false }]);
  assert.equal(s.sections.length, 7);
  assert.deepEqual(s.columns, ['status', 'due']);
  assert.equal(s.velocityWindow, 3);
});
