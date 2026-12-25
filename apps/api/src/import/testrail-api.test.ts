import assert from 'node:assert/strict';
import { test } from 'node:test';
import { casePlan, defectKeys, elapsedMs, runPlan, sectionPath, TestRailClient, TestRailError, testrailSite, traceStatus } from './testrail-api.js';

test('only TestRail Cloud addresses, unless the server allows another host', () => {
  assert.equal(testrailSite('acme.testrail.io', ''), 'https://acme.testrail.io');
  assert.equal(testrailSite('https://acme.testrail.io/index.php?/dashboard', ''), 'https://acme.testrail.io');
  for (const bad of ['http://acme.testrail.io', 'https://169.254.169.254', 'https://testrail.io.evil.com', 'https://acme.testrail.io:8443', 'https://u:p@acme.testrail.io']) {
    assert.throws(() => testrailSite(bad, ''), TestRailError, bad);
  }
  // A TestRail Server under a path keeps the path.
  assert.equal(testrailSite('https://qa.example.com/testrail/', 'qa.example.com'), 'https://qa.example.com/testrail');
});

const look = {
  sections: new Map([
    [1, { id: 1, name: 'Checkout', parent_id: null }],
    [2, { id: 2, name: 'Gift cards', parent_id: 1 }],
  ]),
  types: new Map([[1, 'Functional']]),
  priorities: new Map([[4, 'Critical']]),
};

test('a section path walks up its parents and survives a loop', () => {
  assert.deepEqual(sectionPath(2, look.sections), ['Checkout', 'Gift cards']);
  const loop = new Map([[1, { id: 1, name: 'A', parent_id: 2 }], [2, { id: 2, name: 'B', parent_id: 1 }]]);
  assert.deepEqual(sectionPath(1, loop), ['B', 'A']);
  assert.deepEqual(sectionPath(null, loop), []);
});

test('API cases map like CSV rows: separated steps, text steps, tags and references', () => {
  const separated = casePlan({
    id: 42, title: 'Pay with a gift card', section_id: 2, type_id: 1, priority_id: 4, refs: 'pe-12, PE-13 junk',
    custom_preconds: 'A cart with one item',
    custom_steps_separated: [{ content: 'Enter the card', expected: 'Balance shows' }, { content: '', expected: '' }],
  }, { ...look, suite: 'Regression Suite' });
  assert.deepEqual(separated, {
    externalKey: 'C42',
    feature: 'Checkout > Gift cards',
    title: 'Pay with a gift card',
    preconditions: 'A cart with one item',
    steps: [{ action: 'Enter the card', expected: 'Balance shows' }],
    tags: ['testrail', 'suite:regression-suite', 'checkout/gift-cards', 'functional', 'critical'],
    references: ['PE-12', 'PE-13'],
  });
  const text = casePlan({
    id: 7, title: 'Timeout', section_id: null, custom_steps: '1. Open it\n2. Wait', custom_expected: '1. Loads\n2. Retry shows',
  }, look);
  assert.deepEqual(text.steps, [{ action: 'Open it', expected: 'Loads' }, { action: 'Wait', expected: 'Retry shows' }]);
  assert.deepEqual(text.tags, ['testrail']);
  const session = casePlan({ id: 8, title: 'Explore checkout', section_id: 1, custom_mission: 'Try odd carts', custom_goals: 'Find crashes' }, look);
  assert.deepEqual(session.steps, [{ action: 'Try odd carts', expected: 'Find crashes' }]);
});

test('the client follows TestRail pages and old plain-array answers', async () => {
  const seen: string[] = [];
  const fetcher = (async (url: string) => {
    seen.push(url);
    const offset = Number(/offset=(\d+)/.exec(url)?.[1] ?? 0);
    if (url.includes('get_sections')) return Response.json([{ id: 1, name: 'Old style', parent_id: null }]);
    const all = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, title: `Case ${i + 1}`, section_id: null }));
    const page = all.slice(offset, offset + 250);
    return Response.json({ offset, size: page.length, _links: { next: offset + 250 < 300 ? 'next' : null }, cases: page });
  }) as unknown as typeof fetch;
  const tr = new TestRailClient('https://acme.testrail.io', 'qa@example.com', 'k', fetcher);
  assert.equal((await tr.cases(1, 3, 1000)).length, 300);
  assert.ok(seen[0].startsWith('https://acme.testrail.io/index.php?/api/v2/get_cases/1&suite_id=3&limit=250&offset=0'));
  assert.equal((await tr.cases(1, 3, 260)).length, 260);
  const denied = new TestRailClient('https://acme.testrail.io', 'qa@example.com', 'k', (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch);
  await assert.rejects(denied.projects(), /TestRail refused/);
});

