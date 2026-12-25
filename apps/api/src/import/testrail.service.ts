import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { keyHint, SecretBox } from '../common/secret-box.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import { ImportService, type ImportReport } from './import.service.js';
import type { PlannedCase } from './mapping.js';
import { casePlan, runPlan, TestRailClient, TestRailError, testrailSite, type PlannedRun, type TestRailRun } from './testrail-api.js';

/** Most cases one pull brings in; a TestRail project with more is pulled one suite at a time. */
export const TESTRAIL_MAX_CASES = 20_000;
/** Runs one pull brings in by default, and at most; each run is two TestRail reads. */
export const TESTRAIL_DEFAULT_RUNS = 100;
export const TESTRAIL_MAX_RUNS = 1000;

/** The workspace's TestRail connection, and imports straight from it. */
@Injectable()
export class TestRailService {
  private readonly box = SecretBox.fromEnv();

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly imports: ImportService,
  ) {}

  private requireBox() {
    if (!this.box) throw new ServiceUnavailableException('connecting TestRail needs TRACE_SECRET_KEY (32+ characters) on the server');
    return this.box;
  }

  private static fail(err: unknown): never {
    if (err instanceof TestRailError) {
      if (err.status === 400) throw new BadRequestException(err.message);
      throw new ServiceUnavailableException(err.message);
    }
    throw err;
  }

  async getSettings(ctx: RequestContext) {
    const { rows } = await this.db.query('SELECT * FROM testrail_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    const s = rows[0];
    return {
      serverReady: this.box !== null,
      connected: Boolean(s),
      site: s?.site_url ?? null,
      email: s?.email ?? null,
      keyHint: s?.key_hint ?? null,
      accountName: s?.account_name ?? null,
      updatedBy: s?.updated_by ?? null,
      updatedAt: s?.updated_at ?? null,
    };
  }

  /** Checks the address, email and API key against TestRail, then saves them. */
  async connect(ctx: RequestContext, dto: { site: string; email: string; key: string }, fetcher?: typeof fetch) {
    const box = this.requireBox();
    try {
      const site = testrailSite(dto.site);
      const key = dto.key.trim();
      const me = await new TestRailClient(site, dto.email.trim(), key, fetcher).me();
      const hint = keyHint(key);
      await this.db.query(
        `INSERT INTO testrail_settings (workspace_id, site_url, email, key_enc, key_hint, account_name, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (workspace_id) DO UPDATE SET site_url = $2, email = $3, key_enc = $4, key_hint = $5,
           account_name = $6, updated_by = $7, updated_at = now()`,
        [ctx.workspaceId, site, dto.email.trim(), box.seal(key), hint, me.name, ctx.actor],
      );
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'testrail.connected', target: site, details: { email: dto.email.trim(), keyHint: hint },
      });
    } catch (err) {
      TestRailService.fail(err);
    }
    return this.getSettings(ctx);
  }

  async disconnect(ctx: RequestContext) {
    const { rowCount } = await this.db.query('DELETE FROM testrail_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    if (rowCount) await this.audit.record({ workspaceId: ctx.workspaceId, action: 'testrail.disconnected' });
    return this.getSettings(ctx);
  }

  private async client(workspaceId: string, fetcher?: typeof fetch) {
    const box = this.requireBox();
    const { rows } = await this.db.query('SELECT site_url, email, key_enc FROM testrail_settings WHERE workspace_id = $1', [workspaceId]);
    if (!rows[0]) throw new BadRequestException('connect TestRail first: an admin adds the address, email and API key');
    let key: string;
    try {
      key = box.open(rows[0].key_enc);
    } catch {
      throw new ServiceUnavailableException('the stored TestRail key cannot be read; TRACE_SECRET_KEY may have changed');
    }
    return new TestRailClient(testrailSite(rows[0].site_url), rows[0].email, key, fetcher);
  }

  /** TestRail's projects and their suites, to pick what to pull. */
  async projects(ctx: RequestContext, fetcher?: typeof fetch) {
    try {
      const tr = await this.client(ctx.workspaceId, fetcher);
      const projects = (await tr.projects()).filter((p) => !p.is_completed);
      return Promise.all(projects.map(async (p) => ({
        id: p.id, name: p.name, suites: (await tr.suites(p.id)).map((s) => ({ id: s.id, name: s.name })),
      })));
    } catch (err) {
      TestRailService.fail(err);
    }
  }

  /**
   * Pulls the test cases of a TestRail project (every suite, or one) into a Trace project.
   * Re-pulling skips cases already here, whether they came from the API or a CSV export.
   */
  async importCases(
    ctx: RequestContext, key: string, dto: { project: number; suite?: number }, dryRun: boolean, fetcher?: typeof fetch,
  ): Promise<ImportReport & { fetched: number; suites: string[] }> {
    try {
      const tr = await this.client(ctx.workspaceId, fetcher);
      const suites = await tr.suites(dto.project);
      const chosen = dto.suite === undefined ? suites : suites.filter((s) => s.id === dto.suite);
      if (!chosen.length) throw new BadRequestException(dto.suite === undefined ? 'that TestRail project has no suites' : 'that suite is not in this TestRail project');
      const items: PlannedCase[] = [];
      const warnings: string[] = [];
      for (const suite of chosen) {
        const lookups = await tr.lookups(dto.project, suite.id);
        const cases = await tr.cases(dto.project, suite.id, TESTRAIL_MAX_CASES + 1 - items.length);
        // Name the suite in tags only when there are several, so one-suite projects stay tidy.
        const look = { ...lookups, suite: suites.length > 1 ? suite.name : undefined };
        items.push(...cases.map((c) => casePlan(c, look)));
        if (items.length > TESTRAIL_MAX_CASES) break;
      }
      if (!items.length) throw new BadRequestException('no test cases in that TestRail project');
      if (items.length > TESTRAIL_MAX_CASES) {
        throw new BadRequestException(`that is more than ${TESTRAIL_MAX_CASES} cases; pull one suite at a time`);
      }
      const noSteps = items.filter((i) => !i.steps.length).length;
      if (noSteps) warnings.push(`${noSteps} case(s) have no steps in TestRail's standard step fields`);
      const report = await this.imports.testrailPlan(ctx, key, { items, warnings }, dryRun, 'testrail-api', TESTRAIL_MAX_CASES);
      return { ...report, fetched: items.length, suites: chosen.map((s) => s.name) };
    } catch (err) {
      TestRailService.fail(err);
    }
  }

  /**
   * Pulls a TestRail project's runs (and the runs inside its test plans) with their results,
   * newest first up to `limit`, created in the last `days` when given. Pull the cases first:
   * results are matched to them by TestRail case id. Pulling again updates runs already here.
   */
  async importRuns(
    ctx: RequestContext, key: string, dto: { project: number; suite?: number; days?: number; limit?: number },
    dryRun: boolean, fetcher?: typeof fetch,
  ) {
    const limit = Math.min(Math.max(1, dto.limit ?? TESTRAIL_DEFAULT_RUNS), TESTRAIL_MAX_RUNS);
    const after = dto.days ? Math.floor(Date.now() / 1000) - dto.days * 86_400 : undefined;
    try {
      const tr = await this.client(ctx.workspaceId, fetcher);
      const [plain, inPlans, statuses, milestones] = await Promise.all([
        tr.runs(dto.project, dto.suite, after, limit),
        tr.planRuns(dto.project, after, limit),
        tr.statuses(),
        tr.milestones(dto.project),
      ]);
      const all: TestRailRun[] = [...plain, ...inPlans]
        .filter((r) => !dto.suite || !r.suite_id || r.suite_id === dto.suite)
        .filter((r) => !after || r.created_on >= after)
        .sort((a, b) => b.created_on - a.created_on || b.id - a.id);
      if (!all.length) throw new BadRequestException(dto.days ? `no TestRail runs in the last ${dto.days} days` : 'that TestRail project has no runs');
      const chosen = all.slice(0, limit).reverse(); // oldest first, so Trace's run numbers follow TestRail's order
      const warnings = all.length > limit ? [`brought in the newest ${limit} of ${all.length} runs; raise the limit (up to ${TESTRAIL_MAX_RUNS}) for older ones`] : [];
      const planned: PlannedRun[] = [];
      for (const run of chosen) {
        const [tests, results] = await Promise.all([tr.tests(run.id), tr.results(run.id)]);
        planned.push(runPlan(run, tests, results, statuses, milestones));
      }
      const report = await this.imports.testrailRuns(ctx, key, planned, warnings, dryRun);
      return { ...report, fetched: chosen.length };
    } catch (err) {
      TestRailService.fail(err);
    }
  }
}
