import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../query/tql.js';
import { cleanDocs, cleanTests, cleanWork, pagesFor, planPrompt, type Known, type PlanContext } from './draft.js';
import { PAGE_INFO, planPage, type PageFacts } from './pages.js';
import { assess, DOC_KINDS, DOMAINS, FOCUS_AREAS, PROCESSES, tally, type Facts } from './pmbok.js';
import { engagementGap, mergeDetails, riskScore, statusProblem } from './records.js';
import { drift, earnedValue, elapsed, type Snapshot } from './value.js';

const EMPTY: Facts = {
  goal: false, epics: 0, epicsDated: 0, stories: 0, storiesWithCriteria: 0, items: 0, nested: 0, sized: 0, assigned: 0, done: 0, criteria: 0, criteriaTested: 0,
  worklogs: 0, people: 1, overloaded: 0, wipLimit: false, releases: 0, releasesDated: 0, releasesReleased: 0, releasesLate: 0, approvals: 0, signoffs: 0,
  sprints: 0, sprintsRunning: 0, sprintsReviewed: 0, retros: 0, cases: 0, runs: 0, recentRuns: 0, pages: 0, comments: 0, docs: {},
  risks: { total: 0, open: 0, analysed: 0, planned: 0, worked: 0, overdue: 0, reviewed: 0 }, changes: { total: 0, waiting: 0 },
  stakeholders: { total: 0, planned: 0, owned: 0, gap: 0, overdue: 0 }, suppliers: 0, lessons: { total: 0, applied: 0 }, decisions: 0,
  budget: { set: false, rate: false, planned: 0, actual: 0 }, baselines: 0,
};
const FULL: Facts = {
  goal: true, epics: 2, epicsDated: 2, stories: 5, storiesWithCriteria: 5, items: 12, nested: 10, sized: 10, assigned: 4, done: 6, criteria: 10, criteriaTested: 9,
  worklogs: 1, people: 4, overloaded: 0, wipLimit: true, releases: 2, releasesDated: 2, releasesReleased: 1, releasesLate: 0, approvals: 1, signoffs: 1,
  sprints: 3, sprintsRunning: 1, sprintsReviewed: 2, retros: 2, cases: 12, runs: 4, recentRuns: 2, pages: 9, comments: 1,
  docs: Object.fromEntries(DOC_KINDS.map((k) => [k, PAGE_INFO[k].title])),
  risks: { total: 3, open: 2, analysed: 3, planned: 2, worked: 1, overdue: 0, reviewed: 2 }, changes: { total: 1, waiting: 0 },
  stakeholders: { total: 3, planned: 3, owned: 3, gap: 0, overdue: 0 }, suppliers: 1, lessons: { total: 2, applied: 1 }, decisions: 1,
  budget: { set: true, rate: true, planned: 3, actual: 2 }, baselines: 1,
};

test("the guide's shape: seven domains, five focus areas and forty processes", () => {
  assert.equal(PROCESSES.length, 40);
  assert.equal(new Set(PROCESSES.map((p) => p.id)).size, 40);
  const per = (key: 'domain' | 'focus', names: readonly string[]) => names.map((n) => PROCESSES.filter((p) => p[key] === n).length);
  assert.deepEqual(per('domain', DOMAINS.map((d) => d.id)), [9, 6, 3, 4, 7, 5, 6]);
  assert.deepEqual(per('focus', FOCUS_AREAS), [2, 19, 8, 10, 1]);
});

test('an empty project has nothing done, and every gap says what to do', () => {
  const all = assess(EMPTY);
  assert.deepEqual(all.filter((p) => p.state !== 'missing').map((p) => p.id), []);
  for (const p of all) assert.ok(p.next.length && p.next.every((n) => n && !/undefined|NaN/.test(n)), p.id);
  assert.equal(tally(all).percent, 0);
});