test('TestRail statuses become Trace statuses; custom ones go by name', () => {
  const custom = new Map([
    [6, { id: 6, name: 'passed_with_issues', label: 'Passed with issues' }],
    [7, { id: 7, name: 'not_applicable', label: 'N/A' }],
    [8, { id: 8, name: 'custom_status3', label: 'In review' }],
  ]);
  assert.deepEqual([1, 2, 3, 4, 5].map((id) => traceStatus(id, custom)), ['passed', 'blocked', 'untested', 'retest', 'failed']);
  assert.equal(traceStatus(6, custom), 'passed');
  assert.equal(traceStatus(7, custom), 'skipped');
  assert.equal(traceStatus(8, custom), 'untested');
  assert.equal(traceStatus(null, custom), 'untested');
  assert.equal(traceStatus(99, custom), 'untested');
});

test('elapsed times and defect keys', () => {
  assert.equal(elapsedMs('1h 2m 3s'), 3_723_000);
  assert.equal(elapsedMs('45s'), 45_000);
  assert.equal(elapsedMs('0.5m'), 30_000);
  assert.equal(elapsedMs(''), null);
  assert.equal(elapsedMs('soon'), null);
  assert.deepEqual(defectKeys('PE-12, pe-14 TR#3 PE-12'), ['PE-12', 'PE-14']);
  assert.deepEqual(defectKeys(null), []);
});

test('a run keeps the latest result per test and counts the attempts', () => {
  const day = 86_400;
  const run = { id: 12, name: 'Smoke - nightly', milestone_id: 2, is_completed: true, created_on: 10 * day, completed_on: 11 * day };
  const tests = [
    { id: 100, case_id: 5, status_id: 1 },
    { id: 101, case_id: 6, status_id: 5 },
    { id: 102, case_id: 7, status_id: 3 },
  ];
  const results = [
    { id: 2, test_id: 100, status_id: 1, created_on: 10 * day + 60, comment: ' fine ', elapsed: '1m 30s' },
    { id: 1, test_id: 100, status_id: 5, created_on: 10 * day + 30, defects: 'FJ-7' },
    { id: 3, test_id: 100, status_id: null, created_on: 10 * day + 90, comment: 'assigned to Sam' },
    { id: 4, test_id: 101, status_id: 4, created_on: 10 * day + 10 },
    { id: 5, test_id: 101, status_id: 5, created_on: 10 * day + 20, defects: 'FJ-1012, FJ-1013' },
  ];
  const plan = runPlan(run, tests, results, new Map(), new Map([[2, 'Release 7.07']]));
  assert.equal(plan.externalKey, 'R12');
  assert.equal(plan.milestone, 'Release 7.07');
  assert.equal(plan.createdAt, new Date(10 * day * 1000).toISOString());
  assert.equal(plan.completedAt, new Date(11 * day * 1000).toISOString());
  const [passed, failed, untested] = plan.results;
  // The comment without a status is not an attempt and does not hide the pass.
  assert.deepEqual(passed, {
    caseKey: 'C5', status: 'passed', message: 'fine', durationMs: 90_000,
    recordedAt: new Date((10 * day + 60) * 1000).toISOString(), defects: ['FJ-7'], attempts: 2,
  });
  assert.equal(failed.status, 'failed');
  assert.deepEqual(failed.defects, ['FJ-1012', 'FJ-1013']);
  assert.equal(failed.attempts, 2);
  // A test with no results keeps its own status and counts as one attempt.
  assert.deepEqual([untested.caseKey, untested.status, untested.recordedAt, untested.attempts], ['C7', 'untested', null, 1]);
  // An open run has no end, and no milestone means no release.
  const open = runPlan({ ...run, is_completed: false, milestone_id: null }, [], [], new Map(), new Map());
  assert.equal(open.completedAt, null);
  assert.equal(open.milestone, null);
});

test('plan runs come from each plan, filtered by date', async () => {
  const seen: string[] = [];
  const fetcher = (async (url: string) => {
    seen.push(url);
    if (url.includes('get_plans/')) return Response.json({ offset: 0, size: 1, _links: { next: null }, plans: [{ id: 9 }] });
    if (url.includes('get_plan/9')) return Response.json({ id: 9, entries: [{ runs: [{ id: 101, name: 'Regression', created_on: 5 }] }, { runs: [{ id: 102, name: 'Smoke', created_on: 6 }] }] });
    return Response.json({ offset: 0, size: 0, _links: { next: null }, runs: [] });
  }) as unknown as typeof fetch;
  const tr = new TestRailClient('https://acme.testrail.io', 'qa@example.com', 'k', fetcher);
  const runs = await tr.planRuns(1, 1000, 100);
  assert.deepEqual(runs.map((r) => [r.id, r.plan_id]), [[101, 9], [102, 9]]);
  assert.ok(seen[0].includes('get_plans/1&created_after=1000'));
  await tr.runs(1, 3, 1000, 100);
  assert.ok(seen.at(-1)!.includes('get_runs/1&suite_id=3&created_after=1000'));
});
