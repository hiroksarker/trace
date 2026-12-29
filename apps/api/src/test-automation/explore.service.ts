import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AiService } from '../ai/ai.service.js';
import { environmentOf, openVariables, type Variable } from '../browser/environments.js';
import { type CaseStep, planCase, resolveUrl, VARIABLE, variablesNeeded, nameThem } from '../browser/steps.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { stepsForEveryRow } from '../testing/case-data.js';
import { TestingService } from '../testing/testing.service.js';
import { type Draft, draftFromPages, JOURNEYS_SYSTEM, JourneysSchema, journeysPrompt, keepReal, MAX_DRAFTS, type Problem, SeenSchema, type SeenPage } from './drafts.js';
import type { ExplorationResultDto, ExploreDto } from './dto.js';
import { renameTarget } from './heals.js';
import { SuitesService } from './suites.service.js';

/** A runner that went quiet for this long isn't coming back. */
const STALE = "interval '15 minutes'";

const LIST = `x.id, x.base_url AS "baseUrl", x.start_path AS "startPath", x.max_pages AS "maxPages", x.goal, x.status, x.error, x.created_by AS "createdBy",
  x.created_at AS "createdAt", x.finished_at AS "finishedAt", e.name AS environment, jsonb_array_length(x.pages) AS "pageCount",
  jsonb_array_length(x.problems) AS "problemCount",
  (SELECT count(*)::int FROM exploration_drafts d WHERE d.exploration_id = x.id AND d.status = 'waiting') AS waiting`;

/** Tests drafted from the app itself, and steps healed while they run. A person decides on both. */
@Injectable()
export class ExploreService {
  constructor(
    private readonly db: DbService,
    private readonly ai: AiService,
    private readonly testing: TestingService,
    private readonly suites: SuitesService,
  ) {}

  // ---- exploring ----

