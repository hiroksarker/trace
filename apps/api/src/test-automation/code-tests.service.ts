import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BrowserService } from '../browser/browser.service.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { cleanFeature } from '../testing/features.js';
import { CodePlanService } from './code-plan.service.js';
import type { CodeListingDto, CodeStepsDto, FoundProjectDto, PickProjectDto, RunnerProjectsDto } from './code-tests.dto.js';

/** A runner with folders says so each minute, also while it runs tests. */
const HERE = "interval '150 seconds'";

interface CodeProjectRow {
  id: string;
  project_id: string;
  user_id: string;
  runner: string;
  path: string;
  name: string;
}

/** What people read as the name of a test. */
export const titleOf = (t: { titles: string[]; variant: string }) => `${t.titles.join(' › ')}${t.variant ? ` (${t.variant})` : ''}`.trim().slice(0, 500) || 'A test without a name';

/** Tests that people already have in their code: found, listed and run on their own computer, with the results here. */
@Injectable()
export class CodeTestsService {
  constructor(
    private readonly db: DbService,
    private readonly browser: BrowserService,
    private readonly plans: CodePlanService,
  ) {}

  // ---- what people do ----

  /** The git projects chosen for this project, and those the person's own runners have. */
  async projects(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows: chosen } = await this.db.query(
      `SELECT c.id, c.runner, c.path, c.name, c.branch, c.tools, c.site, c.status, c.problems, c.read_at AS "readAt", c.user_id = $2 AS mine, u.name AS owner,
              coalesce(f.seen_at > now() - ${HERE}, false) AS awake, coalesce(f.plans, true) AS "canPlan",
              (SELECT count(*)::int FROM code_tests t WHERE t.code_project_id = c.id) AS tests, (SELECT l.status FROM code_plans l WHERE l.code_project_id = c.id) AS plan,
              (SELECT count(*)::int FROM code_plan_tests t WHERE t.code_project_id = c.id AND NOT t.left_out AND NOT t.gone) AS planned
       FROM code_projects c JOIN users u ON u.id = c.user_id
       LEFT JOIN runner_folders f ON f.workspace_id = $3 AND f.user_id = c.user_id AND f.runner = c.runner
       WHERE c.project_id = $1 ORDER BY lower(c.name), c.path`, [project.id, ctx.userId, ctx.workspaceId]);
    // Where someone keeps their code is theirs to know.
    const projects = chosen.map(({ path, ...c }) => ({ ...c, path: c.mine ? path : null }));
    const { rows: folders } = await this.db.query<{ runner: string; projects: FoundProjectDto[] }>(
      `SELECT runner, projects FROM runner_folders WHERE workspace_id = $1 AND user_id = $2 AND seen_at > now() - ${HERE} ORDER BY runner`, [ctx.workspaceId, ctx.userId]);
    const has = new Set(chosen.filter((c) => c.mine).map((c) => JSON.stringify([c.runner, c.path])));
    return { projects, runners: folders.map((f) => ({ name: f.runner, projects: f.projects.map((p) => ({ ...p, added: has.has(JSON.stringify([f.runner, p.path])) })) })) };
  }

  async add(ctx: RequestContext, key: string, picks: PickProjectDto[]) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      for (const pick of picks) {
        const { rows } = await tx.query<{ p: FoundProjectDto }>(
          `SELECT p FROM runner_folders f, jsonb_array_elements(f.projects) p WHERE f.workspace_id = $1 AND f.user_id = $2 AND f.runner = $3 AND p->>'path' = $4`,
          [ctx.workspaceId, ctx.userId, pick.runner, pick.path]);
        if (!rows[0]) throw new BadRequestException(`none of your runners has ${pick.path}`);
        const { p } = rows[0];
        const { rows: made } = await tx.query(
          `INSERT INTO code_projects (project_id, user_id, runner, path, name, branch, tools, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT DO NOTHING RETURNING id`, [project.id, ctx.userId, pick.runner, p.path, p.name, p.branch, JSON.stringify(p.tools), ctx.actor]);
        if (!made[0]) continue;
        await recordHistory(tx, { projectId: project.id, entityType: 'code_project', entityId: made[0].id, actor: ctx.actor, action: 'created', changes: { name: p.name, runner: pick.runner } });
      }
    });
    return this.projects(ctx, key);
  }

  private async projectOf(db: Queryable, projectId: string, id: string) {
    const { rows } = await db.query<CodeProjectRow>('SELECT * FROM code_projects WHERE id = $1 AND project_id = $2', [id, projectId]);
    if (!rows[0]) throw new NotFoundException('that git project is not in this project');
    return rows[0];
  }

  async readAgain(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.projectOf(this.db, project.id, id);
    await this.db.query(`UPDATE code_projects SET status = 'waiting' WHERE id = $1`, [id]);
    return this.projects(ctx, key);
  }

  /** Its test cases and results stay. */
  async remove(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const c = await this.projectOf(tx, project.id, id);
      await this.browser.block(tx, `j.code_project_id = $1`, [id], `${c.name} was taken out of the project before this test ran`);
      await tx.query('DELETE FROM code_projects WHERE id = $1', [id]);
      await recordHistory(tx, { projectId: project.id, entityType: 'code_project', entityId: id, actor: ctx.actor, action: 'deleted', changes: { name: c.name, runner: c.runner } });
    });
    return this.projects(ctx, key);
  }

  /** Every test in the chosen projects, with how it went the last five times. */
  async tests(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT t.id, t.code_project_id AS "projectId", t.tool, t.file, t.line, t.titles, t.variant, c.number,
              coalesce((SELECT json_agg(x) FROM (
                SELECT r.status, u.number FROM test_results r JOIN test_runs u ON u.id = r.run_id
                WHERE r.test_case_id = c.id ORDER BY u.created_at DESC LIMIT 5) x), '[]') AS last
       FROM code_tests t JOIN code_projects p ON p.id = t.code_project_id LEFT JOIN test_cases c ON c.id = t.test_case_id AND c.deleted_at IS NULL
       WHERE p.project_id = $1 ORDER BY lower(p.name), p.id, t.position`, [project.id]);
    return rows.map(({ number, last, ...t }) => ({
      ...t, caseRef: number ? formatRef('case', project.key, number) : null,
      last: (last as { status: string; number: number }[]).map((l) => ({ status: l.status, run: formatRef('run', project.key, l.number) })),
    }));
  }

  /** One run of tests from one or more projects. */
  async start(ctx: RequestContext, key: string, ids: string[], name?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const run = await this.db.tx(async (tx) => {
      const { rows: tests } = await tx.query(
        `SELECT t.*, p.name AS code_name FROM code_tests t JOIN code_projects p ON p.id = t.code_project_id
         WHERE p.project_id = $1 AND t.id = ANY($2) ORDER BY lower(p.name), p.id, t.position FOR UPDATE OF t`, [project.id, ids]);
      if (tests.length !== new Set(ids).size) throw new ConflictException('some of these tests are no longer in the code; look at the list again');
      const names = [...new Set(tests.map((t) => t.code_name as string))];
      const title = name?.trim() || `Tests in ${names.length > 3 ? `${names.length} projects` : names.join(', ')}`;
      const { rows: counter } = await tx.query('UPDATE projects SET next_run_number = next_run_number + 1 WHERE id = $1 RETURNING next_run_number - 1 AS n', [project.id]);
      const { rows: runs } = await tx.query(
        `INSERT INTO test_runs (project_id, number, name, source, created_by) VALUES ($1, $2, $3, 'browser', $4) RETURNING id, number`, [project.id, counter[0].n, title, ctx.actor]);
      const runId = runs[0].id as string;
      const used = new Set<string>();
      for (const t of tests) {
        const caseId = await this.caseFor(tx, ctx, project.id, t);
        // Two projects can hold a copy of the same test; one result can't say how both went.
        if (used.has(caseId)) continue;
        used.add(caseId);
        await tx.query('INSERT INTO test_results (run_id, test_case_id) VALUES ($1, $2)', [runId, caseId]);
        await tx.query(
          `INSERT INTO browser_jobs (workspace_id, run_id, test_case_id, plan, code_project_id, code) VALUES ($1, $2, $3, '[]', $4, $5)`,
          [ctx.workspaceId, runId, caseId, t.code_project_id, JSON.stringify({ key: t.key, tool: t.tool })]);
      }
      await recordHistory(tx, { projectId: project.id, entityType: 'test_run', entityId: runId, actor: ctx.actor, action: 'created', changes: { name: title, code: names, queued: used.size } });
      return formatRef('run', project.key, runs[0].number);
    });
    return { run };
  }

  /** The test case of a test in the code, made the first time. One that came from CI under its own name is used again. */
  private async caseFor(tx: Queryable, ctx: RequestContext, projectId: string, t: { id: string; test_case_id: string | null; key: string; ci_key: string | null; code_name: string; file: string; titles: string[]; variant: string }) {
    const { rows: known } = await tx.query<{ id: string }>(
      `SELECT id FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL AND (id = $2 OR automation_key = $3 OR automation_key = $4)
       ORDER BY id = $2 DESC NULLS LAST, automation_key = $3 DESC NULLS LAST LIMIT 1`, [projectId, t.test_case_id, t.key, t.ci_key]);
    let id = known[0]?.id;
    if (!id) {
      const { rows: counter } = await tx.query('UPDATE projects SET next_case_number = next_case_number + 1 WHERE id = $1 RETURNING next_case_number - 1 AS n', [projectId]);
      const { rows } = await tx.query(
        `INSERT INTO test_cases (project_id, number, title, automation_key, tags, feature, case_type, status, created_by)
         VALUES ($1, $2, $3, $4, '{automated}', $5, 'automated', 'approved', $6) RETURNING id`,
        [projectId, counter[0].n, titleOf(t), t.key, cleanFeature(`${t.code_name}/${t.file}`), ctx.actor]);
      id = rows[0].id as string;
      await recordHistory(tx, { projectId, entityType: 'test_case', entityId: id, actor: ctx.actor, action: 'created', changes: { title: titleOf(t), code: t.key } });
    }
    if (id !== t.test_case_id) await tx.query('UPDATE code_tests SET test_case_id = $2 WHERE id = $1', [t.id, id]);
    return id;
  }

  // ---- what the runner does ----

  async found(ctx: RequestContext, dto: RunnerProjectsDto) {
    if (!dto.first) await this.current(this.db, ctx, dto.runner, dto.session);
    await this.db.query(
      `INSERT INTO runner_folders (workspace_id, user_id, runner, session, projects) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, user_id, runner) DO UPDATE SET session = excluded.session, projects = excluded.projects, seen_at = now()`,
      [ctx.workspaceId, ctx.userId, dto.runner, dto.session, JSON.stringify(dto.projects)]);
    return { kept: dto.projects.length };
  }

  /** Notes that the runner is here; an error for one whose name a newer one has. */
  private async current(db: Queryable, ctx: RequestContext, runner: string, session: string) {
    const { rowCount } = await db.query(
      'UPDATE runner_folders SET seen_at = now() WHERE workspace_id = $1 AND user_id = $2 AND runner = $3 AND session = $4', [ctx.workspaceId, ctx.userId, runner, session]);
    if (!rowCount) throw new ConflictException(`another runner called ${runner} was started; give each its own RUNNER_NAME`);
  }

  /** It is still at work on a long run. */
  async alive(ctx: RequestContext, runner: string, session: string) {
    await this.current(this.db, ctx, runner, session);
    return { ok: true };
  }

  /** What this runner should read or run. It asks only when it is idle, so whatever it had before was cut short. */
  async claim(ctx: RequestContext, runner: string, session: string, plans = false) {
    const mine = [ctx.workspaceId, ctx.userId, runner];
    const MINE = `c.runner = $3 AND c.user_id = $2 AND p.workspace_id = $1 AND 'execute_tests' = ANY(project_permissions(p.id, $2))`;
    return this.db.tx(async (tx) => {
      await this.current(tx, ctx, runner, session);
      await tx.query('UPDATE runner_folders SET plans = $4 WHERE workspace_id = $1 AND user_id = $2 AND runner = $3 AND plans <> $4', [...mine, plans]);
      const plan = plans ? await this.plans.waiting(tx, MINE, mine) : [];
      const { rows: read } = await tx.query(
        `UPDATE code_projects SET status = 'reading' WHERE id IN (
           SELECT c.id FROM code_projects c JOIN projects p ON p.id = c.project_id WHERE ${MINE} AND c.status IN ('waiting', 'reading') FOR UPDATE OF c)
         RETURNING id, path`, mine);
      await this.browser.block(tx, `j.status = 'running' AND j.code_project_id IN (SELECT c.id FROM code_projects c JOIN projects p ON p.id = c.project_id WHERE ${MINE})`, mine,
        'The runner stopped while this test ran');
      const { rows: next } = await tx.query(
        `SELECT j.run_id, j.code_project_id, c.path, r.number, p.key FROM browser_jobs j JOIN code_projects c ON c.id = j.code_project_id
         JOIN test_runs r ON r.id = j.run_id JOIN projects p ON p.id = r.project_id
         WHERE ${MINE} AND j.status = 'queued' ORDER BY j.created_at, lower(c.name) LIMIT 1`, mine);
      if (!next[0]) return { read, plan, run: null };
      const n = next[0];
      const { rows: jobs } = await tx.query(
        `UPDATE browser_jobs SET claimed_by = $3 WHERE run_id = $1 AND code_project_id = $2 AND status = 'queued' RETURNING id, code->>'key' AS key`, [n.run_id, n.code_project_id, runner]);
      return { read, plan, run: { id: n.run_id, ref: formatRef('run', n.key, n.number), project: { id: n.code_project_id, path: n.path }, jobs } };
    });
  }

  /** The tests a runner read in a project. */
  async listing(ctx: RequestContext, id: string, dto: CodeListingDto) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<CodeProjectRow>(
        `SELECT c.* FROM code_projects c JOIN projects p ON p.id = c.project_id WHERE c.id = $1 AND p.workspace_id = $2 AND c.user_id = $3 FOR UPDATE OF c`, [id, ctx.workspaceId, ctx.userId]);
      if (!rows[0]) throw new NotFoundException('that git project is not here any more');
      if (dto.error) {
        // The tests it had stay, as nothing says that they are gone.
        await tx.query(`UPDATE code_projects SET status = 'failed', problems = $2 WHERE id = $1`, [id, JSON.stringify([dto.error])]);
        return { kept: 0 };
      }
      const tests = [...new Map(dto.tests.map((t) => [t.key, t])).values()].map((t, position) => ({ ...t, ci_key: t.ciKey ?? null, position }));
      await tx.query(
        `INSERT INTO code_tests AS t (code_project_id, key, ci_key, tool, dir, file, line, titles, variant, position)
         SELECT $1, n.* FROM jsonb_to_recordset($2::jsonb) AS n(key text, ci_key text, tool text, dir text, file text, line int, titles jsonb, variant text, position int)
         ON CONFLICT (code_project_id, key) DO UPDATE SET ci_key = excluded.ci_key, tool = excluded.tool, dir = excluded.dir, file = excluded.file, line = excluded.line,
           titles = excluded.titles, variant = excluded.variant, position = excluded.position`, [id, JSON.stringify(tests)]);
      await tx.query('DELETE FROM code_tests WHERE code_project_id = $1 AND NOT (key = ANY($2))', [id, tests.map((t) => t.key)]);
      await tx.query(
        `UPDATE code_projects SET status = 'ready', problems = $2, branch = coalesce($3, branch), commit_sha = coalesce($4, commit_sha), tools = coalesce($5, tools), site = $6, read_at = now() WHERE id = $1`,
        [id, JSON.stringify(dto.problems), dto.branch ?? null, dto.commit ?? null, dto.tools ? JSON.stringify(dto.tools) : null, dto.site ?? null]);
      return { kept: tests.length };
    });
  }

  /** A test begins, or begins again. */
  async begin(ctx: RequestContext, id: string) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `UPDATE browser_jobs j SET status = 'running', claimed_at = now(), plan = '[]' FROM code_projects c, projects p
         WHERE j.id = $1 AND j.workspace_id = $2 AND c.id = j.code_project_id AND c.user_id = $3 AND p.id = c.project_id
           AND 'execute_tests' = ANY(project_permissions(p.id, $3)) AND j.status <> 'done' RETURNING j.run_id, j.test_case_id`, [id, ctx.workspaceId, ctx.userId]);
      if (!rows[0]) throw new NotFoundException('this test is not waiting for this runner');
      const old = [rows[0].run_id, rows[0].test_case_id];
      for (const table of ['result_moves', 'result_shots']) {
        await tx.query(`DELETE FROM ${table} WHERE result_id IN (SELECT id FROM test_results WHERE run_id = $1 AND test_case_id = $2)`, old);
      }
      return { ok: true };
    });
  }

  /** The words of the steps a running test came to. */
  async steps(ctx: RequestContext, id: string, dto: CodeStepsDto) {
    const job = await this.browser.runningJob(ctx, id);
    const plan = job.plan as { index: number }[];
    if (plan.length + dto.steps.length > 1000) throw new BadRequestException('a test has up to 1000 steps');
    if (dto.steps.some((s, i) => s.index !== plan.length + i + 1)) throw new BadRequestException('send the steps in order');
    const more = dto.steps.map((s) => ({ index: s.index, action: s.action, expected: '', actions: [] }));
    await this.db.query('UPDATE browser_jobs SET plan = plan || $2::jsonb WHERE id = $1 AND code IS NOT NULL', [id, JSON.stringify(more)]);
    return { ok: true };
  }
}
