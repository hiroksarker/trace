import type { PlannedCase } from './mapping.js';

/**
 * Talks to TestRail's API (v2) with a person's email and API key, and turns its test
 * cases into the same planned cases a CSV export gives, so one importer serves both.
 */

export class TestRailError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

/**
 * Checks a TestRail address. TestRail Cloud (https://<name>.testrail.io, .testrail.net or
 * .testrail.com) is allowed; a self-hosted TestRail Server goes in TESTRAIL_EXTRA_HOSTS
 * (comma-separated host[:port]), so a saved address can't point the server at other hosts.
 */
export function testrailSite(raw: string, extraHosts = process.env.TESTRAIL_EXTRA_HOSTS ?? ''): string {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    throw new TestRailError('enter your TestRail address, such as https://acme.testrail.io', 400);
  }
  const extra = extraHosts.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  const cloud = url.protocol === 'https:' && /^[a-z0-9][a-z0-9-]*\.testrail\.(io|net|com)$/i.test(url.hostname) && !url.port;
  if (!cloud && !extra.includes(url.host.toLowerCase())) {
    throw new TestRailError(
      'Trace connects to TestRail Cloud, such as https://acme.testrail.io; for TestRail Server, add its host to TESTRAIL_EXTRA_HOSTS',
      400,
    );
  }
  if (url.username || url.password) throw new TestRailError('leave the user name out of the address', 400);
  // TestRail Server may live under a path, such as https://qa.example.com/testrail.
  const path = url.pathname.replace(/\/(index\.php.*)?$/i, '');
  return `${url.protocol}//${url.host}${path}`;
}

export interface TestRailProject {
  id: number;
  name: string;
  /** 1: one suite, 2: one suite plus baselines, 3: several suites. */
  suite_mode: number;
  is_completed?: boolean;
}

export interface TestRailSuite {
  id: number;
  name: string;
}

export interface TestRailCase {
  id: number;
  title: string;
  section_id: number | null;
  suite_id?: number;
  type_id?: number | null;
  priority_id?: number | null;
  refs?: string | null;
  custom_preconds?: string | null;
  custom_steps?: string | null;
  custom_expected?: string | null;
  custom_steps_separated?: { content?: string | null; expected?: string | null }[] | null;
  custom_mission?: string | null;
  custom_goals?: string | null;
}

interface Section {
  id: number;
  name: string;
  parent_id: number | null;
}

/** What a case needs besides itself: names for its section, type and priority. */
export interface CaseLookups {
  sections: Map<number, Section>;
  types: Map<number, string>;
  priorities: Map<number, string>;
  suite?: string;
}

const tag = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '-');

/** Splits "1. Do this\n2. Then that" into steps; one step when it isn't numbered. */
function numbered(text: string): string[] {
  const parts = text.split(/\r?\n(?=\s*\d+[.)]\s)/).map((p) => p.replace(/^\s*\d+[.)]\s*/, '').trim());
  return parts.filter(Boolean);
}

/** "Checkout > Payments > Gift cards" for a section, walking up its parents. */
export function sectionPath(id: number | null, sections: Map<number, Section>): string[] {
  const path: string[] = [];
  const seen = new Set<number>();
  for (let s = id === null ? undefined : sections.get(id); s && !seen.has(s.id); s = s.parent_id === null ? undefined : sections.get(s.parent_id)) {
    seen.add(s.id);
    path.unshift(s.name);
  }
  return path;
}

