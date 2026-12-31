import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { accessFor } from '../access/access.guard.js';
import { BrowserService } from '../browser/browser.service.js';
import { environmentOf } from '../browser/environments.js';
import { variablesNeeded } from '../browser/steps.js';
import type { Role } from '../auth/auth.guard.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { sells } from '../core/licence.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { flipCount } from '../triage/classify.js';
import type { RunSuiteDto, ScheduleDto, SuiteDto } from './dto.js';
import { toPlaywright } from './playwright.js';
import { localDate, nextRun, type Schedule, validTimezone } from './when.js';

/** A schedule that hasn't had one passing test in this many runs is only making noise. */
const PAUSE_AFTER = 10;
/** A runner that asked for work within this long is there. */
const AWAKE = "interval '2 minutes'";

const COUNTS = `count(r.id)::int AS total, count(r.id) FILTER (WHERE r.status = 'passed')::int AS passed,
  count(r.id) FILTER (WHERE r.status = 'failed')::int AS failed, count(r.id) FILTER (WHERE r.status = 'blocked')::int AS blocked,
  count(r.id) FILTER (WHERE r.status = 'untested')::int AS untested`;

/** A suite's cases: the ones picked, and the ones with its tag. `$1` is the suite. */
const CASES = `SELECT c.id, c.number, c.title, c.status, EXISTS (SELECT 1 FROM test_suite_cases p WHERE p.suite_id = s.id AND p.test_case_id = c.id) AS picked
  FROM test_suites s JOIN test_cases c ON c.project_id = s.project_id AND c.deleted_at IS NULL
    AND (c.id IN (SELECT test_case_id FROM test_suite_cases WHERE suite_id = s.id) OR (s.tag IS NOT NULL AND s.tag = ANY(c.tags)))`;

interface ScheduleRow {
  id: string; project_id: string; suite_id: string; every: Schedule['every']; step: number; at_time: string; weekdays: number[]; month_day: number;
  timezone: string; starts_on: string; ends_on: string | null; enabled: boolean; paused_why: string | null; last_note: string | null;
  next_run_at: Date | null; last_run_at: Date | null; owner_id: string; created_by: string;
}
const SCHEDULE = `h.id, h.project_id, h.suite_id, h.every, h.step, h.at_time, h.weekdays, h.month_day, h.timezone, h.starts_on::text, h.ends_on::text,
  h.enabled, h.paused_why, h.last_note, h.next_run_at, h.last_run_at, h.owner_id, h.created_by`;

const timing = (h: Pick<ScheduleRow, 'every' | 'step' | 'at_time' | 'weekdays' | 'month_day' | 'timezone' | 'starts_on' | 'ends_on'>): Schedule => ({
  every: h.every, step: h.step, atTime: h.at_time, weekdays: h.weekdays, monthDay: h.month_day, timezone: h.timezone, startsOn: h.starts_on, endsOn: h.ends_on,
});
const presentSchedule = (h: ScheduleRow & { suite: string }) => ({
  id: h.id, suiteId: h.suite_id, suite: h.suite, ...timing(h), enabled: h.enabled, pausedWhy: h.paused_why, note: h.last_note,
  nextRunAt: h.enabled ? h.next_run_at : null, lastRunAt: h.last_run_at, createdBy: h.created_by,
});

