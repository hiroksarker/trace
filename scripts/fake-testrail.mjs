// A stand-in for TestRail's API (v2), for the smoke test, CI and screenshots.
// Serves one made-up project with two suites: "Regression" (300 cases, so paging is
// exercised) and "Smoke" (20), with 12 nightly Smoke runs over the last 12 days (the newest
// still in progress) and a test plan holding one Regression run. Sign in with
// qa@example.com and the key fake-testrail-key.
//   PORT=4040 node scripts/fake-testrail.mjs
// POST add_result/<test id> {"status_id":1} records a result, as TestRail does; POST /__reset undoes it.
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 4040);
const EMAIL = 'qa@example.com';
const KEY = 'fake-testrail-key';

const AREAS = ['Checkout', 'Menu', 'Payments', 'Kiosk', 'Reports', 'Loyalty'];
const sections = [];
const cases = [];
let sectionId = 1;
let caseId = 1;
for (const [suiteId, suiteName, count] of [[1, 'Regression', 300], [2, 'Smoke', 20]]) {
  const top = new Map();
  for (const area of AREAS) {
    const id = sectionId++;
    top.set(area, id);
    sections.push({ id, suite_id: suiteId, name: area, parent_id: null });
    sections.push({ id: sectionId++, suite_id: suiteId, name: 'Edge cases', parent_id: id });
  }
  for (let i = 1; i <= count; i++) {
    const area = AREAS[i % AREAS.length];
    const edge = i % 5 === 0;
    const id = caseId++;
    const separated = i % 3 !== 0;
    cases.push({
      id,
      suite_id: suiteId,
      section_id: top.get(area) + (edge ? 1 : 0),
      title: `${area}: ${edge ? 'handles a timeout' : ['guest pays by card', 'adds an item', 'sees the receipt', 'signs in with SSO'][i % 4]} #${i}`,
      type_id: [1, 2, 3][i % 3],
      priority_id: [1, 2, 3, 4][i % 4],
      refs: i % 10 === 0 ? `FJ-${1010 + (i % 40)}` : null,
      custom_preconds: i % 2 ? 'A table is open in the POS' : null,
      custom_steps_separated: separated
        ? [{ content: `Open ${area.toLowerCase()}`, expected: 'The screen loads' }, { content: 'Do the main action', expected: 'It works and is logged' }]
        : null,
      custom_steps: separated ? null : `1. Open ${area.toLowerCase()}\n2. Wait 30 seconds`,
      custom_expected: separated ? null : '1. The screen loads\n2. A retry message shows',
    });
  }
}