/** One TestRail case as a planned Trace test case; the key is TestRail's own "C123", as in a CSV export. */
export function casePlan(c: TestRailCase, look: CaseLookups): PlannedCase {
  let steps: PlannedCase['steps'] = [];
  if (c.custom_steps_separated?.length) {
    steps = c.custom_steps_separated
      .map((s) => ({ action: (s.content ?? '').trim(), expected: (s.expected ?? '').trim() }))
      .filter((s) => s.action || s.expected);
  } else if (c.custom_steps?.trim()) {
    const actions = numbered(c.custom_steps);
    const expected = numbered(c.custom_expected ?? '');
    steps = actions.length > 1
      ? actions.map((action, i) => ({ action, expected: expected[i] ?? '' }))
      : [{ action: c.custom_steps.trim(), expected: (c.custom_expected ?? '').trim() }];
  } else if (c.custom_mission?.trim()) {
    // Exploratory sessions have a mission and goals instead of steps.
    steps = [{ action: c.custom_mission.trim(), expected: (c.custom_goals ?? '').trim() }];
  }
  const path = sectionPath(c.section_id, look.sections);
  const type = c.type_id == null ? '' : (look.types.get(c.type_id) ?? '');
  const priority = c.priority_id == null ? '' : (look.priorities.get(c.priority_id) ?? '');
  return {
    externalKey: `C${c.id}`,
    title: (c.title ?? '').trim().slice(0, 300) || `C${c.id}`,
    preconditions: (c.custom_preconds ?? '').trim(),
    steps,
    feature: path.join(' > '),
    tags: [
      'testrail',
      ...(look.suite ? [`suite:${tag(look.suite)}`] : []),
      ...(path.length ? [path.map(tag).join('/')] : []),
      ...[type, priority].filter(Boolean).map(tag),
    ],
    references: (c.refs ?? '')
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^[A-Z][A-Z0-9]*-\d+$/.test(s)),
  };
}

type Fetch = typeof fetch;

export interface TestRailRun {
  id: number;
  name: string;
  suite_id?: number | null;
  milestone_id?: number | null;
  plan_id?: number | null;
  is_completed?: boolean;
  /** Unix seconds. */
  created_on: number;
  completed_on?: number | null;
}

export interface TestRailTest {
  id: number;
  case_id: number;
  status_id: number;
}

export interface TestRailResult {
  id: number;
  test_id: number;
  status_id: number | null;
  created_on: number;
  comment?: string | null;
  /** Such as "1m 30s". */
  elapsed?: string | null;
  /** Bug keys, such as "PE-12, PE-14". */
  defects?: string | null;
  version?: string | null;
}

export interface TestRailStatus {
  id: number;
  name: string;
  label?: string;
}

export type TraceStatus = 'untested' | 'passed' | 'failed' | 'blocked' | 'retest' | 'skipped';

/** A run as Trace keeps it; each result is the latest TestRail had for that test. */
export interface PlannedRun {
  /** "R12", as TestRail shows run ids. */
  externalKey: string;
  name: string;
  milestone: string | null;
  createdAt: string;
  completedAt: string | null;
  results: {
    /** "C123": the case, as the case import keyed it. */
    caseKey: string;
    status: TraceStatus;
    message: string | null;
    durationMs: number | null;
    recordedAt: string | null;
    defects: string[];
    attempts: number;
  }[];
}

/**
 * TestRail's status as one of Trace's. The built-in ids are fixed (1 passed, 2 blocked,
 * 3 untested, 4 retest, 5 failed); custom statuses go by their name.
 */
export function traceStatus(id: number | null | undefined, statuses: Map<number, TestRailStatus>): TraceStatus {
  const fixed: Record<number, TraceStatus> = { 1: 'passed', 2: 'blocked', 3: 'untested', 4: 'retest', 5: 'failed' };
  if (id == null) return 'untested';
  if (fixed[id]) return fixed[id];
  const s = statuses.get(id);
  const name = `${s?.name ?? ''} ${s?.label ?? ''}`.toLowerCase();
  if (/pass|ok\b|success/.test(name)) return 'passed';
  if (/fail|bug|broken/.test(name)) return 'failed';
  if (/block/.test(name)) return 'blocked';
  if (/skip|n\/a|not applicable|won.?t/.test(name)) return 'skipped';
  return 'untested';
}

