import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { AiService } from '../ai/ai.service.js';
import { environmentOf, openLogin, openVariables, type Variable } from '../browser/environments.js';
import { firstSteps } from '../browser/first-steps.js';
import { type CaseStep, planCase, resolveUrl, VARIABLE, variablesNeeded, nameThem } from '../browser/steps.js';
import { ANSWERS_LOGIN } from '../browser/runner-version.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { stepsForEveryRow } from '../testing/case-data.js';
import { TestingService } from '../testing/testing.service.js';
import { JOURNEYS_SYSTEM, JourneysSchema, journeysPrompt, keepReal, PageSchema, type Problem, SeenSchema, type SeenPage } from './drafts.js';
import type { ExplorationResultDto, ExploreDto } from './dto.js';
import { renameTarget } from './heals.js';
import { type Draft, pageNames, possibleTests, quoted, repeated, routeOf, sectionsOf } from './possible.js';
import { SuitesService } from './suites.service.js';

/** A runner that went quiet for this long isn't coming back. */
const STALE = "interval '15 minutes'";
/** Drafts a model may add to one exploration. */
const MAX_AI_DRAFTS = 40;
/** Explorations of a project that keep the pictures of their pages. */
const KEEP_PICTURES = 5;
const PRIORITY = { 1: 'high', 2: 'medium', 3: 'low' } as const;

