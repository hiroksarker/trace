import { BadRequestException } from '@nestjs/common';
import type { Queryable } from '../db/db.service.js';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { projectByKey } from '../projects/projects.service.js';

/**
 * The test management side of a project, laid out as TestRail lays it out:
 * an overview, each tester's todo list, milestones, and reports. These only
 * read; runs and results are written by TestingService.
 */

/** Result counts of one run, by TestRail status. */
const RUN_COUNTS = `
  count(r.id)::int AS total,
  count(r.id) FILTER (WHERE r.status = 'passed')::int AS passed,
  count(r.id) FILTER (WHERE r.status = 'blocked')::int AS blocked,
  count(r.id) FILTER (WHERE r.status = 'retest')::int AS retest,
  count(r.id) FILTER (WHERE r.status = 'failed')::int AS failed,
  count(r.id) FILTER (WHERE r.status = 'skipped')::int AS skipped,
  count(r.id) FILTER (WHERE r.status = 'untested')::int AS untested`;

/**
 * A run is open until someone closes it. Pipeline and browser runs finish on
 * their own, so they count as completed once they have finished.
 */
export const OPEN = `(tr.closed_by IS NULL AND (tr.source IN ('manual', 'testrail') OR tr.completed_at IS NULL))`;

export interface RunRow {
  ref: string;
  name: string;
  source: string;
  open: boolean;
  milestone: string | null;
  created_at: string;
  plan: string | null;
  total: number;
  passed: number;
  blocked: number;
  retest: number;
  failed: number;
  skipped: number;
  untested: number;
}

export async function runRows(db: Queryable, projectId: string, key: string, where: string, params: unknown[], limit: number): Promise<RunRow[]> {
  const { rows } = await db.query(
    `SELECT tr.number, tr.name, tr.source, ${OPEN} AS open, rel.name AS milestone, tr.created_at, tp.number AS plan_number,
       tr.created_by, ${RUN_COUNTS}
     FROM test_runs tr
     LEFT JOIN test_results r ON r.run_id = tr.id
     LEFT JOIN releases rel ON rel.id = tr.release_id
     LEFT JOIN run_plans tp ON tp.id = tr.plan_id
     WHERE tr.project_id = $1 ${where}
     GROUP BY tr.id, rel.name, tp.number ORDER BY tr.created_at DESC, tr.number DESC LIMIT ${limit}`,
    [projectId, ...params],
  );
  return rows.map(({ number, plan_number, ...r }) => ({
    ref: formatRef('run', key, number), ...r, plan: plan_number ? formatRef('plan', key, plan_number) : null,
  }));
}

export const sum = (runs: RunRow[]) => {
  const t = { total: 0, passed: 0, blocked: 0, retest: 0, failed: 0, skipped: 0, untested: 0 };
  for (const r of runs) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += r[k];
  return t;
};

