import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BrowserService } from '../browser/browser.service.js';
import { planCase } from '../browser/steps.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { cleanFeature } from '../testing/features.js';
import { TestingService } from '../testing/testing.service.js';
import { caseSteps, CodeMapSchema, planOf, type PlanStep } from './code-map.js';
import type { ChangePlanTestDto, CodeMapDto, RunPlanDto } from './code-plan.dto.js';

const PRIORITY = { 1: 'high', 2: 'medium', 3: 'low' } as const;

interface TestRow {
  id: string;
  use_case: string;
  title: string;
  goal: string;
  steps: PlanStep[];
  priority: 1 | 2 | 3;
  ready: boolean;
  test_case_id: string | null;
  case_steps: Written[] | null;
}
type Written = { action: string; expected: string };

/** The words of steps, to see whether two lists are the same. */
const words = (steps: Written[] | null | undefined) => JSON.stringify((steps ?? []).map((s) => [s.action, s.expected ?? '']));

/** Test plans made from the code: a runner reads what the pages hold, and the tests follow from that. */
@Injectable()
export class CodePlanService {
  constructor(
    private readonly db: DbService,
    private readonly browser: BrowserService,
    private readonly testing: TestingService,
  ) {}

  private async of(db: Queryable, ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await db.query<{ name: string }>('SELECT name FROM code_projects WHERE id = $1 AND project_id = $2', [id, project.id]);
    if (!rows[0]) throw new NotFoundException('that git project is not in this project');
    return { project, name: rows[0].name };
  }

  async plan(ctx: RequestContext, key: string, id: string) {
    const { project } = await this.of(this.db, ctx, key, id);
    const { rows } = await this.db.query(
      `SELECT l.status, l.error, l.map, coalesce(l.base_url, c.site) AS "baseUrl", l.environment_id AS "environmentId", l.read_at AS "readAt"
       FROM code_plans l JOIN code_projects c ON c.id = l.code_project_id WHERE l.code_project_id = $1`, [id]);
    if (!rows[0]) return null;
    const [{ rows: tests }, { rows: pictures }] = await Promise.all([
      this.db.query(
        `SELECT t.id, t.use_case AS "useCase", t.title, t.goal, t.steps, t.pages, t.priority, t.ready, t.edited, t.left_out AS "leftOut", t.gone, c.number,
                c.id IS NOT NULL AND t.case_steps IS NOT NULL AND (SELECT jsonb_agg(jsonb_build_array(s->>'action', coalesce(s->>'expected', '')) ORDER BY n) FROM jsonb_array_elements(c.steps) WITH ORDINALITY x(s, n))
                  IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_array(s->>'action', coalesce(s->>'expected', '')) ORDER BY n) FROM jsonb_array_elements(t.case_steps) WITH ORDINALITY x(s, n)) AS "caseChanged",
                coalesce((SELECT json_agg(x) FROM (
                  SELECT r.status, r.message, u.number, (SELECT (e->>'step')::int FROM jsonb_array_elements(r.evidence) e WHERE e->>'status' = 'failed' LIMIT 1) AS step
                  FROM test_results r JOIN test_runs u ON u.id = r.run_id WHERE r.test_case_id = c.id ORDER BY u.created_at DESC LIMIT 5) x), '[]') AS last
         FROM code_plan_tests t LEFT JOIN test_cases c ON c.id = t.test_case_id AND c.deleted_at IS NULL
         WHERE t.code_project_id = $1 ORDER BY t.position, t.title`, [id]),
      // How each page looked when one of these tests last opened it.
      this.db.query<{ id: string; path: string }>(
        `SELECT DISTINCT ON (g.path) g.id, g.path FROM run_pages g
         WHERE g.run_id IN (SELECT r.run_id FROM test_results r JOIN code_plan_tests t ON t.test_case_id = r.test_case_id WHERE t.code_project_id = $1)
         ORDER BY g.path, g.created_at DESC`, [id]),
    ]);
    return {
      ...rows[0],
      pictures,
      tests: tests.map(({ number, last, ...t }) => {
        const problem = planCase(caseSteps(t.steps as PlanStep[])).problems[0];
        return {
          ...t, caseRef: number ? formatRef('case', project.key, number) : null,
          /** Why a runner can't follow it as it is written. */
          problem: problem ? problem.reason : null,
          last: (last as { status: string; message: string | null; number: number; step: number | null }[]).map((l, i) => ({
            status: l.status, run: formatRef('run', project.key, l.number), ...(i ? {} : { message: l.message, line: l.step ? lineOf(t.steps as PlanStep[], l.step, l.message) : null }),
          })),
        };
      }),
    };
  }

