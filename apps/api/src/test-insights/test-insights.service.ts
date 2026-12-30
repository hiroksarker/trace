import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { OPEN } from '../testing/manage.js';
import { resolveRun } from '../testing/parity.js';
import {
  count, isLeft, joinReruns, knownZone, localDay, perDay, plusDays, progress, rank, restDays, type Status, type TestNow,
} from './insight.js';
import type { SaveReportDto, UpdateReportDto } from './test-insights.dto.js';

export interface Scope { milestone?: string; runs?: string[] }

interface RunInfo {
  id: string; ref: string; name: string; source: string; open: boolean; createdAt: Date; endedAt: Date | null; rerunOf: string | null;
}
interface TestRow extends TestNow {
  runId: string; caseId: string; caseRef: string; title: string; feature: string; run: string;
  custom: { name: string; color: string } | null; message: string | null; by: string; assignedTo: string | null; assignee: string | null;
}

/** Results shown under Activity, newest first. */
const RECENT = 200;
/** Lines kept of each list in a report, so a saved one stays small. The totals always say how many there are. */
const LIST = 300;

/** What a project's results add up to. Everything here only reads, except the reports people save. */
@Injectable()
export class TestInsightsService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
  ) {}

  async runInsight(ctx: RequestContext, ref: string, tz?: string) {
    const { project, run } = await resolveRun(this.db, ctx, ref);
    const due = run.release_id
      ? (await this.db.query(`SELECT to_char(target_date, 'YYYY-MM-DD') AS due FROM releases WHERE id = $1`, [run.release_id])).rows[0]?.due
      : null;
    return this.insight(ctx, project as ProjectRow, await this.runsOf(project as ProjectRow, 'tr.id = $2', run.id), knownZone(tz), due);
  }

  async milestoneInsight(ctx: RequestContext, key: string, id: string, tz?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const milestone = await this.milestone(project, id);
    const insight = await this.insight(ctx, project, await this.runsOf(project, 'tr.release_id = $2', id), knownZone(tz), milestone.due);
    return { milestone, ...insight, tickets: await this.tickets(project, id) };
  }

  private async milestone(project: ProjectRow, id: string) {
    const { rows } = await this.db.query(
      `SELECT id, name, status, to_char(target_date, 'YYYY-MM-DD') AS due FROM releases WHERE id = $1 AND project_id = $2`, [id, project.id],
    );
    if (!rows[0]) throw new NotFoundException('milestone not found');
    return rows[0] as { id: string; name: string; status: string; due: string | null };
  }

  private async runsOf(project: ProjectRow, where: string, param: unknown): Promise<RunInfo[]> {
    const { rows } = await this.db.query(
      `SELECT tr.id, tr.number, tr.name, tr.source, ${OPEN} AS open, tr.created_at, tr.completed_at, tr.rerun_of
       FROM test_runs tr WHERE tr.project_id = $1 AND ${where} ORDER BY tr.created_at, tr.number`,
      [project.id, param],
    );
    return rows.map((r) => ({
      id: r.id, ref: formatRef('run', project.key, r.number), name: r.name, source: r.source, open: r.open,
      createdAt: r.created_at, endedAt: r.completed_at, rerunOf: r.rerun_of,
    }));
  }

  private async insight(ctx: RequestContext, project: ProjectRow, runs: RunInfo[], tz: string, due: string | null) {
    const ids = runs.map((r) => r.id);
    const runRef = new Map(runs.map((r) => [r.id, r.ref]));
    const now = new Date();
    const [{ rows: found }, { rows: recorded }, { rows: people }, { rows: worked }, defects] = await Promise.all([
      this.db.query(
        `SELECT r.id, r.run_id, r.test_case_id, t.number, t.title, t.feature, r.status, r.recorded_at, r.recorded_by, r.message, r.assigned_to,
           u.name AS assignee, s.name AS custom, s.color,
           CASE WHEN r.status IN ('untested', 'retest') OR tr.rerun_of IS NOT NULL THEN coalesce(
             (SELECT avg(d.duration_ms) FROM (SELECT p.duration_ms FROM test_results p WHERE p.test_case_id = r.test_case_id AND p.duration_ms > 0
                AND p.status <> 'untested' ORDER BY p.recorded_at DESC LIMIT 5) d), t.estimate_minutes * 60000) END::float AS takes_ms
         FROM test_results r JOIN test_runs tr ON tr.id = r.run_id JOIN test_cases t ON t.id = r.test_case_id
           LEFT JOIN users u ON u.id = r.assigned_to LEFT JOIN result_statuses s ON s.id = r.custom_status_id
         WHERE r.run_id = ANY($1) ORDER BY t.feature, t.number`,
        [ids],
      ),
      this.db.query(
        `SELECT entity_id AS run_id, actor, at, changes->>'case' AS case_ref, changes->>'status' AS status, changes->>'row' AS row,
           changes->>'custom' AS custom, left(changes->>'message', 300) AS message
         FROM history WHERE entity_type = 'test_run' AND entity_id = ANY($1) AND action = 'result_recorded' ORDER BY at, id`,
        [ids],
      ),
      this.db.query('SELECT id, email, name FROM users WHERE workspace_id = $1', [ctx.workspaceId]),
      // Which weekdays this project tests on.
      this.db.query(
        `SELECT DISTINCT to_char(r.recorded_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
         WHERE tr.project_id = $1 AND tr.source = 'manual' AND r.status <> 'untested' AND r.recorded_at > now() - interval '60 days'`,
        [project.id, tz],
      ),
      this.bugs(project, 'r.run_id = ANY($2)', [ids]),
    ]);
    const nameOf = names(people);
    const all: TestRow[] = found.map((r) => ({
      id: `${r.run_id} ${formatRef('case', project.key, r.number)}`, runId: r.run_id, caseId: r.test_case_id,
      caseRef: formatRef('case', project.key, r.number), title: r.title, feature: r.feature, run: runRef.get(r.run_id)!,
      status: r.status, custom: r.custom ? { name: r.custom, color: r.color } : null, message: r.message?.slice(0, 500) ?? null,
      recordedAt: r.status === 'untested' ? null : r.recorded_at, by: nameOf(r.recorded_by),
      assignedTo: r.assigned_to, assignee: r.assignee, takesMs: r.takes_ms,
    }));
    const { tests, replaced } = joinReruns(all, runs);

    const custom = new Map(all.filter((t) => t.custom).map((t) => [t.custom!.name, t.custom!]));
    const byId = new Map(all.map((t) => [t.id, t]));
    const seen = new Set<string>();
    const results = recorded.map((h) => {
      const id = `${h.run_id} ${h.case_ref}`;
      seen.add(id);
      return {
        id, runId: h.run_id as string, caseRef: h.case_ref as string, title: byId.get(id)?.title ?? '', status: h.status as Status, at: h.at as Date,
        by: nameOf(h.actor), row: h.row as string | null, custom: h.custom ? (custom.get(h.custom) ?? null) : null, message: h.message as string | null,
      };
    });
    // Results from a pipeline or an import have no history of their own.
    for (const t of all) {
      if (t.recordedAt && !seen.has(t.id)) {
        results.push({
          id: t.id, runId: t.runId, caseRef: t.caseRef, title: t.title, status: t.status, at: t.recordedAt, by: t.by, row: null, custom: t.custom,
          message: t.message?.slice(0, 300) ?? null,
        });
      }
    }
    results.sort((a, b) => a.at.getTime() - b.at.getTime());

    // A replaced result still happened: its test was at work that day, under the test that stands for both.
    const stands = new Map<string, string>();
    if (replaced) {
      const shown = new Set(tests.map((t) => t.id));
      const byCase = new Map<string, TestRow[]>();
      for (const t of tests) byCase.set(t.caseId, [...(byCase.get(t.caseId) ?? []), t]);
      for (const t of all) if (!shown.has(t.id) && byCase.get(t.caseId)?.length === 1) stands.set(t.id, byCase.get(t.caseId)![0].id);
    }
    const closed = runs.length > 0 && runs.every((r) => !r.open);
    const ended = runs.map((r) => r.endedAt?.getTime() ?? 0);
    const done = progress(tests, results.map((r) => ({ id: stands.get(r.id) ?? r.id, status: r.status, at: r.at, row: Boolean(r.row) })), {
      createdAt: runs[0]?.createdAt ?? now, closed, closedAt: closed && Math.max(...ended) ? new Date(Math.max(...ended)) : null,
      now, tz, due, rest: restDays(worked.map((w) => w.day)),
    });

    const lastDay = results.length ? localDay(results.at(-1)!.at, tz) : localDay(now, tz);
    const firstDay = results.length ? localDay(results[0].at, tz) : lastDay;
    // Two weeks at least, 60 days at most, ending with the last result, so an old run's chart isn't empty.
    const earliest = [plusDays(lastDay, -59), firstDay].sort().at(-1)!;
    const chartFrom = [earliest, plusDays(lastDay, -13)].sort()[0];
    return {
      runs: runs.map((r) => ({
        ref: r.ref, name: r.name, source: r.source, open: r.open, created_at: r.createdAt, rerunOf: r.rerunOf ? (runRef.get(r.rerunOf) ?? null) : null,
        ...count(all.filter((t) => t.runId === r.id)),
      })),
      counts: count(tests), replaced, due, progress: done,
      custom: [...tests.reduce((m, t) => (t.custom ? m.set(t.custom.name, { ...t.custom, count: (m.get(t.custom.name)?.count ?? 0) + 1 }) : m),
        new Map<string, { name: string; color: string; count: number }>()).values()],
      activity: {
        days: perDay(results, tz, chartFrom, lastDay), total: results.length,
        recent: results.slice(-RECENT).reverse().map(({ id: _, runId, ...r }) => ({ ...r, run: runRef.get(runId)! })),
      },
      defects,
      testers: this.byTester(tests, results),
      sections: bySection(tests),
      attention: {
        failed: lines(tests, (t) => t.status === 'failed'),
        blocked: lines(tests, (t) => t.status === 'blocked'),
        left: lines(tests, (t) => t.status === 'untested' || t.status === 'retest'),
      },
    };
  }

  private byTester(tests: TestRow[], results: { by: string; status: Status }[]) {
    const people = new Map<string, { name: string; results: number; failed: number; assigned: number; left: number }>();
    const of = (name: string) => {
      if (!people.has(name)) people.set(name, { name, results: 0, failed: 0, assigned: 0, left: 0 });
      return people.get(name)!;
    };
    for (const r of results) if (r.status !== 'untested') (of(r.by).results++, r.status === 'failed' && of(r.by).failed++);
    let unassigned = 0;
    for (const t of tests) {
      if (t.assignee) (of(t.assignee).assigned++, isLeft(t) && of(t.assignee).left++);
      else if (isLeft(t)) unassigned++;
    }
    return { people: [...people.values()].sort((a, b) => b.left - a.left || b.results - a.results), unassigned };
  }

  /** Bugs filed from results that match, open and worst first. Only this project's, as the reader may not see others. */
  private async bugs(project: ProjectRow, where: string, params: unknown[]) {
    const { rows } = await this.db.query(
      `SELECT w.number, w.title, w.status, coalesce(ws.name, w.status) AS state, w.severity, w.created_at, u.name AS assignee,
         t.number AS case_number, t.title AS case_title, t.feature, tr.number AS run_number, tr.name AS run_name, rel.name AS release
       FROM work_items w JOIN test_results r ON r.id = w.found_in_result_id JOIN test_runs tr ON tr.id = r.run_id
         JOIN test_cases t ON t.id = r.test_case_id LEFT JOIN users u ON u.id = w.assignee_id
         LEFT JOIN workflow_states ws ON ws.id = w.state_id LEFT JOIN releases rel ON rel.id = w.release_id
       WHERE w.project_id = $1 AND ${where}
       ORDER BY w.status = 'done', array_position(ARRAY['critical', 'major', 'minor'], w.severity) NULLS LAST, w.number DESC LIMIT 500`,
      [project.id, ...params],
    );
    return rows.map((b) => ({
      ref: formatRef('item', project.key, b.number), title: b.title, open: b.status !== 'done', state: b.state, severity: b.severity as string | null,
      assignee: b.assignee as string | null, release: b.release as string | null, created_at: b.created_at,
      caseRef: formatRef('case', project.key, b.case_number), caseTitle: b.case_title, feature: b.feature,
      run: formatRef('run', project.key, b.run_number), runName: b.run_name,
    }));
  }

  /** A milestone's stories and tasks, and whether the tests linked to them pass in its runs. */
  private async tickets(project: ProjectRow, releaseId: string) {
    const { rows } = await this.db.query(
      `WITH links AS (
         SELECT ci.work_item_id AS item_id, ci.test_case_id FROM case_items ci JOIN work_items w ON w.id = ci.work_item_id WHERE w.release_id = $2
         UNION
         SELECT c.work_item_id, cc.test_case_id FROM criterion_coverage cc JOIN acceptance_criteria c ON c.id = cc.criterion_id
           JOIN work_items w ON w.id = c.work_item_id WHERE w.release_id = $2
       ),
       -- The newest result of each case in this milestone's runs.
       latest AS (
         SELECT DISTINCT ON (r.test_case_id) r.test_case_id, r.status FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
         WHERE tr.release_id = $2 AND r.status <> 'untested' ORDER BY r.test_case_id, r.recorded_at DESC
       )
       SELECT w.number, w.title, w.type, w.status, coalesce(ws.name, w.status) AS state, count(t.id)::int AS cases,
         count(*) FILTER (WHERE t.id IS NOT NULL AND latest.status IN ('passed', 'skipped'))::int AS passed,
         count(*) FILTER (WHERE t.id IS NOT NULL AND latest.status IN ('failed', 'blocked'))::int AS failed
       FROM work_items w LEFT JOIN workflow_states ws ON ws.id = w.state_id
         LEFT JOIN links l ON l.item_id = w.id LEFT JOIN test_cases t ON t.id = l.test_case_id AND t.deleted_at IS NULL
         LEFT JOIN latest ON latest.test_case_id = t.id
       WHERE w.project_id = $1 AND w.release_id = $2 AND w.type IN ('story', 'task')
       GROUP BY w.id, ws.name ORDER BY w.number`,
      [project.id, releaseId],
    );
    const list = rows.map(({ number, ...t }) => ({
      ref: formatRef('item', project.key, number), ...t,
      result: !t.cases ? 'no_tests' : t.failed ? 'failing' : t.passed === t.cases ? 'passing' : 'not_tested',
    }));
    const n = (r: string) => list.filter((t) => t.result === r).length;
    const order = ['failing', 'no_tests', 'not_tested', 'passing'];
    return {
      total: list.length, passing: n('passing'), failing: n('failing'), notTested: n('not_tested'), noTests: n('no_tests'),
      list: list.sort((a, b) => order.indexOf(a.result) - order.indexOf(b.result)).slice(0, LIST),
    };
  }

  async testFirst(ctx: RequestContext, ref: string) {
    const { project, run } = await resolveRun(this.db, ctx, ref);
    const { rows } = await this.db.query(
      `SELECT t.number, t.priority,
         (SELECT coalesce(json_agg(json_build_object('status', p.status, 'at', p.recorded_at) ORDER BY p.recorded_at DESC), '[]') FROM (
            SELECT o.status, o.recorded_at FROM test_results o WHERE o.test_case_id = t.id AND o.run_id <> $1
              AND o.status NOT IN ('untested', 'skipped') ORDER BY o.recorded_at DESC LIMIT 20) p) AS past,
         (SELECT coalesce(json_agg(json_build_object('number', w.number, 'status', w.status, 'at',
              -- When it was last closed; its last change if that came from an import.
              coalesce((SELECT max(h.at) FROM history h WHERE h.entity_type = 'work_item' AND h.entity_id = w.id
                          AND h.changes->'status'->>'to' = 'done'), w.updated_at)) ORDER BY w.number DESC), '[]')
          FROM work_items w JOIN test_results f ON f.id = w.found_in_result_id
          WHERE f.test_case_id = t.id AND w.project_id = t.project_id) AS bugs
       FROM test_results r JOIN test_cases t ON t.id = r.test_case_id
       WHERE r.run_id = $1 AND r.status IN ('untested', 'retest')`,
      [run.id],
    );
    const bug = (b: { number: number }) => formatRef('item', project.key, b.number);
    return rank(rows.map((r) => ({
      caseRef: formatRef('case', project.key, r.number), priority: r.priority,
      past: r.past.map((p: { status: Status; at: string }) => ({ status: p.status, at: new Date(p.at) })),
      openBugs: r.bugs.filter((b: { status: string }) => b.status !== 'done').map(bug),
      fixedBugs: r.bugs.filter((b: { status: string }) => b.status === 'done').map((b: { number: number; at: string }) => ({ ref: bug(b), at: new Date(b.at) })),
    })), new Date());
  }

  // ---- reports ----

  async defects(ctx: RequestContext, key: string, days = 30) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    // Open bugs always show; closed ones only while they are recent.
    const list = await this.bugs(project, `(w.status <> 'done' OR w.created_at > now() - make_interval(days => $2::int))`, [days]);
    const open = list.filter((b) => b.open);
    const sections = new Map<string, { section: string; open: number; closed: number }>();
    for (const b of list) {
      const section = b.feature.split(' > ')[0];
      const s = sections.get(section) ?? { section, open: 0, closed: 0 };
      s[b.open ? 'open' : 'closed']++;
      sections.set(section, s);
    }
    const severity = (s: string | null) => open.filter((b) => b.severity === s).length;
    return {
      days, open: open.length, closed: list.length - open.length,
      severity: { critical: severity('critical'), major: severity('major'), minor: severity('minor'), none: severity(null) },
      sections: [...sections.values()].sort((a, b) => b.open - a.open || b.closed - a.closed), list,
    };
  }

  async testers(ctx: RequestContext, key: string, days = 30) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [{ rows: people }, { rows: done }, { rows: todo }, { rows: bugs }] = await Promise.all([
      this.db.query('SELECT id, email, name FROM users WHERE workspace_id = $1', [ctx.workspaceId]),
      // Every result counts, also those a later one replaced; those without history count from the test itself.
      this.db.query(
        `WITH kept AS (
           SELECT h.actor, h.changes->>'status' AS status, (h.changes->>'durationMs')::float AS ms, h.at::date AS day FROM history h
           WHERE h.project_id = $1 AND h.entity_type = 'test_run' AND h.action = 'result_recorded' AND h.at > now() - make_interval(days => $2::int)
           UNION ALL
           SELECT r.recorded_by, r.status, r.duration_ms, r.recorded_at::date FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
           WHERE tr.project_id = $1 AND tr.source = 'testrail' AND r.recorded_at > now() - make_interval(days => $2::int)
             AND NOT EXISTS (SELECT 1 FROM history h WHERE h.entity_type = 'test_run' AND h.entity_id = tr.id AND h.action = 'result_recorded')
         )
         SELECT actor, count(*)::int AS results, count(*) FILTER (WHERE status = 'passed')::int AS passed,
           count(*) FILTER (WHERE status = 'failed')::int AS failed, coalesce(sum(ms), 0)::float AS ms, count(DISTINCT day)::int AS days
         FROM kept WHERE status <> 'untested' GROUP BY actor`,
        [project.id, days],
      ),
      this.db.query(
        `SELECT r.assigned_to AS id, count(*)::int AS left, count(DISTINCT r.run_id)::int AS runs FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
         WHERE tr.project_id = $1 AND ${OPEN} AND r.status IN ('untested', 'retest') GROUP BY 1`,
        [project.id],
      ),
      this.db.query(
        `SELECT w.reporter_id AS id, count(*)::int AS n FROM work_items w WHERE w.project_id = $1 AND w.found_in_result_id IS NOT NULL
           AND w.reporter_id IS NOT NULL AND w.created_at > now() - make_interval(days => $2::int) GROUP BY 1`,
        [project.id, days],
      ),
    ]);
    const nameOf = names(people);
    const byId = new Map(people.map((p) => [p.id, nameOf(p.email)]));
    type Row = { name: string; results: number; passed: number; failed: number; ms: number; days: number; bugs: number; left: number; runs: number };
    const out = new Map<string, Row>();
    const of = (name: string) => {
      if (!out.has(name)) out.set(name, { name, results: 0, passed: 0, failed: 0, ms: 0, days: 0, bugs: 0, left: 0, runs: 0 });
      return out.get(name)!;
    };
    for (const { actor, ...d } of done) Object.assign(of(nameOf(actor)), d);
    let unassigned = 0;
    for (const t of todo) {
      if (t.id && byId.has(t.id)) Object.assign(of(byId.get(t.id)!), { left: t.left, runs: t.runs });
      else unassigned += t.left;
    }
    for (const b of bugs) if (byId.has(b.id)) of(byId.get(b.id)!).bugs = b.n;
    return { days, unassigned, people: [...out.values()].sort((a, b) => b.results - a.results || b.left - a.left) };
  }

  async failing(ctx: RequestContext, key: string, days = 30) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `WITH recent AS (
         SELECT r.test_case_id, r.status, r.recorded_at, r.message, tr.number AS run_number,
           lag(r.status) OVER w AS before, row_number() OVER (PARTITION BY r.test_case_id ORDER BY r.recorded_at DESC, tr.number DESC) AS n
         FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
         WHERE tr.project_id = $1 AND r.status IN ('passed', 'failed') AND r.recorded_at > now() - make_interval(days => $2::int)
         WINDOW w AS (PARTITION BY r.test_case_id ORDER BY r.recorded_at, tr.number)
       )
       SELECT t.number, t.title, t.feature, count(*)::int AS runs, count(*) FILTER (WHERE x.status = 'failed')::int AS failed,
         count(*) FILTER (WHERE x.before <> x.status)::int AS flips, max(x.recorded_at) FILTER (WHERE x.status = 'failed') AS last_failed,
         (array_agg(x.status ORDER BY x.n))[1:10] AS last, (array_agg(x.run_number ORDER BY x.n) FILTER (WHERE x.status = 'failed'))[1] AS run_number,
         left((array_agg(x.message ORDER BY x.n) FILTER (WHERE x.status = 'failed'))[1], 300) AS message,
         (SELECT array_agg(b.number ORDER BY b.number DESC) FROM work_items b JOIN test_results f ON f.id = b.found_in_result_id
          WHERE f.test_case_id = t.id AND b.project_id = $1 AND b.status <> 'done') AS bugs
       FROM recent x JOIN test_cases t ON t.id = x.test_case_id WHERE t.deleted_at IS NULL
       GROUP BY t.id HAVING count(*) FILTER (WHERE x.status = 'failed') > 0
       ORDER BY failed DESC, count(*), t.number LIMIT 100`,
      [project.id, days],
    );
    return {
      days,
      cases: rows.map(({ number, run_number, bugs, last, ...r }) => ({
        ref: formatRef('case', project.key, number), ...r, run: formatRef('run', project.key, run_number),
        last: [...last].reverse(), bugs: (bugs ?? []).map((n: number) => formatRef('item', project.key, n)),
      })),
    };
  }

  /** A release report: one page that says how testing went, for a milestone or chosen runs. */
  async releaseReport(ctx: RequestContext, key: string, scope: Scope, tz?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (Boolean(scope.milestone) === Boolean(scope.runs?.length)) throw new BadRequestException('choose a milestone or one or more runs');
    let runs: RunInfo[];
    let milestone: Awaited<ReturnType<typeof this.milestone>> | null = null;
    if (scope.milestone) {
      milestone = await this.milestone(project, scope.milestone);
      runs = await this.runsOf(project, 'tr.release_id = $2', scope.milestone);
      if (!runs.length) throw new BadRequestException(`no test run has ${milestone.name} as its milestone yet`);
    } else {
      const refs = [...new Set(scope.runs!.map((r) => r.toUpperCase()))];
      if (refs.length > 50) throw new BadRequestException('a report takes up to 50 runs');
      const numbers = refs.map((r) => {
        const p = parseRef('run', r);
        if (p.key !== project.key) throw new BadRequestException(`${r} is in another project`);
        return p.number;
      });
      runs = await this.runsOf(project, 'tr.number = ANY($2::int[])', numbers);
      const missing = refs.filter((r) => !runs.some((x) => x.ref === r));
      if (missing.length) throw new NotFoundException(`${missing.join(', ')} not found`);
    }
    const { activity, ...insight } = await this.insight(ctx, project, runs, knownZone(tz), milestone?.due ?? null);
    return {
      project: { key: project.key, name: project.name }, milestone, madeAt: new Date().toISOString(),
      ...insight, activity: { days: activity.days, total: activity.total },
      tickets: milestone ? await this.tickets(project, milestone.id) : null,
    };
  }

  // ---- saved reports ----

  private readonly COLUMNS = `r.id, r.name, r.note, r.shared, r.scope, r.made_at, r.created_at, u.name AS owner, r.owner_id`;

  async saved(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT ${this.COLUMNS}, r.data->'counts' AS counts, r.data->'milestone'->>'name' AS milestone, jsonb_array_length(r.data->'runs') AS runs
       FROM test_reports r JOIN users u ON u.id = r.owner_id
       WHERE r.project_id = $1 AND (r.shared OR r.owner_id = $2) ORDER BY r.created_at DESC LIMIT 200`,
      [project.id, ctx.userId],
    );
    return rows.map(({ owner_id, ...r }) => ({ ...r, mine: owner_id === ctx.userId }));
  }

  async one(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { owner_id, ...r } = await this.find(ctx, project, id);
    return { ...r, mine: owner_id === ctx.userId };
  }

  /** A report someone keeps private is not there for anyone else, admins included. */
  private async find(ctx: RequestContext, project: ProjectRow, id: string) {
    const { rows } = await this.db.query(
      `SELECT ${this.COLUMNS}, r.data FROM test_reports r JOIN users u ON u.id = r.owner_id
       WHERE r.id = $1 AND r.project_id = $2 AND (r.shared OR r.owner_id = $3)`,
      [id, project.id, ctx.userId],
    );
    if (!rows[0]) throw new NotFoundException('report not found');
    return rows[0];
  }

  private async own(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const report = await this.find(ctx, project, id);
    if (report.owner_id !== ctx.userId) throw new ForbiddenException(`only ${report.owner} can change this report; save your own instead`);
    return { project, report };
  }

  async save(ctx: RequestContext, key: string, dto: SaveReportDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('give the report a name');
    const scope: Scope = dto.milestone ? { milestone: dto.milestone, runs: dto.runs } : { runs: dto.runs };
    const data = await this.releaseReport(ctx, key, scope, dto.tz);
    const id = await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO test_reports (project_id, owner_id, name, note, shared, scope, data) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [project.id, ctx.userId, name, dto.note?.trim() ?? '', dto.shared ?? false, JSON.stringify(scope), JSON.stringify(data)],
      );
      await this.note(tx, ctx, project, rows[0].id, 'created', dto.shared ?? false, name);
      return rows[0].id as string;
    });
    this.tell(ctx, project, id, 'saved', dto.shared ?? false);
    return this.one(ctx, key, id);
  }

  async update(ctx: RequestContext, key: string, id: string, dto: UpdateReportDto) {
    const { project, report } = await this.own(ctx, key, id);
    const name = dto.name === undefined ? report.name : dto.name.trim();
    if (!name) throw new BadRequestException('give the report a name');
    const shared = dto.shared ?? report.shared;
    await this.db.tx(async (tx) => {
      await tx.query('UPDATE test_reports SET name = $2, note = $3, shared = $4 WHERE id = $1', [id, name, dto.note?.trim() ?? report.note, shared]);
      await this.note(tx, ctx, project, id, 'updated', shared, name);
    });
    this.tell(ctx, project, id, 'updated', shared || report.shared);
    return this.one(ctx, key, id);
  }

  async refresh(ctx: RequestContext, key: string, id: string, tz?: string) {
    const { project, report } = await this.own(ctx, key, id);
    const data = await this.releaseReport(ctx, key, report.scope, tz);
    await this.db.tx(async (tx) => {
      await tx.query('UPDATE test_reports SET data = $2, made_at = now() WHERE id = $1', [id, JSON.stringify(data)]);
      await this.note(tx, ctx, project, id, 'refreshed', report.shared, report.name);
    });
    this.tell(ctx, project, id, 'updated', report.shared);
    return this.one(ctx, key, id);
  }

  async remove(ctx: RequestContext, key: string, id: string) {
    const { project, report } = await this.own(ctx, key, id);
    await this.db.tx(async (tx) => {
      await tx.query('DELETE FROM test_reports WHERE id = $1', [id]);
      await this.note(tx, ctx, project, id, 'deleted', report.shared, report.name);
    });
    this.tell(ctx, project, id, 'deleted', report.shared);
    return { id };
  }

  /** The history everyone in the project can read keeps a private report's name to itself. */
  private note(tx: Parameters<typeof recordHistory>[0], ctx: RequestContext, project: ProjectRow, id: string, action: string, shared: boolean, name: string) {
    return recordHistory(tx, {
      projectId: project.id, entityType: 'test_report', entityId: id, actor: ctx.actor, action, changes: shared ? { name } : { private: true },
    });
  }

  private tell(ctx: RequestContext, project: ProjectRow, id: string, what: string, shared: boolean) {
    if (!shared) return;
    this.events.publish({
      type: `test_report.${what}`, workspaceId: ctx.workspaceId, projectKey: project.key, ref: project.key, entityId: id, actor: ctx.actor, data: {},
    });
  }
}

/** A person's name for the email a result was recorded under; agents and pipelines keep the name they gave. */
function names(people: { email: string; name: string }[]) {
  const byEmail = new Map(people.map((p) => [p.email.toLowerCase(), p.name || p.email]));
  return (actor: string) => byEmail.get(actor.toLowerCase()) ?? actor;
}

function lines(tests: TestRow[], keep: (t: TestRow) => boolean) {
  const all = tests.filter(keep);
  return {
    total: all.length,
    list: all.slice(0, LIST).map((t) => ({
      ref: t.caseRef, title: t.title, feature: t.feature, run: t.run, status: t.status, custom: t.custom, message: t.message?.split('\n')[0] ?? null,
      by: t.recordedAt ? t.by : null, assignee: t.assignee,
    })),
  };
}

function bySection(tests: TestRow[]) {
  const sections = new Map<string, TestRow[]>();
  for (const t of tests) {
    const s = t.feature.split(' > ')[0];
    sections.set(s, [...(sections.get(s) ?? []), t]);
  }
  return [...sections].map(([section, list]) => ({ section, ...count(list) }));
}