test('a project that does everything is done, with evidence for each', () => {
  const all = assess(FULL);
  assert.deepEqual(all.filter((p) => p.state !== 'done').map((p) => `${p.id}: ${p.next}`), []);
  for (const p of all) assert.ok(p.have.length && p.have.every((h) => h && !/undefined|NaN/.test(h)), p.id);
  assert.equal(tally(all).percent, 100);
});

test('tailoring wins over the count, and a process left out does not lower the score', () => {
  const by = { set_by: 'ann@example.com', set_at: '2027-01-01' };
  const all = assess(EMPTY, [
    { process: 'sourcing', choice: 'not_needed', reason: 'We buy nothing', ...by }, { process: 'budget', choice: 'elsewhere', reason: 'Finance keeps it', ...by },
  ]);
  const state = (id: string) => all.find((p) => p.id === id)!;
  assert.equal(state('sourcing').state, 'not_needed');
  assert.deepEqual(state('sourcing').next, []);
  assert.equal(state('budget').tailoring?.reason, 'Finance keeps it');
  assert.deepEqual(tally([{ state: 'done' }, { state: 'partly' }, { state: 'not_needed' }, { state: 'missing' }]),
    { done: 1, partly: 1, missing: 1, leftOut: 1, total: 4, percent: 50 });
});

test('a waiting change, a late release and an overdue risk each reopen their process', () => {
  const next = (f: Partial<Facts>, id: string) => assess({ ...FULL, ...f }).find((p) => p.id === id)!.next;
  assert.deepEqual(next({ changes: { total: 2, waiting: 1 } }, 'changes'), ['Decide 1 waiting request']);
  assert.match(next({ releasesLate: 2 }, 'control_schedule')[0], /2 releases are past the date/);
  assert.match(next({ risks: { ...FULL.risks, overdue: 1 } }, 'monitor_risks')[0], /1 risk review is overdue/);
});

test('risks are scored out of 25', () => {
  assert.equal(riskScore({ probability: 3 }), null);
  assert.deepEqual(riskScore({ probability: 3, impact: 5 }), { score: 15, level: 'high' });
  assert.deepEqual(riskScore({ probability: 2, impact: 3 }), { score: 6, level: 'medium' });
  assert.deepEqual(riskScore({ probability: 1, impact: 5 }), { score: 5, level: 'low' });
});

test('register fields are checked by name and value, and an empty value clears one', () => {
  assert.deepEqual(mergeDetails('risk', { probability: 2, trigger: 'x' }, { impact: 4, trigger: '' }), { probability: 2, impact: 4 });
  assert.throws(() => mergeDetails('risk', {}, { probability: 6 }), /from 1 to 5/);
  assert.throws(() => mergeDetails('risk', {}, { probability: 2.5 }), /whole number/);
  assert.throws(() => mergeDetails('risk', {}, { nope: 1 }), /no field "nope"/);
  assert.throws(() => mergeDetails('risk', {}, { constructor: 'x' }), /no field "constructor"/);
  assert.throws(() => mergeDetails('risk', {}, { type: 'opportunity', strategy: 'avoid' }), /opportunity must be one of/);
  assert.throws(() => mergeDetails('change', {}, { costImpact: '100' }), /must be a number/);
});

test('a change request is answered, not edited, and only an approved one can be done', () => {
  assert.match(statusProblem('change', 'proposed', 'approved')!, /Approve or Reject/);
  assert.match(statusProblem('change', 'proposed', 'done')!, /only an approved/);
  assert.equal(statusProblem('change', 'approved', 'done'), null);
  assert.equal(statusProblem('risk', 'open', 'closed'), null);
  assert.match(statusProblem('risk', 'open', 'approved')!, /must be one of/);
});

test('a stakeholder is a gap when less supportive than needed', () => {
  assert.equal(engagementGap({ engagement: 'neutral', wanted: 'supportive' }), true);
  assert.equal(engagementGap({ engagement: 'leading', wanted: 'supportive' }), false);
  assert.equal(engagementGap({ wanted: 'supportive' }), false);
});