/** The project's test dashboard: totals, open runs, milestones, the last two weeks of results and recent activity. */
export async function overview(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows: totals } = await db.query(
    `SELECT
       (SELECT count(*)::int FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL) AS cases,
       (SELECT count(*)::int FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL AND automation_key IS NOT NULL) AS automated,
       (SELECT count(DISTINCT feature)::int FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL AND feature <> '') AS features,
       (SELECT count(*)::int FROM test_runs tr WHERE tr.project_id = $1 AND ${OPEN}) AS open_runs,
       (SELECT count(*)::int FROM test_runs tr WHERE tr.project_id = $1 AND NOT ${OPEN}) AS completed_runs`,
    [project.id],
  );
  const open = await runRows(db, project.id, project.key, `AND ${OPEN}`, [], 20);
  const completed = await runRows(db, project.id, project.key, `AND NOT ${OPEN}`, [], 5);
  // Results recorded on each of the last 14 days, as TestRail's activity chart.
  const { rows: days } = await db.query(
    `SELECT to_char(d, 'YYYY-MM-DD') AS day,
       count(r.id) FILTER (WHERE r.status = 'passed')::int AS passed,
       count(r.id) FILTER (WHERE r.status = 'blocked')::int AS blocked,
       count(r.id) FILTER (WHERE r.status = 'retest')::int AS retest,
       count(r.id) FILTER (WHERE r.status = 'failed')::int AS failed
     FROM generate_series(current_date - 13, current_date, interval '1 day') d
     LEFT JOIN (test_results r JOIN test_runs tr ON tr.id = r.run_id AND tr.project_id = $1)
       ON r.recorded_at::date = d::date AND r.status IN ('passed', 'blocked', 'retest', 'failed')
     GROUP BY d ORDER BY d`,
    [project.id],
  );
  const { rows: recent } = await db.query(
    `SELECT r.status, r.recorded_by, r.recorded_at, r.message, t.number AS case_number, t.title, tr.number AS run_number, tr.name AS run_name
     FROM test_results r JOIN test_runs tr ON tr.id = r.run_id JOIN test_cases t ON t.id = r.test_case_id
     WHERE tr.project_id = $1 AND r.status <> 'untested'
     ORDER BY r.recorded_at DESC LIMIT 12`,
    [project.id],
  );
  return {
    totals: totals[0],
    openRuns: open,
    completedRuns: completed,
    milestones: (await milestones(db, ctx, key)).filter((m) => m.status !== 'released').slice(0, 5),
    activity: days,
    recent: recent.map((r) => ({
      status: r.status, by: r.recorded_by, at: r.recorded_at, message: r.message, title: r.title,
      caseRef: formatRef('case', project.key, r.case_number), runRef: formatRef('run', project.key, r.run_number), runName: r.run_name,
    })),
  };
}

/** Releases as TestRail milestones, each with the runs that test it and their combined progress. */
export async function milestones(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows } = await db.query(
    `SELECT id, name, target_date, status FROM releases WHERE project_id = $1
     ORDER BY status = 'released', target_date NULLS LAST, name`,
    [project.id],
  );
  const runs = await runRows(db, project.id, project.key, 'AND tr.release_id IS NOT NULL', [], 500);
  const { rows: runMilestones } = await db.query(
    'SELECT number, release_id FROM test_runs WHERE project_id = $1 AND release_id IS NOT NULL',
    [project.id],
  );
  const byRef = new Map(runMilestones.map((r) => [formatRef('run', project.key, r.number), r.release_id as string]));
  return rows.map((m) => {
    const mine = runs.filter((r) => byRef.get(r.ref) === m.id);
    return {
      id: m.id, name: m.name, target_date: m.target_date, status: m.status,
      openRuns: mine.filter((r) => r.open).length,
      completedRuns: mine.filter((r) => !r.open).length,
      ...sum(mine),
      runs: mine,
    };
  });
}

/** Test runs split into open and completed, as TestRail's "Test Runs & Results". */
export async function runList(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  return {
    open: await runRows(db, project.id, project.key, `AND ${OPEN}`, [], 200),
    completed: await runRows(db, project.id, project.key, `AND NOT ${OPEN}`, [], 100),
  };
}