// Runs, their tests and results. Smoke case 3 fails in the last three nightlies (bug FJ-1012);
// every 7th case flips between passed and failed, after a retest; case 5 is "Passed with issues".
const day = 86_400;
const smoke = cases.filter((c) => c.suite_id === 2);
const regression = cases.filter((c) => c.suite_id === 1).slice(0, 60);
let runs;
let tests;
let results;
function seed() {
  const now = Math.floor(Date.now() / 1000);
  runs = [];
  tests = [];
  results = [];
  let resultId = 1;
  const outcome = (run, idx, last) => {
    if (last && idx % 2) return null; // still to do in the open run
    if (idx === 3 && run.n >= 10) return 5;
    if (idx === 5) return 6;
    if (idx % 7 === 0) return run.n % 2 ? 5 : 1;
    return 1;
  };
  const add = (run, list) => list.forEach((c, i) => {
    const idx = i + 1;
    const status = outcome(run, idx, run.open);
    const test = { id: run.id * 1000 + idx, case_id: c.id, run_id: run.id, status_id: status ?? 3, title: c.title };
    tests.push(test);
    if (status === null) return;
    const at = run.created_on + 600 + idx * 30;
    if (idx % 7 === 0) results.push({ id: resultId++, test_id: test.id, status_id: 4, created_on: at - 120, comment: 'Retest after a timeout', elapsed: '45s', defects: null });
    results.push({
      id: resultId++, test_id: test.id, status_id: status, created_on: at,
      comment: status === 5 ? (idx === 3 ? 'Expected total 12.50 but got 12.05' : 'Timed out waiting for the receipt') : null,
      elapsed: `${1 + (idx % 3)}m ${idx * 3}s`, defects: status === 5 && idx === 3 ? 'FJ-1012' : null,
    });
  });
  for (let n = 1; n <= 12; n++) {
    const created = now - (13 - n) * day + 3600;
    const run = { id: n, n, name: `Smoke - nightly ${n}`, suite_id: 2, milestone_id: n <= 6 ? 1 : 2, plan_id: null,
      is_completed: n < 12, created_on: created, completed_on: n < 12 ? created + 3 * 3600 : null, open: n === 12 };
    runs.push(run);
    add(run, smoke);
  }
  const reg = { id: 101, n: 1, name: 'Release 7.07 regression - Regression', suite_id: 1, milestone_id: 2, plan_id: 1,
    is_completed: true, created_on: now - 4 * day, completed_on: now - 3 * day, open: false };
  add(reg, regression);
  runs.push(reg);
}
seed();
const publicRun = ({ n, open, ...r }) => r;

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const paged = (res, name, list, q) => {
  const limit = Math.min(Number(q.get('limit') ?? 250), 250);
  const offset = Number(q.get('offset') ?? 0);
  const page = list.slice(offset, offset + limit);
  const more = offset + limit < list.length;
  send(res, 200, {
    offset, limit, size: page.length,
    _links: { next: more ? `/api/v2/${name}&limit=${limit}&offset=${offset + limit}` : null, prev: null },
    [name]: page,
  });
};

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const auth = Buffer.from((req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString();
  if (auth !== `${EMAIL}:${KEY}`) return send(res, 401, { error: 'Authentication failed: invalid or missing user/password or session cookie.' });
  // TestRail puts the route in the query string: /index.php?/api/v2/get_cases/1&suite_id=1&limit=250
  const [route, ...rest] = url.search.replace(/^\?/, '').split('&');
  const q = new URLSearchParams(rest.join('&'));
  const m = /^\/api\/v2\/(\w+)(?:\/(\d+))?$/.exec(route);
  if (url.pathname === '/__reset' && req.method === 'POST') {
    seed();
    return void res.writeHead(204).end();
  }
  if (url.pathname !== '/index.php' || !m) return send(res, 404, { error: 'Unknown method' });
  const [, method, id] = m;
  if (req.method === 'POST' && method === 'add_result') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const test = tests.find((t) => t.id === Number(id));
      if (!test) return send(res, 400, { error: 'Field :test_id is not a valid test.' });
      const b = JSON.parse(body || '{}');
      const r = { id: results.length + 1000, test_id: test.id, status_id: b.status_id ?? null, created_on: Math.floor(Date.now() / 1000),
        comment: b.comment ?? null, elapsed: b.elapsed ?? null, defects: b.defects ?? null };
      results.push(r);
      if (r.status_id) test.status_id = r.status_id;
      send(res, 200, r);
    });
    return;
  }
  switch (method) {
    case 'get_current_user':
      return send(res, 200, { id: 1, name: 'QA Bot', email: EMAIL });
    case 'get_projects':
      return paged(res, 'projects', [
        { id: 1, name: 'Food & Drink QA', suite_mode: 3, is_completed: false },
        { id: 2, name: 'Old project', suite_mode: 1, is_completed: true },
      ], q);
    case 'get_suites':
      return id === '1' ? send(res, 200, [{ id: 1, name: 'Regression' }, { id: 2, name: 'Smoke' }]) : send(res, 400, { error: 'Field :project_id is not a valid or accessible project.' });
    case 'get_sections':
      return paged(res, 'sections', sections.filter((s) => s.suite_id === Number(q.get('suite_id'))), q);
    case 'get_cases':
      if (id !== '1') return send(res, 400, { error: 'Field :project_id is not a valid or accessible project.' });
      return paged(res, 'cases', cases.filter((c) => c.suite_id === Number(q.get('suite_id'))), q);
    case 'get_case_types':
      return send(res, 200, [{ id: 1, name: 'Functional' }, { id: 2, name: 'Regression' }, { id: 3, name: 'Smoke & Sanity' }]);
    case 'get_priorities':
      return send(res, 200, [{ id: 1, name: 'Low' }, { id: 2, name: 'Medium' }, { id: 3, name: 'High' }, { id: 4, name: 'Critical' }]);
    case 'get_statuses':
      return send(res, 200, [
        { id: 1, name: 'passed', label: 'Passed' }, { id: 2, name: 'blocked', label: 'Blocked' }, { id: 3, name: 'untested', label: 'Untested' },
        { id: 4, name: 'retest', label: 'Retest' }, { id: 5, name: 'failed', label: 'Failed' }, { id: 6, name: 'passed_with_issues', label: 'Passed with issues' },
      ]);
    case 'get_milestones':
      return paged(res, 'milestones', [{ id: 1, name: 'Release 7.06' }, { id: 2, name: 'Release 7.07' }], q);
    case 'get_runs': {
      const after = Number(q.get('created_after') ?? 0);
      const suite = Number(q.get('suite_id') ?? 0);
      const list = runs.filter((r) => !r.plan_id && r.created_on >= after && (!suite || r.suite_id === suite)).sort((a, b) => b.created_on - a.created_on);
      return paged(res, 'runs', list.map(publicRun), q);
    }
    case 'get_plans':
      return paged(res, 'plans', [{ id: 1, name: 'Release 7.07 regression', created_on: runs.find((r) => r.id === 101).created_on }]
        .filter((p) => p.created_on >= Number(q.get('created_after') ?? 0)), q);
    case 'get_plan':
      return send(res, 200, { id: 1, name: 'Release 7.07 regression', entries: [{ id: 'e1', suite_id: 1, runs: runs.filter((r) => r.plan_id === 1).map(publicRun) }] });
    case 'get_tests':
      return paged(res, 'tests', tests.filter((t) => t.run_id === Number(id)), q);
    case 'get_results_for_run': {
      const ids = new Set(tests.filter((t) => t.run_id === Number(id)).map((t) => t.id));
      return paged(res, 'results', results.filter((r) => ids.has(r.test_id)).sort((a, b) => b.created_on - a.created_on), q);
    }
    default:
      return send(res, 400, { error: `Unknown method '${method}'` });
  }
}).listen(PORT, () => console.log(`fake TestRail on http://localhost:${PORT}`));