  async make(ctx: RequestContext, key: string, id: string) {
    await this.db.tx(async (tx) => {
      const { project, name } = await this.of(tx, ctx, key, id);
      const { rows } = await tx.query<{ made: boolean }>(
        `INSERT INTO code_plans AS p (code_project_id, created_by) VALUES ($1, $2)
         ON CONFLICT (code_project_id) DO UPDATE SET status = 'waiting', error = NULL RETURNING p.xmax = 0 AS made`, [id, ctx.actor]);
      if (rows[0].made) await recordHistory(tx, { projectId: project.id, entityType: 'code_project', entityId: id, actor: ctx.actor, action: 'planned', changes: { name } });
    });
    return this.plan(ctx, key, id);
  }

  async change(ctx: RequestContext, key: string, id: string, testId: string, dto: ChangePlanTestDto) {
    await this.db.tx(async (tx) => {
      const { project } = await this.of(tx, ctx, key, id);
      const { rows } = await tx.query('SELECT title, goal, use_case, steps, ready FROM code_plan_tests WHERE id = $1 AND code_project_id = $2 FOR UPDATE', [testId, id]);
      const was = rows[0];
      if (!was) throw new NotFoundException('that test is no longer in the plan');
      const steps = dto.steps?.map((s) => ({ kind: s.kind, text: s.text.trim(), ...(s.at ? { at: s.at } : {}) }));
      if (steps?.some((s) => !s.text)) throw new BadRequestException('a step needs words');
      if (steps && steps[0].kind !== 'do') throw new BadRequestException('the first step has to be something to do');
      const edits = dto.title !== undefined || dto.goal !== undefined || dto.useCase !== undefined || !!steps;
      await tx.query(
        `UPDATE code_plan_tests SET title = coalesce($2, title), goal = coalesce($3, goal), use_case = coalesce($4, use_case), steps = coalesce($5, steps),
           ready = $6, edited = edited OR $7, left_out = coalesce($8, left_out) WHERE id = $1`,
        [testId, dto.title?.trim() ?? null, dto.goal?.trim() ?? null, dto.useCase?.trim() ?? null, steps ? JSON.stringify(steps) : null, steps ? steps.at(-1)!.kind === 'check' : was.ready, edits, dto.leftOut ?? null]);
      await recordHistory(tx, {
        projectId: project.id, entityType: 'code_plan_test', entityId: testId, actor: ctx.actor, action: 'updated',
        changes: { title: dto.title ?? was.title, ...(steps ? { steps: { from: was.steps, to: steps } } : {}), ...(dto.goal !== undefined ? { goal: dto.goal } : {}), ...(dto.useCase ? { useCase: dto.useCase } : {}), ...(dto.leftOut !== undefined ? { leftOut: dto.leftOut } : {}) },
      });
    });
    return this.plan(ctx, key, id);
  }

  async run(ctx: RequestContext, key: string, id: string, dto: RunPlanDto) {
    if (!dto.baseUrl && !dto.environmentId) throw new BadRequestException('give baseUrl or environmentId');
    const { project, name } = await this.of(this.db, ctx, key, id);
    const changed: { ref: string; steps: Written[]; id: string }[] = [];
    const refs = await this.db.tx(async (tx) => {
      const { rows: tests } = await tx.query<TestRow>(
        'SELECT * FROM code_plan_tests WHERE code_project_id = $1 AND id = ANY($2) AND NOT left_out ORDER BY position, title FOR UPDATE', [id, dto.ids]);
      if (tests.length !== new Set(dto.ids).size) throw new ConflictException('some of these tests are no longer in the plan; look at it again');
      const open = tests.find((t) => !t.ready);
      if (open) throw new BadRequestException(`say what the page should show at the end of "${open.title}" first`);
      const out: string[] = [];
      for (const t of tests) {
        const steps = caseSteps(t.steps);
        const { rows: known } = await tx.query<{ number: number; steps: Written[] }>('SELECT number, steps FROM test_cases WHERE id = $1 AND deleted_at IS NULL', [t.test_case_id]);
        if (known[0]) {
          const ref = formatRef('case', project.key, known[0].number);
          // A person's own changes to the case win over the plan.
          if (words(known[0].steps) === words(t.case_steps) && words(steps) !== words(t.case_steps)) changed.push({ ref, steps, id: t.id });
          out.push(ref);
          continue;
        }
        const { rows: counter } = await tx.query('UPDATE projects SET next_case_number = next_case_number + 1 WHERE id = $1 RETURNING next_case_number - 1 AS n', [project.id]);
        const { rows: made } = await tx.query(
          `INSERT INTO test_cases (project_id, number, title, objective, steps, tags, feature, case_type, priority, status, created_by)
           VALUES ($1, $2, $3, $4, $5, '{planned}', $6, 'automated', $7, 'approved', $8) RETURNING id`,
          [project.id, counter[0].n, t.title, t.goal, JSON.stringify(steps), cleanFeature(`${name.replace(/[/>]/g, ' ')} > ${t.use_case.replace(/[/>]/g, ' ')}`), PRIORITY[t.priority], ctx.actor]);
        await tx.query('UPDATE code_plan_tests SET test_case_id = $2, case_steps = $3 WHERE id = $1', [t.id, made[0].id, JSON.stringify(steps)]);
        await recordHistory(tx, { projectId: project.id, entityType: 'test_case', entityId: made[0].id, actor: ctx.actor, action: 'created', changes: { title: t.title, plan: name } });
        out.push(formatRef('case', project.key, counter[0].n));
      }
      await tx.query('UPDATE code_plans SET base_url = coalesce($2, base_url), environment_id = $3 WHERE code_project_id = $1', [id, dto.baseUrl ?? null, dto.environmentId ?? null]);
      return out;
    });
    for (const c of changed) {
      await this.testing.updateCase(ctx, c.ref, { steps: c.steps });
      await this.db.query('UPDATE code_plan_tests SET case_steps = $2 WHERE id = $1', [c.id, JSON.stringify(c.steps)]);
    }
    const r = await this.browser.start(ctx, key, {
      ...(dto.environmentId ? { environmentId: dto.environmentId } : { baseUrl: dto.baseUrl }), name: `Test plan of ${name}`.slice(0, 200), caseRefs: refs,
    }, false);
    return { run: r.run };
  }