  async explorations(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT ${LIST} FROM app_explorations x LEFT JOIN test_environments e ON e.id = x.environment_id WHERE x.project_id = $1 ORDER BY x.created_at DESC LIMIT 30`, [project.id]);
    return rows;
  }

  async exploration(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT ${LIST}, x.pages, x.problems, x.first_steps AS "firstSteps" FROM app_explorations x LEFT JOIN test_environments e ON e.id = x.environment_id
       WHERE x.id = $1 AND x.project_id = $2`, [id, project.id]);
    if (!rows[0]) throw new NotFoundException('that exploration is not in this project');
    const { rows: drafts } = await this.db.query(
      `SELECT d.id, d.title, d.why, d.steps, d.written_by AS "writtenBy", d.status, d.decided_by AS "decidedBy", c.number
       FROM exploration_drafts d LEFT JOIN test_cases c ON c.id = d.test_case_id WHERE d.exploration_id = $1 ORDER BY d.position`, [id]);
    const { firstSteps, ...x } = rows[0];
    return {
      ...x as { pages: SeenPage[]; problems: Problem[]; status: string; goal: string },
      stepsBefore: (firstSteps as CaseStep[]).length,
      drafts: drafts.map(({ number, ...d }) => ({ ...d, caseRef: number ? formatRef('case', project.key, number) : null })),
    };
  }

  async explore(ctx: RequestContext, key: string, dto: ExploreDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const environment = dto.environmentId ? await environmentOf(this.db, project.id, dto.environmentId) : null;
    const baseUrl = environment?.base_url ?? dto.baseUrl;
    if (!baseUrl) throw new BadRequestException('give an address or an environment');
    try {
      resolveUrl(dto.startPath ?? '/', baseUrl);
    } catch {
      throw new BadRequestException('the address must start with http:// or https://');
    }
    let first: { id: string; steps: CaseStep[] } | null = null;
    if (dto.firstCaseRef) {
      const { key: k, number } = parseRef('case', dto.firstCaseRef);
      const { rows } = await this.db.query('SELECT id, steps, data_table FROM test_cases WHERE project_id = $1 AND number = $2 AND deleted_at IS NULL', [project.id, number]);
      if (k !== project.key || !rows[0]) throw new NotFoundException(`${dto.firstCaseRef} not found`);
      first = { id: rows[0].id, steps: stepsForEveryRow(rows[0].steps, rows[0].data_table && { ...rows[0].data_table, rows: rows[0].data_table.rows.slice(0, 1) }) };
      const plan = planCase(first.steps);
      if (!first.steps.length || plan.problems.length) {
        throw new BadRequestException(`a runner can't follow ${dto.firstCaseRef}: ${plan.problems[0] ? `step ${plan.problems[0].index}: ${plan.problems[0].reason}` : 'it has no steps'}`);
      }
      const missing = variablesNeeded(plan.steps).filter((v) => !environment?.variables.some((x) => x.name === v));
      if (missing.length) throw new BadRequestException(`${dto.firstCaseRef} uses ${nameThem(missing)}, which the environment doesn't have`);
    }
    const id = await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO app_explorations (project_id, environment_id, base_url, start_path, max_pages, goal, first_case_id, first_steps, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [project.id, environment?.id ?? null, baseUrl, dto.startPath ?? '/', dto.maxPages ?? 15, dto.goal?.trim() ?? '', first?.id ?? null, JSON.stringify(first?.steps ?? []), ctx.actor]);
      await recordHistory(tx, {
        projectId: project.id, entityType: 'app_exploration', entityId: rows[0].id, actor: ctx.actor, action: 'created', changes: { baseUrl, startPath: dto.startPath ?? '/' },
      });
      return rows[0].id as string;
    });
    return this.exploration(ctx, key, id);
  }

  async claim(ctx: RequestContext, runner: string) {
    const x = await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT x.id, x.base_url, x.start_path, x.max_pages, x.first_steps, e.variables FROM app_explorations x
         JOIN projects p ON p.id = x.project_id LEFT JOIN test_environments e ON e.id = x.environment_id
         WHERE p.workspace_id = $1 AND 'execute_tests' = ANY(project_permissions(p.id, $2))
           AND (x.status = 'queued' OR (x.status = 'running' AND x.claimed_at < now() - ${STALE}))
         ORDER BY x.created_at LIMIT 1 FOR UPDATE OF x SKIP LOCKED`, [ctx.workspaceId, ctx.userId]);
      if (rows[0]) await tx.query(`UPDATE app_explorations SET status = 'running', claimed_by = $2, claimed_at = now() WHERE id = $1`, [rows[0].id, runner]);
      return rows[0];
    });
    if (!x) return { exploration: null };
    const steps = planCase(x.first_steps).steps;
    const { values, secrets } = openVariables((x.variables ?? []) as Variable[], [...JSON.stringify(steps).matchAll(VARIABLE)].map((m) => m[1]));
    return { exploration: { id: x.id, baseUrl: x.base_url, startPath: x.start_path, maxPages: x.max_pages, steps, variables: values, secrets } };
  }

  /** What the runner saw. The rules draft tests from it right away. */
  async report(ctx: RequestContext, id: string, dto: ExplorationResultDto) {
    const seen = SeenSchema.safeParse({ pages: dto.pages ?? [], problems: dto.problems ?? [] });
    if (!seen.success) throw new BadRequestException(`pages or problems can't be read: ${seen.error.issues[0].path.join('.')} ${seen.error.issues[0].message}`);
    const { pages, problems } = seen.data;
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT x.id, x.status FROM app_explorations x JOIN projects p ON p.id = x.project_id
         WHERE x.id = $1 AND p.workspace_id = $2 AND 'execute_tests' = ANY(project_permissions(p.id, $3)) FOR UPDATE OF x`, [id, ctx.workspaceId, ctx.userId]);
      if (!rows[0]) throw new NotFoundException('exploration not found');
      if (rows[0].status !== 'running') throw new ConflictException('this exploration is not running; claim it first');
      const error = dto.error ?? (pages.length ? null : 'The runner saw no pages.');
      await tx.query(`UPDATE app_explorations SET status = $2, pages = $3, problems = $4, error = $5, finished_at = now() WHERE id = $1`, [
        id, error ? 'failed' : 'done', JSON.stringify(pages), JSON.stringify(problems), error,
      ]);
      const drafts = error ? [] : draftFromPages(pages);
      await this.addDrafts(tx, id, drafts, 'rules');
      return { status: error ? 'failed' : 'done', drafts: drafts.length };
    });
  }

  private async addDrafts(tx: { query: DbService['query'] }, id: string, drafts: Draft[], by: 'rules' | 'ai') {
    const { rows } = await tx.query<{ n: number }>('SELECT coalesce(max(position), 0)::int AS n FROM exploration_drafts WHERE exploration_id = $1', [id]);
    for (const [i, d] of drafts.entries()) {
      await tx.query('INSERT INTO exploration_drafts (exploration_id, position, title, why, steps, written_by) VALUES ($1, $2, $3, $4, $5, $6)', [
        id, rows[0].n + i + 1, d.title, d.why, JSON.stringify(d.steps), by,
      ]);
    }
  }

  /** Asks the team's model for journeys over the pages that were seen, and keeps those a runner can follow. */
  async aiDrafts(ctx: RequestContext, key: string, id: string) {
    const x = await this.exploration(ctx, key, id);
    if (x.status !== 'done') throw new BadRequestException('explore the app first');
    if (x.drafts.length >= MAX_DRAFTS * 2) throw new BadRequestException('this exploration has enough drafts; decide on those first');
    const have = x.drafts.map((d) => d.title as string);
    const answer = await this.ai.ask(ctx, {
      feature: 'app_journeys', projectKey: key.toUpperCase(), schema: JourneysSchema, system: JOURNEYS_SYSTEM, prompt: journeysPrompt(x.pages, x.goal, have), task: 'draft tests for this app',
    });
    const { kept, dropped } = keepReal(answer.output.cases, x.pages, have);
    await this.db.tx((tx) => this.addDrafts(tx as unknown as { query: DbService['query'] }, id, kept, 'ai'));
    return { added: kept.length, dropped, model: answer.model };
  }

  /** Makes test cases of drafts a person accepted. The steps followed before exploring come first in each. */
  async accept(ctx: RequestContext, key: string, id: string, ids: string[], suiteId?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (suiteId) await this.suites.suite(ctx, key, suiteId);
    const accepted: string[] = [];
    const failed: { id: string; title: string; reason: string }[] = [];
    for (const draftId of ids) {
      // Taken first, so two people accepting at once make one case.
      const { rows } = await this.db.query(
        `UPDATE exploration_drafts d SET status = 'accepted', decided_by = $4, decided_at = now() FROM app_explorations x
         WHERE d.id = $1 AND d.exploration_id = $2 AND x.id = d.exploration_id AND x.project_id = $3 AND d.status = 'waiting' RETURNING d.title, d.why, d.steps, x.first_steps`,
        [draftId, id, project.id, ctx.actor]);
      if (!rows[0]) continue;
      const d = rows[0];
      try {
        const steps = [...(d.first_steps as CaseStep[]), ...(d.steps as CaseStep[])].map((s) => ({ action: s.action, expected: s.expected ?? '', ...(s.data ? { data: s.data } : {}) }));
        const made = await this.testing.createCase(ctx, project.key, { title: d.title, objective: d.why, steps, tags: ['explored'], type: 'automated' });
        const caseId = (made as unknown as { id: string }).id;
        await this.db.tx(async (tx) => {
          await tx.query('UPDATE exploration_drafts SET test_case_id = $2 WHERE id = $1', [draftId, caseId]);
          if (suiteId) await this.suites.addCases(tx, project.id, suiteId, [caseId]);
        });
        accepted.push(made.ref);
      } catch (e) {
        await this.db.query(`UPDATE exploration_drafts SET status = 'waiting', decided_by = NULL, decided_at = NULL WHERE id = $1 AND test_case_id IS NULL`, [draftId]);
        failed.push({ id: draftId, title: d.title, reason: (e as Error).message });
      }
    }
    return { accepted, failed };
  }

  async reject(ctx: RequestContext, key: string, id: string, ids: string[]) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rowCount } = await this.db.query(
      `UPDATE exploration_drafts d SET status = 'rejected', decided_by = $4, decided_at = now() FROM app_explorations x
       WHERE d.id = ANY($1::uuid[]) AND d.exploration_id = $2 AND x.id = d.exploration_id AND x.project_id = $3 AND d.status = 'waiting'`, [ids, id, project.id, ctx.actor]);
    return { rejected: rowCount ?? 0 };
  }

  // ---- healed steps ----

  async heals(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT h.id, h.step, h.was, h.found, h.times, h.status, h.decided_by AS "decidedBy", h.decided_at AS "decidedAt", h.last_at AS "lastAt",
         c.number, c.title, t.number AS run,
         (SELECT e.value->>'shot' FROM test_results r, jsonb_array_elements(r.evidence) e
          WHERE r.run_id = h.run_id AND r.test_case_id = h.test_case_id AND (e.value->>'step')::int = h.step LIMIT 1) AS shot
       FROM step_heals h JOIN test_cases c ON c.id = h.test_case_id LEFT JOIN test_runs t ON t.id = h.run_id
       WHERE h.project_id = $1 AND c.deleted_at IS NULL AND (h.status = 'waiting' OR h.decided_at > now() - interval '30 days')
       ORDER BY h.status = 'waiting' DESC, coalesce(h.decided_at, h.last_at) DESC LIMIT 200`, [project.id]);
    return rows.map(({ number, run, ...h }) => ({ ...h, caseRef: formatRef('case', project.key, number), runRef: run ? formatRef('run', project.key, run) : null }));
  }

  private async decide(ctx: RequestContext, key: string, id: string, status: 'accepted' | 'dismissed') {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `UPDATE step_heals h SET status = $3, decided_by = $4, decided_at = now() FROM test_cases c
       WHERE h.id = $1 AND h.project_id = $2 AND h.status = 'waiting' AND c.id = h.test_case_id RETURNING h.was, h.found, c.number, c.steps`, [id, project.id, status, ctx.actor]);
    if (!rows[0]) throw new NotFoundException('someone already decided on that one');
    return { project, ...rows[0] as { was: string; found: string; number: number; steps: CaseStep[] & { shared?: string }[] } };
  }

  /** Writes the new name into the test case, and into shared steps when it comes from there. */
  async acceptHeal(ctx: RequestContext, key: string, id: string) {
    const h = await this.decide(ctx, key, id, 'accepted');
    const caseRef = formatRef('case', h.project.key, h.number);
    try {
      let changed = 0;
      const rename = <T extends CaseStep>(s: T): T => {
        const action = renameTarget(s.action, h.was, h.found);
        if (action === null) return s;
        changed++;
        return { ...s, action };
      };
      const steps = h.steps as (CaseStep & { shared?: string; part?: number })[];
      const own = steps.map((s) => (s.shared ? s : rename(s)));
      const ownChanged = changed;
      const sets = new Set(steps.filter((s) => s.shared && renameTarget(s.action, h.was, h.found) !== null).map((s) => s.shared!));
      if (sets.size) {
        for (const set of (await this.testing.sharedSteps(ctx, h.project.key)) as { id: string; title: string; steps: CaseStep[] }[]) {
          if (!sets.has(set.id)) continue;
          await this.testing.saveSharedSteps(ctx, h.project.key, { title: set.title, steps: set.steps.map(rename) }, set.id);
        }
      }
      if (!changed) {
        throw new BadRequestException(`no step of ${caseRef} says "${h.was}" in quotes; it may come from its test data, or was changed since. Edit the case by hand.`);
      }
      if (ownChanged) await this.testing.updateCase(ctx, caseRef, { steps: own });
      return { caseRef, changed };
    } catch (e) {
      await this.db.query(`UPDATE step_heals SET status = 'waiting', decided_by = NULL, decided_at = NULL WHERE id = $1`, [id]);
      throw e;
    }
  }

  async dismissHeal(ctx: RequestContext, key: string, id: string) {
    const h = await this.decide(ctx, key, id, 'dismissed');
    return { caseRef: formatRef('case', h.project.key, h.number) };
  }
}