/** "1h 2m 3s" -> 3723000; nothing or nonsense -> null. */
export function elapsedMs(elapsed: string | null | undefined): number | null {
  if (!elapsed) return null;
  let ms = 0;
  let found = false;
  for (const [, n, unit] of elapsed.matchAll(/(\d+(?:\.\d+)?)\s*(h|m|s)\b/gi)) {
    found = true;
    ms += Number(n) * { h: 3_600_000, m: 60_000, s: 1000 }[unit.toLowerCase() as 'h' | 'm' | 's'];
  }
  return found ? Math.round(ms) : null;
}

/** "PE-12, pe-14 TR#3" -> ["PE-12", "PE-14"]: the Jira-style keys among a result's defects. */
export function defectKeys(defects: string | null | undefined): string[] {
  return [...new Set([...(defects ?? '').toUpperCase().matchAll(/\b[A-Z][A-Z0-9_]+-\d+\b/g)].map((m) => m[0]))];
}

const iso = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000).toISOString() : null);

/** One TestRail run, its tests and their results, as a planned Trace run. */
export function runPlan(
  run: TestRailRun, tests: TestRailTest[], results: TestRailResult[], statuses: Map<number, TestRailStatus>,
  milestones: Map<number, string>,
): PlannedRun {
  const byTest = new Map<number, TestRailResult[]>();
  for (const r of results) {
    // A result with no status is a comment or an assignment, not an outcome.
    if (r.status_id == null) continue;
    byTest.set(r.test_id, [...(byTest.get(r.test_id) ?? []), r]);
  }
  return {
    externalKey: `R${run.id}`,
    name: run.name,
    milestone: run.milestone_id ? (milestones.get(run.milestone_id) ?? null) : null,
    createdAt: iso(run.created_on)!,
    completedAt: run.is_completed ? iso(run.completed_on) : null,
    results: tests.map((t) => {
      const all = (byTest.get(t.id) ?? []).sort((a, b) => a.created_on - b.created_on || a.id - b.id);
      const last = all.at(-1);
      return {
        caseKey: `C${t.case_id}`,
        status: traceStatus(last?.status_id ?? t.status_id, statuses),
        message: last?.comment?.trim() || null,
        durationMs: elapsedMs(last?.elapsed),
        recordedAt: iso(last?.created_on),
        defects: defectKeys(all.map((r) => r.defects ?? '').join(',')),
        attempts: Math.max(1, all.length),
      };
    }),
  };
}

export class TestRailClient {
  constructor(
    private readonly site: string,
    private readonly email: string,
    private readonly key: string,
    private readonly fetcher: Fetch = fetch,
  ) {}