test('earned value: half the work for 60% of the money ends over budget', () => {
  const v = earnedValue({ budget: 100_000, actual: 60_000, complete: 0.5, startsOn: '2027-01-01', endsOn: '2027-01-10', today: '2027-01-04' });
  assert.equal(v.earned, 50_000);
  assert.equal(v.planned, 40_000);
  assert.equal(v.costIndex, 0.83);
  assert.equal(v.scheduleIndex, 1.25);
  assert.equal(v.forecast, 120_000);
  assert.equal(v.variance, -20_000);
  assert.equal(v.verdict, 'over');
});

test('earned value says so when there is nothing to compare', () => {
  const none = { actual: 0, complete: 0, startsOn: null, endsOn: null, today: '2027-01-04' };
  assert.equal(earnedValue({ ...none, budget: 0 }).verdict, 'no_budget');
  assert.equal(earnedValue({ ...none, budget: 100 }).verdict, 'not_started');
  const spent = earnedValue({ ...none, budget: 100, actual: 10 });
  assert.equal(spent.verdict, 'watch');
  assert.equal(spent.forecast, null);
  assert.ok(spent.reasons.length);
  assert.equal(elapsed('2027-01-01', '2027-01-10', '2026-12-01'), 0);
  assert.equal(elapsed('2027-01-01', '2027-01-10', '2027-03-01'), 1);
});

test('a baseline shows work added and dropped, dates moved and money changed', () => {
  const was: Snapshot = { items: [1, 2, 3], points: 8, releases: [{ id: 'a', name: '2.0', date: '2027-01-31' }], endsOn: '2027-02-01', budget: 100 };
  const now: Snapshot = { items: [2, 3, 4, 5], points: 10.5, releases: [{ id: 'a', name: '2.0', date: '2027-02-14' }, { id: 'b', name: '2.1', date: null }], endsOn: '2027-02-01', budget: 150 };
  assert.deepEqual(drift(was, now), {
    added: [4, 5], removed: [1], points: 2.5, dates: [{ name: '2.0', from: '2027-01-31', to: '2027-02-14' }], endsOn: null, budget: { from: 100, to: 150 },
  });
});

const PAGE: PageFacts = {
  key: 'WEB', name: 'Web shop', today: '2027-01-04', goal: { statement: 'Pay in a minute', measure: 'Median under 60s' }, epics: [{ ref: 'WEB-1', title: 'Checkout | cards' }],
  releases: [{ name: '2.0', date: null, released: false }], roles: [{ role: 'QA', people: 2 }], risks: [{ label: 'R-1', title: 'Bank is late', score: 16, response: 'Ask early' }],
  changes: { waiting: 1, approved: 0, rejected: 0 }, lessons: [], progress: { done: 1, total: 4, points: 0, pointsDone: 0 },
  quality: { cases: 3, criteria: 4, criteriaTested: 2, openBugs: 1, criticalBugs: 0 },
};