const LIST = `x.id, x.base_url AS "baseUrl", x.start_path AS "startPath", x.max_pages AS "maxPages", x.goal, x.status, x.error, x.created_by AS "createdBy",
  x.created_at AS "createdAt", x.finished_at AS "finishedAt", e.name AS environment, jsonb_array_length(x.pages) AS "pageCount",
  jsonb_array_length(x.problems) AS "problemCount", x.pages_left AS "pagesLeft", x.environment_id AS "environmentId",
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
    const [{ rows: drafts }, { rows: pictures }] = await Promise.all([
      this.db.query(
        `SELECT d.id, d.title, d.why, d.steps, d.written_by AS "writtenBy", d.status, d.decided_by AS "decidedBy", d.page, d.section, d.kind, d.priority, d.ready, c.number,
           CASE WHEN d.status = 'waiting' THEN (SELECT h.number FROM test_cases h WHERE h.project_id = $2 AND h.deleted_at IS NULL AND lower(h.title) = lower(d.title) LIMIT 1) END AS had
         FROM exploration_drafts d LEFT JOIN test_cases c ON c.id = d.test_case_id WHERE d.exploration_id = $1 ORDER BY d.position`, [id, project.id]),
      this.db.query<{ id: string; path: string }>('SELECT id, path FROM exploration_pictures WHERE exploration_id = $1', [id]),
    ]);
    const { firstSteps, ...x } = rows[0];
    const seen = z.array(PageSchema).parse(x.pages);
    const again = repeated(seen);
    const names = pageNames(seen);
    const ref = (number: number | null) => (number ? formatRef('case', project.key, number) : null);
    return {
      ...x as { problems: Problem[]; status: string; goal: string },
      pages: seen.map((p, n) => ({
        ...p, name: names.get(p)!, picture: pictures.find((q) => q.path === p.path)?.id ?? null,
        sections: sectionsOf(p).map((s, i) => ({ ...s, sameAs: again[n][i] })),
      })),
      stepsBefore: (firstSteps as CaseStep[]).length,
      drafts: drafts.map(({ number, had, ...d }) => ({ ...d, route: routeOf(d.steps, seen), caseRef: ref(number), had: ref(had) })),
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
    const first = dto.firstCaseRef ? await firstSteps(this.db, project, dto.firstCaseRef, environment) : null;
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

  async claim(ctx: RequestContext, runner: string, version: number) {
    const x = await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT x.id, x.base_url, x.start_path, x.max_pages, x.first_steps, e.variables, e.login, e.base_url AS site FROM app_explorations x
         JOIN projects p ON p.id = x.project_id LEFT JOIN test_environments e ON e.id = x.environment_id
         WHERE p.workspace_id = $1 AND 'execute_tests' = ANY(project_permissions(p.id, $2))
           AND (x.status = 'queued' OR (x.status = 'running' AND x.claimed_at < now() - ${STALE}))
         ORDER BY x.created_at LIMIT 1 FOR UPDATE OF x SKIP LOCKED`, [ctx.workspaceId, ctx.userId]);
      if (rows[0]?.login && version < ANSWERS_LOGIN) {
        await tx.query(`UPDATE app_explorations SET status = 'failed', error = $2, finished_at = now() WHERE id = $1`, [
          rows[0].id, `The runner ${runner} is too old to answer the login this site asks the browser for. Update Trace on its computer, start it again, and explore once more.`]);
        return null;
      }
      if (rows[0]) await tx.query(`UPDATE app_explorations SET status = 'running', claimed_by = $2, claimed_at = now(), pages = '[]' WHERE id = $1`, [rows[0].id, runner]);
      return rows[0];
    });
    if (!x) return { exploration: null };
    const steps = planCase(x.first_steps).steps;
    const { values, secrets } = openVariables((x.variables ?? []) as Variable[], [...JSON.stringify(steps).matchAll(VARIABLE)].map((m) => m[1]));
    return { exploration: { id: x.id, baseUrl: x.base_url, startPath: x.start_path, maxPages: x.max_pages, steps, variables: values, secrets, ...openLogin(x.login, x.site) } };
  }

  /** Locks an exploration its runner works on. */
  private async running(tx: { query: DbService['query'] }, ctx: RequestContext, id: string) {
    const { rows } = await tx.query(
      `SELECT x.id, x.status, x.project_id FROM app_explorations x JOIN projects p ON p.id = x.project_id
       WHERE x.id = $1 AND p.workspace_id = $2 AND 'execute_tests' = ANY(project_permissions(p.id, $3)) FOR UPDATE OF x`, [id, ctx.workspaceId, ctx.userId]);
    if (!rows[0]) throw new NotFoundException('exploration not found');
    if (rows[0].status !== 'running') throw new ConflictException('this exploration is not running; claim it first');
    return rows[0];
  }

  /** One page, so a person can watch the app being walked through. The report at the end has them all again. */
  async addPage(ctx: RequestContext, id: string, page: object) {
    const seen = PageSchema.safeParse(page);
    if (!seen.success) throw new BadRequestException(`the page can't be read: ${seen.error.issues[0].path.join('.')} ${seen.error.issues[0].message}`);
    await this.db.tx(async (tx) => {
      await this.running(tx, ctx, id);
      await tx.query('UPDATE app_explorations SET pages = pages || $2::jsonb, claimed_at = now() WHERE id = $1 AND jsonb_array_length(pages) < 50', [id, JSON.stringify([seen.data])]);
    });
  }

  async addPicture(ctx: RequestContext, id: string, path: string | undefined, type: string | undefined, data: Buffer) {
    if (type?.split(';')[0].trim() !== 'image/jpeg' || !Buffer.isBuffer(data) || !data.length) throw new BadRequestException('send the picture as a JPEG');
    if (!path || path.length > 2000) throw new BadRequestException('say which page it is of, with ?path=');
    await this.db.tx(async (tx) => {
      await this.running(tx, ctx, id);
      await tx.query(
        `INSERT INTO exploration_pictures (exploration_id, path, data) SELECT $1, $2, $3 WHERE (SELECT count(*) FROM exploration_pictures WHERE exploration_id = $1) < 50
         ON CONFLICT (exploration_id, path) DO UPDATE SET data = excluded.data`, [id, path, data]);
    });
  }

  async picture(ctx: RequestContext, id: string): Promise<Buffer> {
    const { rows } = await this.db.query<{ data: Buffer }>(
      `SELECT g.data FROM exploration_pictures g JOIN app_explorations x ON x.id = g.exploration_id JOIN projects p ON p.id = x.project_id
       WHERE g.id = $1 AND p.workspace_id = $2 AND 'browse' = ANY(project_permissions(p.id, $3))`, [id, ctx.workspaceId, ctx.userId]);
    if (!rows[0]) throw new NotFoundException('picture not found');
    return rows[0].data;
  }

  /** What the runner saw. The rules draft tests from it right away. */
  async report(ctx: RequestContext, id: string, dto: ExplorationResultDto) {
    const seen = SeenSchema.safeParse({ pages: dto.pages ?? [], problems: dto.problems ?? [] });
    if (!seen.success) throw new BadRequestException(`pages or problems can't be read: ${seen.error.issues[0].path.join('.')} ${seen.error.issues[0].message}`);
    const { pages, problems } = seen.data;
    return this.db.tx(async (tx) => {
      const x = await this.running(tx, ctx, id);
      const error = dto.error ?? (pages.length ? null : 'The runner saw no pages.');
      await tx.query(`UPDATE app_explorations SET status = $2, pages = $3, problems = $4, error = $5, pages_left = $6, finished_at = now() WHERE id = $1`, [
        id, error ? 'failed' : 'done', JSON.stringify(pages), JSON.stringify(problems), error, dto.left ?? 0,
      ]);
      await tx.query(
        `DELETE FROM exploration_pictures WHERE exploration_id IN (SELECT id FROM app_explorations WHERE project_id = $1 ORDER BY created_at DESC OFFSET ${KEEP_PICTURES})`, [x.project_id]);
      const drafts = error ? [] : possibleTests(pages);
      await this.addDrafts(tx, id, drafts, 'rules');
      return { status: error ? 'failed' : 'done', drafts: drafts.length };
    });
  }

  private async addDrafts(tx: { query: DbService['query'] }, id: string, drafts: Draft[], by: 'rules' | 'ai') {
    const { rows } = await tx.query<{ n: number }>('SELECT coalesce(max(position), 0)::int AS n FROM exploration_drafts WHERE exploration_id = $1', [id]);
    for (const [i, d] of drafts.entries()) {
      await tx.query(
        `INSERT INTO exploration_drafts (exploration_id, position, title, why, steps, written_by, page, section, kind, priority, ready)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, rows[0].n + i + 1, d.title, d.why, JSON.stringify(d.steps), by, d.page, d.section, d.kind, d.priority, d.ready]);
    }
  }

  /** Asks the team's model for journeys over the pages that were seen, and keeps those a runner can follow. */
  async aiDrafts(ctx: RequestContext, key: string, id: string) {
    const x = await this.exploration(ctx, key, id);
    if (x.status !== 'done') throw new BadRequestException('explore the app first');
    if (x.drafts.filter((d) => d.writtenBy === 'ai').length >= MAX_AI_DRAFTS) throw new BadRequestException('this exploration has enough drafts; decide on those first');
    const have = x.drafts.map((d) => d.title as string);
    const answer = await this.ai.ask(ctx, {
      feature: 'app_journeys', projectKey: key.toUpperCase(), schema: JourneysSchema, system: JOURNEYS_SYSTEM, prompt: journeysPrompt(x.pages, x.goal, have), task: 'draft tests for this app',
    });
    const { kept, dropped } = keepReal(answer.output.cases, x.pages, have);
    await this.db.tx((tx) => this.addDrafts(tx as unknown as { query: DbService['query'] }, id, kept, 'ai'));
    return { added: kept.length, dropped, model: answer.model };
  }

  /** What a person says the page should show at the end of a test, which a runner that presses nothing can't know. */
  async answer(ctx: RequestContext, key: string, id: string, draftId: string, sees: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const text = quoted(sees.replace(/\s+/g, ' ').trim());
    if (!text) throw new BadRequestException('use one kind of quotes, not both');
    const { rowCount } = await this.db.query(
      `UPDATE exploration_drafts d SET ready = true, steps = jsonb_set(d.steps, ARRAY[(jsonb_array_length(d.steps) - 1)::text, 'expected'], to_jsonb($4::text)) FROM app_explorations x
       WHERE d.id = $1 AND d.exploration_id = $2 AND x.id = d.exploration_id AND x.project_id = $3 AND d.status = 'waiting' AND (NOT d.ready OR d.steps->-1->>'expected' LIKE 'See %')`,
      [draftId, id, project.id, `See ${text}`]);
    if (!rowCount) throw new NotFoundException('that draft is not waiting for an answer');
    return { ready: true };
  }

  /** Makes test cases of drafts a person accepted. The steps followed before exploring come first in each. */
  async accept(ctx: RequestContext, key: string, id: string, ids: string[], suiteId?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (suiteId) await this.suites.suite(ctx, key, suiteId);
    const accepted: string[] = [];
    const runnable: string[] = [];
    const failed: { id: string; title: string; reason: string }[] = [];
    for (const draftId of ids) {
      // Taken first, so two people accepting at once make one case.
      const { rows } = await this.db.query(
        `UPDATE exploration_drafts d SET status = 'accepted', decided_by = $4, decided_at = now() FROM app_explorations x
         WHERE d.id = $1 AND d.exploration_id = $2 AND x.id = d.exploration_id AND x.project_id = $3 AND d.status = 'waiting' RETURNING d.title, d.why, d.steps, d.priority, d.ready, x.first_steps`,
        [draftId, id, project.id, ctx.actor]);
      if (!rows[0]) continue;
      const d = rows[0];
      try {
        const steps = [...(d.first_steps as CaseStep[]), ...(d.steps as CaseStep[])].map((s) => ({ action: s.action, expected: s.expected ?? '', ...(s.data ? { data: s.data } : {}) }));
        const made = await this.testing.createCase(ctx, project.key, { title: d.title, objective: d.why, steps, tags: ['explored'], priority: PRIORITY[d.priority as 1 | 2 | 3], type: d.ready ? 'automated' : 'functional' });
        const caseId = (made as unknown as { id: string }).id;
        await this.db.tx(async (tx) => {
          await tx.query('UPDATE exploration_drafts SET test_case_id = $2 WHERE id = $1', [draftId, caseId]);
          if (suiteId) await this.suites.addCases(tx, project.id, suiteId, [caseId]);
        });
        accepted.push(made.ref);
        if (d.ready) runnable.push(made.ref);
      } catch (e) {
        await this.db.query(`UPDATE exploration_drafts SET status = 'waiting', decided_by = NULL, decided_at = NULL WHERE id = $1 AND test_case_id IS NULL`, [draftId]);
        failed.push({ id: draftId, title: d.title, reason: (e as Error).message });
      }
    }
    return { accepted, runnable, failed };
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