  // ---- what the runner does ----

  /** Plans a runner should read the code for. */
  async waiting(tx: Queryable, mine: string, args: unknown[]) {
    const { rows } = await tx.query<{ id: string; path: string }>(
      `UPDATE code_plans l SET status = 'reading' FROM code_projects c JOIN projects p ON p.id = c.project_id
       WHERE c.id = l.code_project_id AND ${mine} AND l.status IN ('waiting', 'reading') RETURNING c.id, c.path`, args);
    return rows;
  }

  async read(ctx: RequestContext, id: string, dto: CodeMapDto) {
    const seen = dto.map ? CodeMapSchema.safeParse(dto.map) : null;
    if (seen && !seen.success) throw new BadRequestException(`the map can't be read: ${seen.error.issues[0].path.join('.')} ${seen.error.issues[0].message}`);
    if (!seen && !dto.error) throw new BadRequestException('send a map or an error');
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT l.code_project_id FROM code_plans l JOIN code_projects c ON c.id = l.code_project_id JOIN projects p ON p.id = c.project_id
         WHERE c.id = $1 AND p.workspace_id = $2 AND c.user_id = $3 AND 'execute_tests' = ANY(project_permissions(p.id, $3)) FOR UPDATE OF l`, [id, ctx.workspaceId, ctx.userId]);
      if (!rows[0]) throw new NotFoundException('nobody waits for a plan of that git project');
      if (!seen?.success) {
        // The plan it had stays.
        await tx.query(`UPDATE code_plans SET status = 'failed', error = $2 WHERE code_project_id = $1`, [id, dto.error]);
        return { tests: 0 };
      }
      const tests = planOf(seen.data).map(({ useCase, ...t }, position) => ({ ...t, use_case: useCase, position }));
      await tx.query(
        `INSERT INTO code_plan_tests AS t (code_project_id, key, position, use_case, title, goal, steps, pages, priority, ready)
         SELECT $1, n.* FROM jsonb_to_recordset($2::jsonb) AS n(key text, position int, use_case text, title text, goal text, steps jsonb, pages jsonb, priority smallint, ready boolean)
         ON CONFLICT (code_project_id, key) DO UPDATE SET position = excluded.position, pages = excluded.pages, priority = excluded.priority, gone = false,
           use_case = CASE WHEN t.edited THEN t.use_case ELSE excluded.use_case END, title = CASE WHEN t.edited THEN t.title ELSE excluded.title END,
           goal = CASE WHEN t.edited THEN t.goal ELSE excluded.goal END, steps = CASE WHEN t.edited THEN t.steps ELSE excluded.steps END,
           ready = CASE WHEN t.edited THEN t.ready ELSE excluded.ready END`, [id, JSON.stringify(tests)]);
      const keys = tests.map((t) => t.key);
      await tx.query('DELETE FROM code_plan_tests WHERE code_project_id = $1 AND NOT (key = ANY($2)) AND test_case_id IS NULL AND NOT edited', [id, keys]);
      await tx.query('UPDATE code_plan_tests SET gone = true WHERE code_project_id = $1 AND NOT (key = ANY($2))', [id, keys]);
      await tx.query(`UPDATE code_plans SET status = 'ready', error = NULL, map = $2, read_at = now() WHERE code_project_id = $1`, [id, JSON.stringify(seen.data)]);
      return { tests: tests.length };
    });
  }
}

/** Which line of the plan a step of the test case is about: a check that didn't hold, or what couldn't be done. */
export function lineOf(steps: PlanStep[], step: number, message: string | null): number | null {
  let n = 0;
  const mine = steps.map((s, i) => ({ s, i, step: s.kind === 'do' || !i ? ++n : n })).filter((x) => x.step === step);
  if (!mine.length) return null;
  const said = mine.find(({ s }) => s.kind === 'check' && [...s.text.matchAll(/"([^"]+)"|'([^']+)'/g)].some((m) => message?.includes(m[1] ?? m[2])));
  return (said ?? mine[0]).i;
}