test('every plan page fills in, with searches that work and cells that hold', () => {
  for (const kind of DOC_KINDS) {
    const body = planPage(kind, PAGE);
    assert.doesNotMatch(body, /undefined|NaN|\[object|\{key\}/, kind);
    for (const [, query] of body.matchAll(/```tql\n([^\n]+)\n```/g)) compile(query, { userId: 'u' });
  }
  assert.match(planPage('charter', PAGE), /WEB-1 Checkout \\\| cards/);
  assert.match(planPage('charter', { ...PAGE, goal: null, epics: [], releases: [], risks: [] }), /No epics yet/);
});

const KNOWN: Known = { titles: ['Bank is late'], epics: ['WEB-1'], items: ['WEB-1', 'WEB-2'], risks: ['R-1'] };

test('drafted work is clamped, never repeats and points only at real epics', () => {
  const { drafts, questions } = cleanWork({
    risks: [
      { title: 'bank is LATE!', description: '', type: 'threat', probability: 3, impact: 3, strategy: 'avoid', response: '', trigger: '', why: '' },
      { title: 'Cards fail', description: 'd', type: 'threat', probability: 9, impact: 0, strategy: 'exploit', response: 'r', trigger: '', why: 'w' },
    ],
    stakeholders: [], assumptions: [],
    items: [
      { type: 'story', title: 'Retry', description: '', criteria: ['One', ' '], parent: 'web-1', why: '' },
      { type: 'task', title: 'Retry', description: '', criteria: [], parent: '', why: '' },
      { type: 'task', title: 'Alert', description: '', criteria: ['x'], parent: 'WEB-99', why: '' },
    ],
    questions: [' Who? ', ''],
  }, KNOWN);
  assert.equal(drafts.length, 3);
  assert.deepEqual(drafts[0].payload, { record: 'risk', title: 'Cards fail', description: 'd', details: { type: 'threat', probability: 5, impact: 1, response: 'r' }, why: 'w' });
  assert.deepEqual([drafts[1], drafts[2]].map((d) => d.kind === 'item' && [d.payload.parent, d.payload.criteria]), [['WEB-1', ['One']], [null, []]]);
  assert.deepEqual(questions, ['Who?']);
  // Whatever the model says, what is stored can be saved.
  for (const d of drafts) if (d.kind === 'record') mergeDetails(d.payload.record, {}, d.payload.details);
});

test('drafted tests need a result that is written down and point only at what exists', () => {
  const step = { action: 'Pay', expected: 'Charged once' };
  const c = (title: string, steps: { action: string; expected: string }[], risk = '', item = '') => ({ title, preconditions: '', steps, risk, item, priority: 'high' as const, why: '' });
  const { drafts } = cleanTests({ cases: [c('A', [step], 'r-1', 'WEB-2'), c('B', [{ action: 'Pay', expected: '' }]), c('C', [step], 'R-9', 'WEB-9')], questions: [] }, KNOWN);
  assert.deepEqual(drafts.map((d) => d.kind === 'case' && [d.payload.title, d.payload.risk, d.payload.item]), [['A', 'R-1', 'WEB-2'], ['C', null, null]]);
});

test('drafted pages are only the ones asked for', () => {
  const { drafts } = cleanDocs({ pages: [{ kind: 'charter', markdown: '## Why', why: '' }, { kind: 'charter', markdown: 'again', why: '' }, { kind: 'quality_plan', markdown: 'x', why: '' }], questions: [] }, ['charter']);
  assert.deepEqual(drafts.map((d) => d.kind === 'page' && d.payload.markdown), ['## Why']);
  assert.deepEqual(pagesFor(['initiate', 'plan_risk', 'identify_risks'], {}), ['charter', 'management_plan']);
  assert.deepEqual(pagesFor(undefined, { charter: 'x' }), ['management_plan', 'scope_statement']);
});

test('each prompt carries what its area needs', () => {
  const c: PlanContext = {
    key: 'WEB', name: 'Web shop', today: '2027-01-04', goal: null, epics: [], stories: [{ ref: 'WEB-2', title: 'Pay', status: 'todo', criteria: ['Charged once'], tests: 0 }], releases: [],
    records: [{ label: 'R-1', kind: 'risk', title: 'Bank is late', status: 'open' }, { label: 'S-1', kind: 'stakeholder', title: 'Dana Example', status: 'active' }], roles: [], retros: [], tests: ['Old test'], gaps: [{ id: 'x', name: 'Identify Risks', next: ['Add'] }], pages: ['charter'], notes: 'Go live in May',
  };
  assert.match(planPrompt('work', c), /Bank is late[\s\S]*Identify Risks: Add[\s\S]*Go live in May/);
  assert.match(planPrompt('docs', c), /pages_to_write>\n- charter/);
  assert.match(planPrompt('tests', c), /Old test/);
  assert.doesNotMatch(planPrompt('work', c), /Old test|pages_to_write/);
  for (const area of ['work', 'docs', 'tests'] as const) assert.doesNotMatch(planPrompt(area, c), /Dana/);
});
