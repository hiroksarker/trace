import { BadRequestException, Injectable } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';

/** When an item last moved to another status, or when it was created. */
const STATUS_CHANGED = `COALESCE((SELECT max(h.at) FROM history h WHERE h.entity_type = 'work_item' AND h.entity_id = w.id
  AND (h.changes ? 'status' OR h.changes ? 'state')), w.created_at)`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The project Summary, laid out like Jira's: the running sprint and nothing else, as a team
 * looks at it in standup. Activity counts, status, priority, types, workload, epics and recent
 * activity count the sprint's items; test results count the runs made since the sprint started.
 * `assignee` (a user id, or "none" for unassigned) narrows the sprint's items to one person;
 * the team workload always shows everyone. With no sprint running it says so and returns no numbers.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly db: DbService) {}

  async project(ctx: RequestContext, key: string, assignee?: string) {
    if (assignee && assignee !== 'none' && !UUID.test(assignee)) throw new BadRequestException('assignee is a user id or "none"');
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const empty = {
      project: { key: project.key, name: project.name },
      sprint: null,
      counts: { completed: 0, updated: 0, created: 0, dueSoon: 0 },
      states: [], priorities: [], types: [], workload: [], epics: [], activity: [],
      openBugs: {}, storyCoverage: {}, runs: [], mostFailing: [], possiblyFlaky: [], claims: [],
    };
    // A sprint is running when it was started, or, without a state, while today is inside its dates.
    const { rows: running } = await this.db.query(
      `SELECT id, name, goal, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
              COALESCE(started_at, starts_on::timestamptz, now()) AS since
       FROM sprints WHERE project_id = $1
         AND COALESCE(state = 'active', state IS NULL AND current_date BETWEEN starts_on AND ends_on, false)
       ORDER BY starts_on DESC NULLS LAST LIMIT 1`,
      [project.id],
    );
    const sprint = running[0];
    if (!sprint) return empty;
    const one = assignee && assignee !== 'none';
    // Only the queries that narrow to the picked person take their id.
    const q = (sql: string) =>
      this.db.query(sql, sql.includes('$3') ? [project.id, sprint.id, assignee] : [project.id, sprint.id]).then((r) => r.rows);
    // The sprint's own items, of the chosen person when one is; runs in it are those made since it started.
    const team = `w.project_id = $1 AND w.sprint_id = $2`;
    const inSprint = `${team}${one ? ' AND w.assignee_id = $3' : assignee === 'none' ? ' AND w.assignee_id IS NULL' : ''}`;
    const runsSince = `run.project_id = $1 AND run.created_at >= (SELECT COALESCE(started_at, starts_on::timestamptz, now()) FROM sprints WHERE id = $2)`;

    const [counts, states, priorities, types, workload, epics, activity, points, bugs, coverage, runs, failing, claims] = await Promise.all([
      q(`SELECT count(*) FILTER (WHERE w.status = 'done' AND ${STATUS_CHANGED} >= now() - interval '7 days')::int AS completed,
                count(*) FILTER (WHERE w.updated_at >= now() - interval '7 days')::int AS updated,
                count(*) FILTER (WHERE w.created_at >= now() - interval '7 days')::int AS created,
                count(*) FILTER (WHERE w.status <> 'done' AND w.due_date BETWEEN current_date AND current_date + 7)::int AS due_soon
         FROM work_items w WHERE ${inSprint}`),
      // The project's own statuses in board order, with the sprint's items in each.
      q(`SELECT ws.name, ws.stage, count(*)::int AS n FROM work_items w JOIN workflow_states ws ON ws.id = w.state_id
         WHERE ${inSprint} GROUP BY ws.id ORDER BY ws.position`),
      q(`SELECT w.priority, count(*)::int AS n FROM work_items w WHERE ${inSprint} GROUP BY 1`),
      q(`SELECT COALESCE(it.name, initcap(w.type)) AS name, w.type AS base, COALESCE(it.subtask, false) AS subtask, count(*)::int AS n
         FROM work_items w LEFT JOIN item_types it ON it.id = w.item_type_id
         WHERE ${inSprint} GROUP BY 1, 2, 3 ORDER BY n DESC, name`),
      // Everyone with work in the sprint, whoever is picked, so the filter can switch between them.
      q(`SELECT u.id, u.name, u.email, count(*)::int AS n FROM work_items w LEFT JOIN users u ON u.id = w.assignee_id
         WHERE ${team} GROUP BY u.id ORDER BY n DESC, u.name NULLS LAST`),
      // Epics the sprint's items sit under (directly, or through their parent), by stage.
      q(`SELECT e.number, e.title,
                count(*) FILTER (WHERE w.status = 'done')::int AS done,
                count(*) FILTER (WHERE w.status IN ('in_progress', 'in_review'))::int AS in_progress,
                count(*) FILTER (WHERE w.status IN ('backlog', 'todo'))::int AS todo
         FROM work_items w LEFT JOIN work_items par ON par.id = w.parent_id
         JOIN work_items e ON e.type = 'epic' AND e.id = CASE WHEN par.type = 'epic' THEN par.id ELSE par.parent_id END
         WHERE ${inSprint} GROUP BY e.id ORDER BY count(*) DESC, e.number LIMIT 8`),
      q(`SELECT COALESCE(u.name, h.actor) AS actor, h.action, h.changes, h.at, w.number, w.title, ws.name AS state, ws.stage
         FROM history h JOIN work_items w ON w.id = h.entity_id
         LEFT JOIN workflow_states ws ON ws.id = w.state_id
         LEFT JOIN users u ON u.email = h.actor AND u.workspace_id = (SELECT workspace_id FROM projects WHERE id = $1)
         WHERE h.entity_type = 'work_item' AND h.project_id = $1 AND ${inSprint}
         ORDER BY h.at DESC, h.id DESC LIMIT 12`),
      q(`SELECT count(*)::int AS items, count(*) FILTER (WHERE w.status = 'done')::int AS done_items,
                COALESCE(sum(w.story_points), 0)::float AS points,
                COALESCE(sum(w.story_points) FILTER (WHERE w.status = 'done'), 0)::float AS done_points
         FROM work_items w LEFT JOIN item_types t ON t.id = w.item_type_id
         WHERE ${inSprint} AND NOT COALESCE(t.subtask, false)`),
      q(`SELECT COALESCE(w.severity, 'unset') AS severity, count(*)::int AS n FROM work_items w
         WHERE ${inSprint} AND w.type = 'bug' AND w.status <> 'done' GROUP BY 1`),
      // The sprint's stories by how many of their criteria have a test.
      q(`SELECT level, count(*)::int AS n FROM (
           SELECT CASE WHEN count(c.id) = 0 THEN 'no_criteria'
                       WHEN count(cc.criterion_id) = 0 THEN 'none'
                       WHEN count(DISTINCT cc.criterion_id) < count(DISTINCT c.id) THEN 'partial'
                       ELSE 'full' END AS level
           FROM work_items w
           LEFT JOIN acceptance_criteria c ON c.work_item_id = w.id
           LEFT JOIN criterion_coverage cc ON cc.criterion_id = c.id
           WHERE ${inSprint} AND w.type = 'story'
           GROUP BY w.id) x GROUP BY level`),
      q(`SELECT run.number, run.name, run.source, run.created_at,
                count(r.id) FILTER (WHERE r.status = 'passed')::int AS passed,
                count(r.id) FILTER (WHERE r.status = 'failed')::int AS failed,
                count(r.id) FILTER (WHERE r.status IN ('blocked', 'skipped'))::int AS other,
                count(r.id) FILTER (WHERE r.status = 'untested')::int AS untested
         FROM test_runs run LEFT JOIN test_results r ON r.run_id = run.id
         WHERE ${runsSince} GROUP BY run.id ORDER BY run.number DESC LIMIT 20`),
      // Cases that failed in this sprint's runs, with how often the result flipped.
      q(`WITH recent AS (SELECT run.id, run.number FROM test_runs run WHERE ${runsSince}),
         seq AS (
           SELECT r.test_case_id, r.status,
                  lag(r.status) OVER (PARTITION BY r.test_case_id ORDER BY recent.number) AS prev
           FROM test_results r JOIN recent ON recent.id = r.run_id
           WHERE r.status IN ('failed', 'passed'))
         SELECT t.number, t.title,
                count(*) FILTER (WHERE seq.status = 'failed')::int AS failures,
                count(*) FILTER (WHERE seq.status = 'passed')::int AS passes,
                count(*) FILTER (WHERE seq.prev IS NOT NULL AND seq.prev <> seq.status)::int AS flips
         FROM seq JOIN test_cases t ON t.id = seq.test_case_id
         GROUP BY t.id HAVING count(*) FILTER (WHERE seq.status = 'failed') > 0
         ORDER BY failures DESC, t.number LIMIT 5`),
      q(`SELECT w.claimed_by AS holder, count(*)::int AS n FROM work_items w
         WHERE ${inSprint} AND w.claimed_by IS NOT NULL AND w.status <> 'done' GROUP BY 1 ORDER BY 2 DESC`),
    ]);

    // A test that went pass -> fail -> pass (or the reverse) is likely flaky.
    const flaky = failing.filter((f) => f.flips >= 2);
    return {
      project: { key: project.key, name: project.name },
      sprint: {
        id: sprint.id, name: sprint.name, goal: sprint.goal, startsOn: sprint.starts_on, endsOn: sprint.ends_on,
        items: points[0].items, doneItems: points[0].done_items, points: points[0].points, donePoints: points[0].done_points,
      },
      counts: {
        completed: counts[0].completed, updated: counts[0].updated, created: counts[0].created, dueSoon: counts[0].due_soon,
      },
      states,
      priorities: Object.fromEntries(priorities.map((p) => [p.priority, p.n])),
      types,
      workload: workload.map((u) => ({ id: u.id, name: u.name ?? 'Unassigned', email: u.email, n: u.n })),
      epics: epics.map((e) => ({
        ref: formatRef('item', project.key, e.number), title: e.title, done: e.done, inProgress: e.in_progress, todo: e.todo,
      })),
      activity: activity.map((a) => ({
        actor: a.actor, action: a.action, changes: a.changes, at: a.at,
        ref: formatRef('item', project.key, a.number), title: a.title, state: a.state, stage: a.stage,
      })),
      openBugs: Object.fromEntries(bugs.map((b) => [b.severity, b.n])),
      storyCoverage: Object.fromEntries(coverage.map((c) => [c.level, c.n])),
      runs: runs.reverse().map((r) => ({ ...r, ref: formatRef('run', project.key, r.number), number: undefined })),
      mostFailing: failing.map((f) => ({
        ref: formatRef('case', project.key, f.number), title: f.title, failures: f.failures, passes: f.passes,
      })),
      /** Cases whose result flipped at least twice in this sprint's runs. */
      possiblyFlaky: flaky.map((f) => formatRef('case', project.key, f.number)),
      claims,
    };
  }
}