  private async get(endpoint: string): Promise<any> {
    // TestRail's routes live in the query string: index.php?/api/v2/get_cases/1&suite_id=2
    const url = `${this.site}/index.php?/api/v2/${endpoint}`;
    let res: Response;
    try {
      res = await this.fetcher(url, {
        headers: {
          authorization: `Basic ${Buffer.from(`${this.email}:${this.key}`).toString('base64')}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new TestRailError(`could not reach ${this.site}`);
    }
    if (res.status === 401) {
      throw new TestRailError('TestRail refused the email and API key; check them, and that the API is on (Administration > Site Settings > API)', 400);
    }
    if (res.status === 429) throw new TestRailError('TestRail is rate limiting; try again in a minute', 503);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const why = typeof body.error === 'string' ? body.error : '';
      throw new TestRailError(why ? `TestRail says: ${why}`.slice(0, 300) : `TestRail answered ${res.status}`, res.status === 400 || res.status === 403 ? 400 : 502);
    }
    return res.json();
  }

  /**
   * Every row of a list endpoint. TestRail 6.7+ pages them as `{ offset, size, _links, <name>: [...] }`
   * (250 at a time); older versions return a plain array.
   */
  private async all<T>(endpoint: string, name: string, cap = 100_000): Promise<T[]> {
    const rows: T[] = [];
    for (let offset = 0; rows.length < cap; ) {
      const page = await this.get(`${endpoint}&limit=250&offset=${offset}`);
      if (Array.isArray(page)) return [...rows, ...page].slice(0, cap);
      const list: T[] = page[name] ?? [];
      rows.push(...list);
      if (!page._links?.next || !list.length) break;
      offset += list.length;
    }
    return rows.slice(0, cap);
  }

  /** The account the key belongs to, to check a connection. */
  async me(): Promise<{ name: string }> {
    try {
      const user = await this.get('get_current_user');
      return { name: user.name ?? this.email };
    } catch (err) {
      // get_current_user arrived in TestRail 6.6; on older servers, any read proves the key works.
      if (!(err instanceof TestRailError) || err.message.startsWith('TestRail refused')) throw err;
      await this.get('get_projects');
      return { name: this.email };
    }
  }

  async projects(): Promise<TestRailProject[]> {
    return this.all<TestRailProject>('get_projects', 'projects');
  }

  async suites(projectId: number): Promise<TestRailSuite[]> {
    const suites = await this.get(`get_suites/${projectId}`);
    return Array.isArray(suites) ? suites : (suites.suites ?? []);
  }

  async lookups(projectId: number, suiteId: number): Promise<Omit<CaseLookups, 'suite'>> {
    const [sections, types, priorities] = await Promise.all([
      this.all<Section>(`get_sections/${projectId}&suite_id=${suiteId}`, 'sections'),
      this.get('get_case_types') as Promise<{ id: number; name: string }[]>,
      this.get('get_priorities') as Promise<{ id: number; name: string }[]>,
    ]);
    return {
      sections: new Map(sections.map((s) => [s.id, s])),
      types: new Map((types ?? []).map((t) => [t.id, t.name])),
      priorities: new Map((priorities ?? []).map((p) => [p.id, p.name])),
    };
  }

  async cases(projectId: number, suiteId: number, cap: number): Promise<TestRailCase[]> {
    return this.all<TestRailCase>(`get_cases/${projectId}&suite_id=${suiteId}`, 'cases', cap);
  }

  /** Runs outside test plans, newest first; `createdAfter` is unix seconds. */
  async runs(projectId: number, suiteId: number | undefined, createdAfter: number | undefined, cap: number): Promise<TestRailRun[]> {
    const filter = `${suiteId ? `&suite_id=${suiteId}` : ''}${createdAfter ? `&created_after=${createdAfter}` : ''}`;
    return this.all<TestRailRun>(`get_runs/${projectId}${filter}`, 'runs', cap);
  }

  /** The runs inside test plans, which get_runs leaves out. */
  async planRuns(projectId: number, createdAfter: number | undefined, cap: number): Promise<TestRailRun[]> {
    const plans = await this.all<{ id: number }>(`get_plans/${projectId}${createdAfter ? `&created_after=${createdAfter}` : ''}`, 'plans', cap);
    const runs: TestRailRun[] = [];
    for (const p of plans) {
      const plan = await this.get(`get_plan/${p.id}`);
      for (const entry of plan.entries ?? []) runs.push(...(entry.runs ?? []).map((r: TestRailRun) => ({ ...r, plan_id: p.id })));
      if (runs.length >= cap) break;
    }
    return runs;
  }

  async tests(runId: number): Promise<TestRailTest[]> {
    return this.all<TestRailTest>(`get_tests/${runId}`, 'tests');
  }

  async results(runId: number): Promise<TestRailResult[]> {
    return this.all<TestRailResult>(`get_results_for_run/${runId}`, 'results');
  }

  async statuses(): Promise<Map<number, TestRailStatus>> {
    const list = (await this.get('get_statuses')) as TestRailStatus[];
    return new Map((list ?? []).map((s) => [s.id, s]));
  }

  async milestones(projectId: number): Promise<Map<number, string>> {
    const list = await this.all<{ id: number; name: string }>(`get_milestones/${projectId}`, 'milestones');
    return new Map(list.map((m) => [m.id, m.name]));
  }
}