/** Suites of automated tests, and the schedules that run them. */
@Injectable()
export class SuitesService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Test automation');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly db: DbService,
    private readonly browser: BrowserService,
  ) {}

  onModuleInit() {
    if (process.env.AUTOMATION_WORKER === 'off') return;
    this.timer = setInterval(() => void this.tick(), 20_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---- the overview ----

  /** How the project's automated tests are doing: runners, the last 30 days, flaky tests, and what waits for a person. */
  async overview(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [runners, queue, runs, results, waiting, pictures, schedules, counts] = await Promise.all([
      this.db.query(
        `SELECT name, version, seen_at AS "seenAt", seen_at > now() - ${AWAKE} AS awake FROM browser_runners
         WHERE workspace_id = $1 AND seen_at > now() - interval '7 days' ORDER BY seen_at DESC LIMIT 10`, [ctx.workspaceId]),
      this.db.query(
        `SELECT count(*) FILTER (WHERE j.status = 'queued')::int AS queued, count(*) FILTER (WHERE j.status = 'running')::int AS running,
           count(*) FILTER (WHERE j.status = 'queued' AND j.needs > coalesce((SELECT max(version) FROM browser_runners WHERE workspace_id = $2 AND seen_at > now() - ${AWAKE}), j.needs))::int AS outdated
         FROM browser_jobs j JOIN test_runs t ON t.id = j.run_id WHERE t.project_id = $1 AND j.status <> 'done' AND j.code IS NULL`, [project.id, ctx.workspaceId]),
      this.db.query(
        `SELECT t.number, t.name, t.created_at AS "at", t.completed_at AS "completedAt", s.name AS suite, t.schedule_id IS NOT NULL AS scheduled, ${COUNTS}
         FROM test_runs t LEFT JOIN test_results r ON r.run_id = t.id LEFT JOIN test_suites s ON s.id = t.suite_id
         WHERE t.project_id = $1 AND t.source = 'browser' AND t.created_at > now() - interval '30 days'
         GROUP BY t.id, s.name ORDER BY t.created_at DESC LIMIT 60`, [project.id]),
      this.db.query<{ number: number; title: string; history: string[] }>(
        `SELECT c.number, c.title, x.history FROM test_cases c JOIN LATERAL (
           SELECT array_agg(l.status ORDER BY l.recorded_at DESC) AS history FROM (
             SELECT r.status, r.recorded_at FROM test_results r JOIN test_runs t ON t.id = r.run_id
             WHERE r.test_case_id = c.id AND t.source = 'browser' AND r.status IN ('passed', 'failed') ORDER BY r.recorded_at DESC LIMIT 10) l) x ON x.history IS NOT NULL
         WHERE c.project_id = $1 AND c.deleted_at IS NULL AND 'failed' = ANY(x.history) AND 'passed' = ANY(x.history)`, [project.id]),
      this.db.query(`SELECT count(*)::int AS n FROM step_heals h JOIN test_cases c ON c.id = h.test_case_id WHERE h.project_id = $1 AND h.status = 'waiting' AND c.deleted_at IS NULL`, [project.id]),
      this.db.query(`SELECT count(*)::int AS n FROM test_pictures t JOIN test_cases c ON c.id = t.test_case_id WHERE t.project_id = $1 AND t.status IN ('new', 'changed') AND c.deleted_at IS NULL`, [project.id]),
      this.schedules(ctx, key),
      this.db.query(
        `SELECT (SELECT count(*)::int FROM test_suites WHERE project_id = $1) AS suites, (SELECT count(*)::int FROM test_environments WHERE project_id = $1) AS environments,
           (SELECT count(*)::int FROM exploration_drafts d JOIN app_explorations x ON x.id = d.exploration_id WHERE x.project_id = $1 AND d.status = 'waiting') AS drafts`, [project.id]),
    ]);
    return {
      runners: runners.rows,
      queue: queue.rows[0],
      runs: runs.rows.map(({ number, ...r }) => ({ ref: formatRef('run', project.key, number), ...r })),
      flaky: results.rows
        .map((c) => ({ ref: formatRef('case', project.key, c.number), title: c.title, history: c.history, flips: flipCount(c.history) }))
        .filter((c) => c.flips >= 3).sort((a, b) => b.flips - a.flips).slice(0, 8),
      heals: waiting.rows[0].n as number,
      pictures: pictures.rows[0].n as number,
      ...counts.rows[0] as { suites: number; environments: number; drafts: number },
      next: schedules.filter((s) => s.nextRunAt).sort((a, b) => +a.nextRunAt! - +b.nextRunAt!).slice(0, 5),
      paused: schedules.filter((s) => !s.enabled && s.pausedWhy).length,
    };
  }

  // ---- suites ----

  async suites(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT s.id, s.name, s.description, s.tag, s.heal, s.environment_id AS "environmentId", e.name AS environment, f.number AS first,
         (SELECT count(*)::int FROM (${CASES} WHERE s.id = o.id) x) AS cases,
         (SELECT count(*)::int FROM suite_schedules h WHERE h.suite_id = s.id AND h.enabled) AS schedules,
         coalesce((SELECT json_agg(x) FROM (
           SELECT t.number, t.created_at AS "at", ${COUNTS} FROM test_runs t LEFT JOIN test_results r ON r.run_id = t.id
           WHERE t.suite_id = s.id GROUP BY t.id ORDER BY t.created_at DESC LIMIT 12) x), '[]') AS runs
       FROM test_suites s JOIN test_suites o ON o.id = s.id LEFT JOIN test_environments e ON e.id = s.environment_id
       LEFT JOIN test_cases f ON f.id = s.first_case_id AND f.deleted_at IS NULL
       WHERE s.project_id = $1 ORDER BY lower(s.name)`,
      [project.id],
    );
    return rows.map(({ first, ...s }) => ({ ...s, firstCaseRef: first ? formatRef('case', project.key, first) : null, runs: s.runs.map(({ number, ...r }: { number: number }) => ({ ref: formatRef('run', project.key, number), ...r })) }));
  }

  private async suiteOf(db: Queryable, projectId: string, id: string) {
    const { rows } = await db.query(
      'SELECT s.*, c.number AS first_number, c.deleted_at IS NOT NULL AS first_gone FROM test_suites s LEFT JOIN test_cases c ON c.id = s.first_case_id WHERE s.id = $1 AND s.project_id = $2', [id, projectId]);
    if (!rows[0]) throw new NotFoundException('that suite is not in this project');
    return rows[0] as { id: string; name: string; description: string; tag: string | null; environment_id: string | null; heal: boolean; first_number: number | null; first_gone: boolean };
  }

  private async casesOf(db: Queryable, key: string, id: string) {
    const { rows } = await db.query<{ number: number; title: string; status: string; picked: boolean }>(`${CASES} WHERE s.id = $1 ORDER BY c.number`, [id]);
    return rows.map((c) => ({ ref: formatRef('case', key, c.number), title: c.title, status: c.status, picked: c.picked }));
  }

  async suite(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const s = await this.suiteOf(this.db, project.id, id);
    return {
      id: s.id, name: s.name, description: s.description, tag: s.tag, environmentId: s.environment_id, heal: s.heal,
      firstCaseRef: s.first_number && !s.first_gone ? formatRef('case', project.key, s.first_number) : null,
      cases: await this.casesOf(this.db, project.key, id),
    };
  }

  async saveSuite(ctx: RequestContext, key: string, dto: SuiteDto, id?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const tag = dto.tag?.trim() || null;
    const refs = [...new Set(dto.caseRefs ?? [])];
    if (!tag && !refs.length) throw new BadRequestException('a suite needs a tag or at least one test case');
    const numbers = refs.map((ref) => {
      const p = parseRef('case', ref);
      if (p.key !== project.key) throw new BadRequestException(`${ref} is not in ${project.key}`);
      return p.number;
    });
    const saved = await this.db.tx(async (tx) => {
      if (id) await this.suiteOf(tx, project.id, id);
      if (dto.environmentId) await environmentOf(tx, project.id, dto.environmentId);
      let first: number | null = null;
      if (dto.firstCaseRef) {
        const p = parseRef('case', dto.firstCaseRef);
        if (p.key !== project.key) throw new BadRequestException(`${dto.firstCaseRef} is not in ${project.key}`);
        first = p.number;
      }
      const { rows: signIn } = await tx.query('SELECT id FROM test_cases WHERE project_id = $1 AND number = $2 AND deleted_at IS NULL', [project.id, first]);
      if (first && !signIn[0]) throw new NotFoundException(`${dto.firstCaseRef} not found`);
      const values = [dto.name.trim(), dto.description?.trim() ?? '', tag, dto.environmentId ?? null, dto.heal ?? true, signIn[0]?.id ?? null];
      let suiteId: string;
      try {
        const { rows } = id
          ? await tx.query('UPDATE test_suites SET name = $2, description = $3, tag = $4, environment_id = $5, heal = $6, first_case_id = $7, updated_at = now() WHERE id = $1 RETURNING id', [id, ...values])
          : await tx.query('INSERT INTO test_suites (project_id, name, description, tag, environment_id, heal, first_case_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id', [project.id, ...values, ctx.actor]);
        suiteId = rows[0].id;
      } catch (err) {
        if ((err as { code?: string }).code === '23505') throw new ConflictException(`there is already a suite named "${dto.name.trim()}"`);
        throw err;
      }
      await tx.query('DELETE FROM test_suite_cases WHERE suite_id = $1', [suiteId]);
      const { rowCount } = await tx.query(
        'INSERT INTO test_suite_cases (suite_id, test_case_id) SELECT $1, id FROM test_cases WHERE project_id = $2 AND number = ANY($3::int[]) AND deleted_at IS NULL',
        [suiteId, project.id, numbers],
      );
      if (rowCount !== numbers.length) throw new NotFoundException('some of those test cases are gone; pick them again');
      await recordHistory(tx, {
        projectId: project.id, entityType: 'test_suite', entityId: suiteId, actor: ctx.actor, action: id ? 'updated' : 'created',
        changes: { name: dto.name.trim(), tag, cases: numbers.length, ...(dto.firstCaseRef ? { signsInWith: dto.firstCaseRef } : {}) },
      });
      return suiteId;
    });
    return this.suite(ctx, key, saved);
  }

  /** Puts more cases in a suite; ones it already has stay as they are. */
  async addCases(tx: Queryable, projectId: string, suiteId: string, caseIds: string[]) {
    await this.suiteOf(tx, projectId, suiteId);
    await tx.query('INSERT INTO test_suite_cases (suite_id, test_case_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [suiteId, caseIds]);
  }

  async deleteSuite(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return this.db.tx(async (tx) => {
      const s = await this.suiteOf(tx, project.id, id);
      await tx.query('DELETE FROM test_suites WHERE id = $1', [id]);
      await recordHistory(tx, { projectId: project.id, entityType: 'test_suite', entityId: id, actor: ctx.actor, action: 'deleted', changes: { name: s.name } });
      return { deleted: id };
    });
  }

  /** Runs a suite now; with `dryRun`, only says how its steps read. A model is never asked, so it costs nothing. */
  async run(ctx: RequestContext, key: string, id: string, dto: RunSuiteDto, dryRun: boolean, scheduleId?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const s = await this.suiteOf(this.db, project.id, id);
    const environmentId = dto.environmentId ?? s.environment_id;
    if (!environmentId) throw new BadRequestException(`${s.name} has no environment; choose where to run it`);
    const cases = await this.casesOf(this.db, project.key, id);
    if (!cases.length) throw new BadRequestException(`${s.name} has no test cases${s.tag ? ` with the tag "${s.tag}"` : ''}`);
    if (s.first_gone) throw new BadRequestException(`the test that ${s.name} signs in with is deleted; choose another`);
    const environment = await environmentOf(this.db, project.id, environmentId);
    return this.browser.start(
      ctx, project.key, { name: dto.name ?? `${s.name} on ${environment.name}`, environmentId, heal: s.heal, caseRefs: cases.map((c) => c.ref) }, dryRun, false,
      { suiteId: s.id, scheduleId, firstCaseRef: s.first_number ? formatRef('case', project.key, s.first_number) : undefined },
    );
  }

  /** The suite as a Playwright test file. */
  async playwright(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const s = await this.suiteOf(this.db, project.id, id);
    const cases = await this.casesOf(this.db, project.key, id);
    if (!cases.length) throw new BadRequestException(`${s.name} has no test cases`);
    const planned = await this.browser.plans(ctx, project.key, cases.map((c) => c.ref));
    const signIn = s.first_number && !s.first_gone ? (await this.browser.plans(ctx, project.key, [formatRef('case', project.key, s.first_number)]))[0] : undefined;
    const environment = s.environment_id ? await environmentOf(this.db, project.id, s.environment_id) : null;
    const variables = [...new Set([...planned, ...(signIn ? [signIn] : [])].flatMap((c) => variablesNeeded(c.plan.steps)))].sort();
    return { name: s.name, code: toPlaywright(s.name, environment?.base_url ?? null, planned, variables, signIn) };
  }

  // ---- schedules ----

  async schedules(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT ${SCHEDULE}, s.name AS suite, coalesce((SELECT json_agg(x) FROM (
           SELECT t.number, t.created_at AS "at", ${COUNTS} FROM test_runs t LEFT JOIN test_results r ON r.run_id = t.id
           WHERE t.schedule_id = h.id GROUP BY t.id ORDER BY t.created_at DESC LIMIT 12) x), '[]') AS runs
       FROM suite_schedules h JOIN test_suites s ON s.id = h.suite_id WHERE h.project_id = $1 ORDER BY lower(s.name), h.created_at`,
      [project.id],
    );
    return rows.map((h) => ({
      ...presentSchedule(h),
      runs: h.runs.map(({ number, ...r }: { number: number }) => ({ ref: formatRef('run', project.key, number), ...r })) as { ref: string; at: string; total: number; passed: number }[],
    }));
  }

  private async scheduleOf(db: Queryable, projectId: string, id: string) {
    const { rows } = await db.query<ScheduleRow & { suite: string }>(
      `SELECT ${SCHEDULE}, s.name AS suite FROM suite_schedules h JOIN test_suites s ON s.id = h.suite_id WHERE h.id = $1 AND h.project_id = $2`, [id, projectId],
    );
    if (!rows[0]) throw new NotFoundException('that schedule is not in this project');
    return rows[0];
  }

  async saveSchedule(ctx: RequestContext, key: string, dto: ScheduleDto, id?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (!validTimezone(dto.timezone)) throw new BadRequestException(`"${dto.timezone}" is not a time zone; use a name such as Asia/Dhaka`);
    if (dto.every === 'week' && !dto.weekdays?.length) throw new BadRequestException('choose at least one day of the week');
    return this.db.tx(async (tx) => {
      const suite = await this.suiteOf(tx, project.id, dto.suiteId);
      if (!suite.environment_id) throw new BadRequestException(`give ${suite.name} an environment first, so its schedule knows where to run`);
      const old = id ? await this.scheduleOf(tx, project.id, id) : null;
      const s: Schedule = {
        every: dto.every, step: dto.every === 'week' ? 1 : dto.step ?? 1, atTime: dto.atTime ?? '09:00', weekdays: dto.every === 'week' ? [...dto.weekdays!].sort() : [],
        monthDay: dto.monthDay ?? 1, timezone: dto.timezone, startsOn: dto.startsOn ?? old?.starts_on ?? localDate(new Date(), dto.timezone), endsOn: dto.endsOn ?? null,
      };
      if (s.every === 'hour' && s.step > 24) throw new BadRequestException('hours go up to 24; use days for longer');
      if (s.every === 'month' && s.step > 12) throw new BadRequestException('months go up to 12');
      for (const d of [s.startsOn, s.endsOn]) {
        if (d && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) throw new BadRequestException(`${d} is not a date`);
      }
      const next = nextRun(s, new Date());
      if (!next) throw new BadRequestException('this schedule would never run; check its last day');
      const values = [s.every, s.step, s.atTime, s.weekdays, s.monthDay, s.timezone, s.startsOn, s.endsOn, next, suite.id, ctx.userId];
      // It runs with the access of whoever last said when.
      const { rows } = old
        ? await tx.query(
            `UPDATE suite_schedules SET every = $2, step = $3, at_time = $4, weekdays = $5, month_day = $6, timezone = $7, starts_on = $8, ends_on = $9,
               next_run_at = $10, suite_id = $11, owner_id = $12, last_note = NULL, updated_at = now() WHERE id = $1 RETURNING id`, [old.id, ...values])
        : await tx.query(
            `INSERT INTO suite_schedules (project_id, every, step, at_time, weekdays, month_day, timezone, starts_on, ends_on, next_run_at, suite_id, owner_id, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`, [project.id, ...values, ctx.actor]);
      await recordHistory(tx, {
        projectId: project.id, entityType: 'suite_schedule', entityId: rows[0].id, actor: ctx.actor, action: old ? 'updated' : 'created', changes: { suite: suite.name, ...s },
      });
      return presentSchedule(await this.scheduleOf(tx, project.id, rows[0].id));
    });
  }

  async switchSchedule(ctx: RequestContext, key: string, id: string, on: boolean) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return this.db.tx(async (tx) => {
      const h = await this.scheduleOf(tx, project.id, id);
      const next = on ? nextRun(timing(h), new Date()) : null;
      if (on && !next) throw new BadRequestException('this schedule has ended; give it a later last day');
      await tx.query(
        `UPDATE suite_schedules SET enabled = $2, next_run_at = $3, paused_why = NULL, last_note = NULL, updated_at = now(),
           counted_from = CASE WHEN $2 THEN now() ELSE counted_from END, owner_id = CASE WHEN $2 THEN $4 ELSE owner_id END WHERE id = $1`, [id, on, next, ctx.userId]);
      await recordHistory(tx, {
        projectId: project.id, entityType: 'suite_schedule', entityId: id, actor: ctx.actor, action: on ? 'resumed' : 'paused', changes: { suite: h.suite },
      });
      return presentSchedule(await this.scheduleOf(tx, project.id, id));
    });
  }

  async deleteSchedule(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return this.db.tx(async (tx) => {
      const h = await this.scheduleOf(tx, project.id, id);
      await tx.query('DELETE FROM suite_schedules WHERE id = $1', [id]);
      await recordHistory(tx, { projectId: project.id, entityType: 'suite_schedule', entityId: id, actor: ctx.actor, action: 'deleted', changes: { suite: h.suite } });
      return { deleted: id };
    });
  }

  /** Starts what is due. Several API replicas can do this at once: a schedule is taken by one. */
  async tick(): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    let started = 0;
    try {
      for (let i = 0; i < 50; i++) {
        const due = await this.take();
        if (!due) break;
        await this.start(due).then((ok) => (started += ok ? 1 : 0), (e: Error) => this.note(due.id, `It could not start: ${e.message}`));
      }
    } catch (err) {
      this.log.warn(`schedules: ${(err as Error).message}`);
    } finally {
      this.busy = false;
    }
    return started;
  }

  private take() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<ScheduleRow & { suite: string; key: string; workspace_id: string }>(
        `SELECT ${SCHEDULE}, s.name AS suite, p.key, p.workspace_id FROM suite_schedules h JOIN test_suites s ON s.id = h.suite_id JOIN projects p ON p.id = h.project_id
         WHERE h.enabled AND h.next_run_at <= now()
           AND NOT EXISTS (SELECT 1 FROM workspace_features f WHERE f.workspace_id = p.workspace_id AND f.feature = 'test-automation' AND NOT f.is_on)
           -- Where features are sold, this one stops with the free month or the licence.
           AND NOT ($1 AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id = p.workspace_id AND greatest(w.trial_ends_at, w.licence_until) <= now()))
         ORDER BY h.next_run_at LIMIT 1 FOR UPDATE OF h SKIP LOCKED`,
        [sells()],
      );
      const h = rows[0];
      if (!h) return null;
      // Turns missed while Trace was down are not made up: one run now says as much.
      const next = nextRun(timing(h), new Date());
      await tx.query('UPDATE suite_schedules SET next_run_at = $2, last_note = NULL, enabled = $2::timestamptz IS NOT NULL, paused_why = $3 WHERE id = $1', [
        h.id, next, next ? null : 'It ran for the last time.',
      ]);
      return h;
    });
  }

  private note = (id: string, text: string) => this.db.query('UPDATE suite_schedules SET last_note = $2 WHERE id = $1', [id, text.slice(0, 500)]).then(() => undefined);

  private async pause(h: ScheduleRow & { suite: string }, why: string) {
    await this.db.tx(async (tx) => {
      await tx.query('UPDATE suite_schedules SET enabled = false, next_run_at = NULL, paused_why = $2 WHERE id = $1', [h.id, why]);
      await recordHistory(tx, { projectId: h.project_id, entityType: 'suite_schedule', entityId: h.id, actor: 'trace', action: 'paused', changes: { suite: h.suite, why } });
    });
  }

  private async start(h: ScheduleRow & { suite: string; key: string; workspace_id: string }): Promise<boolean> {
    const { rows: owner } = await this.db.query<{ role: Role; email: string }>('SELECT role, email FROM users WHERE id = $1 AND workspace_id = $2', [h.owner_id, h.workspace_id]);
    const access = owner[0] && (await accessFor(this.db, h.workspace_id, h.owner_id, h.key));
    if (!access?.permissions.includes('manage_runs')) {
      await this.pause(h, `${owner[0]?.email ?? 'The person who set it up'} may no longer start test runs here. Resume it to run it as you.`);
      return false;
    }
    const { rows: last } = await this.db.query<{ n: number; passing: boolean; waiting: boolean }>(
      `SELECT count(*)::int AS n, coalesce(bool_or(x.passed), false) AS passing,
         EXISTS (SELECT 1 FROM browser_jobs j JOIN test_runs t ON t.id = j.run_id WHERE t.schedule_id = $1 AND j.status <> 'done') AS waiting
       FROM (SELECT EXISTS (SELECT 1 FROM test_results r WHERE r.run_id = t.id AND r.status = 'passed') AS passed
             FROM test_runs t JOIN suite_schedules h ON h.id = t.schedule_id
             WHERE t.schedule_id = $1 AND t.completed_at IS NOT NULL AND t.created_at > h.counted_from ORDER BY t.created_at DESC LIMIT ${PAUSE_AFTER}) x`,
      [h.id],
    );
    if (last[0].waiting) {
      await this.note(h.id, 'Skipped: the run before is still waiting for a runner.');
      return false;
    }
    if (last[0].n >= PAUSE_AFTER && !last[0].passing) {
      await this.pause(h, `No test passed in its last ${PAUSE_AFTER} runs. Fix the tests or the environment, then resume it.`);
      return false;
    }
    const ctx: RequestContext = { workspaceId: h.workspace_id, userId: h.owner_id, role: owner[0].role, actor: `schedule:${h.suite}` };
    await this.run(ctx, h.key, h.suite_id, {}, false, h.id);
    await this.db.query('UPDATE suite_schedules SET last_run_at = now() WHERE id = $1', [h.id]);
    return true;
  }
}