/** Tests assigned to people in open runs that still need a result, as TestRail's Todo. */
export async function todo(db: Queryable, ctx: RequestContext, key: string, userId?: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  if (userId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    throw new BadRequestException('user must be a member id');
  }
  const who = userId || ctx.userId;
  const { rows: people } = await db.query(
    `SELECT u.id, u.name, u.email,
       count(r.id) FILTER (WHERE r.status = 'untested')::int AS untested,
       count(r.id) FILTER (WHERE r.status = 'retest')::int AS retest
     FROM test_results r JOIN test_runs tr ON tr.id = r.run_id JOIN users u ON u.id = r.assigned_to
     WHERE tr.project_id = $1 AND ${OPEN} AND r.status IN ('untested', 'retest')
     GROUP BY u.id ORDER BY count(r.id) DESC, u.name`,
    [project.id],
  );
  const { rows: unassigned } = await db.query(
    `SELECT count(r.id)::int AS n FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
     WHERE tr.project_id = $1 AND ${OPEN} AND r.assigned_to IS NULL AND r.status IN ('untested', 'retest')`,
    [project.id],
  );
  const { rows: tests } = await db.query(
    `SELECT t.number AS case_number, t.title, t.feature, r.status, tr.number AS run_number, tr.name AS run_name
     FROM test_results r JOIN test_runs tr ON tr.id = r.run_id JOIN test_cases t ON t.id = r.test_case_id
     WHERE tr.project_id = $1 AND ${OPEN} AND r.assigned_to = $2 AND r.status IN ('untested', 'retest')
     ORDER BY tr.created_at, r.status = 'untested', t.feature, t.number`,
    [project.id, who],
  );
  return {
    userId: who,
    people,
    unassigned: unassigned[0].n,
    tests: tests.map((t) => ({
      caseRef: formatRef('case', project.key, t.case_number), title: t.title, feature: t.feature, status: t.status,
      runRef: formatRef('run', project.key, t.run_number), runName: t.run_name,
    })),
  };
}

/** Checks that a user is a member of the caller's workspace, for assigning tests. */
export async function memberOf(db: Queryable, ctx: RequestContext, userId: string) {
  const { rows } = await db.query('SELECT id, name FROM users WHERE id = $1 AND workspace_id = $2', [userId, ctx.workspaceId]);
  if (!rows[0]) throw new BadRequestException('that person is not in this workspace');
  return rows[0] as { id: string; name: string };
}

/**
 * Reports: the latest status of each case grouped by feature, which stories
 * and epics have no tests, and the bugs found while testing.
 */
export async function reports(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows: latest } = await db.query(
    `SELECT tc.feature,
       coalesce((SELECT r.status FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
                 WHERE r.test_case_id = tc.id AND r.status <> 'untested'
                 ORDER BY r.recorded_at DESC, tr.number DESC LIMIT 1), 'untested') AS status
     FROM test_cases tc WHERE tc.project_id = $1 AND tc.deleted_at IS NULL`,
    [project.id],
  );
  const features = new Map<string, Record<string, number>>();
  for (const r of latest) {
    const top = (r.feature as string).split(' > ')[0] || '';
    const f = features.get(top) ?? { total: 0, passed: 0, blocked: 0, retest: 0, failed: 0, skipped: 0, untested: 0 };
    f.total++;
    f[r.status] = (f[r.status] ?? 0) + 1;
    features.set(top, f);
  }
  const byFeature = [...features.entries()]
    .map(([feature, counts]) => ({ feature, ...counts }))
    .sort((a, b) => (a.feature === '' ? 1 : b.feature === '' ? -1 : a.feature.localeCompare(b.feature)));

  // A ticket counts as tested when a case is mapped to it, to a ticket under it, or covers its acceptance criteria.
  // Counted in the database and only the first 50 untested sent back: a big project has tens of
  // thousands of tickets, and NOT EXISTS keeps the lookup an anti-join rather than a scan per ticket.
  const { rows: untested } = await db.query(
    `WITH RECURSIVE tested AS (
       SELECT ci.work_item_id AS id FROM case_items ci JOIN work_items w ON w.id = ci.work_item_id WHERE w.project_id = $1
       UNION
       SELECT c.work_item_id FROM criterion_coverage cc JOIN acceptance_criteria c ON c.id = cc.criterion_id
         JOIN work_items w ON w.id = c.work_item_id WHERE w.project_id = $1
     ),
     up AS (
       SELECT id FROM tested
       UNION
       SELECT w.parent_id FROM work_items w JOIN up ON up.id = w.id WHERE w.parent_id IS NOT NULL
     )
     SELECT w.number, w.type, w.title, w.status, count(*) OVER ()::int AS total
     FROM work_items w WHERE w.project_id = $1 AND w.type <> 'bug' AND NOT EXISTS (SELECT 1 FROM up WHERE up.id = w.id)
     ORDER BY w.number LIMIT 50`,
    [project.id],
  );
  const { rows: counted } = await db.query(
    `SELECT count(*)::int AS n FROM work_items w WHERE w.project_id = $1 AND w.type <> 'bug'`,
    [project.id],
  );
  const itemCount: number = counted[0].n;
  const untestedCount: number = untested[0]?.total ?? 0;
  const { rows: defects } = await db.query(
    `SELECT w.number, w.title, w.status, w.severity, t.number AS case_number, tr.number AS run_number
     FROM work_items w JOIN test_results r ON r.id = w.found_in_result_id
     JOIN test_cases t ON t.id = r.test_case_id JOIN test_runs tr ON tr.id = r.run_id
     WHERE w.project_id = $1 ORDER BY w.number DESC LIMIT 50`,
    [project.id],
  );
  // Traceability, as Zephyr's report: each ticket, the tests linked to it, their latest result, and bugs those tests found.
  const { rows: trace } = await db.query(
    `WITH links AS (
       SELECT ci.work_item_id AS item_id, ci.test_case_id FROM case_items ci JOIN work_items w ON w.id = ci.work_item_id
       WHERE w.project_id = $1
       UNION
       SELECT c.work_item_id, cc.test_case_id FROM criterion_coverage cc JOIN acceptance_criteria c ON c.id = cc.criterion_id
         JOIN work_items w ON w.id = c.work_item_id WHERE w.project_id = $1
     ),
     -- The bugs each linked case found, gathered once rather than looked up row by row.
     found AS (
       SELECT r.test_case_id, json_agg(json_build_object('number', b.number, 'status', b.status) ORDER BY b.number) AS bugs
       FROM work_items b JOIN test_results r ON r.id = b.found_in_result_id
       WHERE r.test_case_id IN (SELECT test_case_id FROM links) GROUP BY r.test_case_id
     )
     SELECT w.number, w.type, w.title, w.status, tc.number AS case_number, tc.title AS case_title,
       coalesce((SELECT r.status FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
                 WHERE r.test_case_id = tc.id AND r.status <> 'untested'
                 ORDER BY r.recorded_at DESC, tr.number DESC LIMIT 1), 'untested') AS case_status,
       coalesce(f.bugs, '[]') AS bugs
     FROM links l JOIN work_items w ON w.id = l.item_id JOIN test_cases tc ON tc.id = l.test_case_id
     LEFT JOIN found f ON f.test_case_id = tc.id
     ORDER BY w.number, tc.number`,
    [project.id],
  );
  const traceMap = new Map<number, any>();
  for (const t of trace) {
    const row = traceMap.get(t.number) ?? {
      ref: formatRef('item', project.key, t.number), type: t.type, title: t.title, status: t.status, tests: [], bugs: [] as any[],
    };
    row.tests.push({ ref: formatRef('case', project.key, t.case_number), title: t.case_title, status: t.case_status });
    for (const b of t.bugs as { number: number; status: string }[]) {
      const ref = formatRef('item', project.key, b.number);
      if (!row.bugs.some((x: any) => x.ref === ref)) row.bugs.push({ ref, status: b.status });
    }
    traceMap.set(t.number, row);
  }
  const recentRuns = (await runRows(db, project.id, project.key, '', [], 10)).reverse();
  return {
    byFeature,
    coverage: {
      items: itemCount,
      tested: itemCount - untestedCount,
      untested: untested.map((i) => ({
        ref: formatRef('item', project.key, i.number), type: i.type, title: i.title, status: i.status,
      })),
    },
    defects: defects.map((d) => ({
      ref: formatRef('item', project.key, d.number), title: d.title, status: d.status, severity: d.severity,
      caseRef: formatRef('case', project.key, d.case_number), runRef: formatRef('run', project.key, d.run_number),
    })),
    runs: recentRuns,
    traceability: [...traceMap.values()],
  };
}
