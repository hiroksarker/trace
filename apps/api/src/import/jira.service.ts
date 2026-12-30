import { BadRequestException, ConflictException, Injectable, Logger, type OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { keyHint, SecretBox } from '../common/secret-box.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import { ImportService, type ImportReport } from './import.service.js';
import { issueRecord, JiraClient, JiraError, jiraProjectKeys, jiraSite } from './jira-api.js';
import type { JiraFormField } from '../work-rules/create-form.js';
import { planJiraRecords } from './mapping.js';
import { laterKey } from './refresh.js';
import { confluencePageId } from '../ai/requirements.js';
import { adfToMarkdown } from '../docs/docs.js';
import { ConfluenceClient } from '../docs/confluence-api.js';

/** At most this many wiki pages are read for one ticket. */
const MAX_PAGES = 8;
import { projectByKey } from '../projects/projects.service.js';

export const JIRA_DEFAULT_LIMIT = 1000;
export const JIRA_MAX_LIMIT = 5000;
/** Issues per batch in a whole-project sync: one Jira read of up to 100 per page, one transaction per batch. */
export const SYNC_BATCH = Math.max(10, Number(process.env.TRACE_SYNC_BATCH) || 500);

export interface SyncState {
  id: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  query: string;
  version: number;
  total: number | null;
  fetched: number;
  created: number;
  /** Issues copied before that changed in Jira since, brought up to date. */
  updated: number;
  skipped: number;
  /** The last Jira key imported; the next batch starts after it. */
  cursor: string | null;
  /** For a run after a finished sync: new issues are the ones after this key... */
  afterKey: string | null;
  /** ...and changed ones are those updated in Jira since this time. */
  since: string | null;
  warnings: string[];
  error: string | null;
  startedBy: string;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

const syncState = (r: any): SyncState => ({
  id: r.id, status: r.status, query: r.query, version: r.version, total: r.total, fetched: r.fetched, created: r.created, updated: r.updated,
  skipped: r.skipped, cursor: r.cursor, afterKey: r.after_key, since: r.since, warnings: r.warnings, error: r.error, startedBy: r.started_by, startedAt: r.started_at,
  updatedAt: r.updated_at, finishedAt: r.finished_at,
});

/** "project = PE ORDER BY created DESC" -> "project = PE": a sync orders by key itself. */
export function withoutOrder(jql: string): string {
  return jql.replace(/\border\s+by\b[\s\S]*$/i, '').trim();
}

/**
 * The issues a run reads. The first copies everything; a later one reads issues created
 * since (keys after `afterKey`) and issues updated since `since`. Jira takes relative times
 * in minutes, which avoids time zones; a few extra minutes make up for clocks that differ,
 * and issues that didn't really change are skipped by their own update time.
 */
export function runJql(jql: string, afterKey: string | null, since: Date | null, now = new Date()): string {
  if (!since) return afterKey ? `(${jql}) AND key > ${afterKey}` : jql;
  const minutes = Math.ceil((now.getTime() - since.getTime()) / 60_000) + 15;
  return `(${jql}) AND (${afterKey ? `key > ${afterKey} OR ` : ''}updated >= -${minutes}m)`;
}

/** The JQL for the batch after `cursor`, in key order so a stopped sync can resume. */
export function batchJql(jql: string, cursor: string | null): string {
  return `${cursor ? `(${jql}) AND key > ${cursor}` : jql} ORDER BY key ASC`;
}

/** What a sync reads. Raise it when Trace starts reading more: the next sync then reads every issue once more. */
const SYNC_VERSION = 3; // 2: story points and earlier sprints. 3: people, comments, links and rich text

/** The workspace's Jira Cloud connection, and imports straight from it. */
@Injectable()
export class JiraService implements OnModuleInit {
  private readonly box = SecretBox.fromEnv();
  private readonly log = new Logger('JiraSync');
  /** Syncs running in this process, and whether someone asked each to stop. */
  private readonly running = new Map<string, { stop: boolean; done: Promise<void> }>();

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly imports: ImportService,
  ) {}

  /** A sync that was running when the server stopped can't still be running: mark it so it can resume. */
  async onModuleInit() {
    await this.db.query(
      `UPDATE import_syncs SET status = 'stopped', error = 'the server restarted; start the sync again to continue', updated_at = now()
       WHERE status = 'running'`,
    ).catch(() => undefined);
  }

  private requireBox() {
    if (!this.box) throw new ServiceUnavailableException('connecting Jira needs TRACE_SECRET_KEY (32+ characters) on the server');
    return this.box;
  }

  private static fail(err: unknown): never {
    if (err instanceof JiraError) {
      if (err.status === 400) throw new BadRequestException(err.message);
      throw new ServiceUnavailableException(err.message);
    }
    throw err;
  }

  async getSettings(ctx: RequestContext) {
    const { rows } = await this.db.query('SELECT * FROM jira_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    const s = rows[0];
    return {
      serverReady: this.box !== null,
      connected: Boolean(s),
      site: s?.site_url ?? null,
      email: s?.email ?? null,
      tokenHint: s?.token_hint ?? null,
      accountName: s?.account_name ?? null,
      updatedBy: s?.updated_by ?? null,
      updatedAt: s?.updated_at ?? null,
    };
  }

  /** Checks the site, email and token against Jira, then saves them. */
  async connect(ctx: RequestContext, dto: { site: string; email: string; token: string }, fetcher?: typeof fetch) {
    const box = this.requireBox();
    try {
      const site = jiraSite(dto.site);
      const me = await new JiraClient(site, dto.email.trim(), dto.token.trim(), fetcher).myself();
      const hint = keyHint(dto.token.trim());
      await this.db.query(
        `INSERT INTO jira_settings (workspace_id, site_url, email, token_enc, token_hint, account_name, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (workspace_id) DO UPDATE SET site_url = $2, email = $3, token_enc = $4, token_hint = $5,
           account_name = $6, updated_by = $7, updated_at = now()`,
        [ctx.workspaceId, site, dto.email.trim(), box.seal(dto.token.trim()), hint, me.displayName ?? null, ctx.actor],
      );
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'jira.connected', target: site, details: { email: dto.email.trim(), tokenHint: hint },
      });
    } catch (err) {
      JiraService.fail(err);
    }
    return this.getSettings(ctx);
  }

  async disconnect(ctx: RequestContext) {
    const { rowCount } = await this.db.query('DELETE FROM jira_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    if (rowCount) await this.audit.record({ workspaceId: ctx.workspaceId, action: 'jira.disconnected' });
    return this.getSettings(ctx);
  }

  /** The connected site's Confluence, read with the same email and token. */
  async confluence(workspaceId: string, fetcher?: typeof fetch): Promise<ConfluenceClient> {
    const jira = await this.client(workspaceId, fetcher);
    const { site, email, token } = this.credentials.get(jira)!;
    return new ConfluenceClient(site, email, token, fetcher);
  }

  private readonly credentials = new WeakMap<JiraClient, { site: string; email: string; token: string }>();

  private async client(workspaceId: string, fetcher?: typeof fetch) {
    const box = this.requireBox();
    const { rows } = await this.db.query('SELECT site_url, email, token_enc FROM jira_settings WHERE workspace_id = $1', [workspaceId]);
    if (!rows[0]) throw new BadRequestException('connect Jira first: an admin adds the site, email and API token');
    let token: string;
    try {
      token = box.open(rows[0].token_enc);
    } catch {
      throw new ServiceUnavailableException('the stored Jira token cannot be read; TRACE_SECRET_KEY may have changed');
    }
    const site = jiraSite(rows[0].site_url);
    const client = new JiraClient(site, rows[0].email, token, fetcher);
    this.credentials.set(client, { site, email: rows[0].email, token });
    return client;
  }

  /**
   * Reads the requirement pages of a ticket: Confluence pages on the connected site that the
   * ticket links to (its Jira web links, when it came from Jira) or that a person named. Pages on
   * any other host are never fetched. What can't be read is listed with the reason.
   */
  async requirementPages(
    workspaceId: string, jiraKey: string | null, urls: string[], fetcher?: typeof fetch,
  ): Promise<{ pages: { url: string; title: string; text: string }[]; skipped: { label: string; reason: string }[] }> {
    const skipped: { label: string; reason: string }[] = [];
    const { rows } = await this.db.query('SELECT 1 FROM jira_settings WHERE workspace_id = $1', [workspaceId]);
    if (!rows[0] || !this.box) {
      for (const url of urls) skipped.push({ label: url, reason: 'connect Jira in Project settings to read wiki pages' });
      return { pages: [], skipped };
    }
    const jira = await this.client(workspaceId, fetcher);
    const site = new URL(jira.address).host;
    const wanted = new Map<string, string>(); // page id -> url
    const consider = (url: string, title = '') => {
      let host = '';
      try {
        host = new URL(url).host;
      } catch {
        return skipped.push({ label: url, reason: 'not a web address' });
      }
      const id = confluencePageId(url);
      if (!id) return skipped.push({ label: title || url, reason: 'Trace reads only Confluence pages' });
      if (host !== site) return skipped.push({ label: title || url, reason: `only pages on ${site} are read` });
      if (!wanted.has(id) && wanted.size < MAX_PAGES) wanted.set(id, url);
    };
    if (jiraKey) {
      try {
        for (const link of await jira.remoteLinks(jiraKey)) consider(link.url, link.title);
      } catch (err) {
        skipped.push({ label: `${jiraKey} web links`, reason: err instanceof JiraError ? err.message : 'could not be read' });
      }
    }
    for (const url of urls) consider(url);
    const pages = [];
    for (const [id, url] of wanted) {
      try {
        pages.push({ url, ...(await jira.confluencePage(id)) });
      } catch (err) {
        skipped.push({ label: url, reason: err instanceof JiraError ? err.message : 'could not be read' });
      }
    }
    return { pages, skipped };
  }

  /** One Confluence page on the connected site, as Markdown, for Docs to import. */
  async confluenceMarkdown(workspaceId: string, url: string, fetcher?: typeof fetch): Promise<{ title: string; markdown: string; doc: unknown }> {
    const id = confluencePageId(url);
    if (!id) throw new BadRequestException('paste the address of a Confluence page, such as https://your-site.atlassian.net/wiki/spaces/X/pages/123/Title');
    const jira = await this.client(workspaceId, fetcher);
    if (new URL(url).host !== new URL(jira.address).host) {
      throw new BadRequestException(`only pages on ${new URL(jira.address).host}, the connected Jira site, can be imported`);
    }
    try {
      const page = await jira.confluenceDoc(id);
      return { title: page.title, markdown: adfToMarkdown(page.doc), doc: page.doc };
    } catch (err) {
      if (err instanceof JiraError) throw new BadRequestException(`Confluence: ${err.message}`);
      throw err;
    }
  }

  /** Pulls issues matching JQL and imports them into a project (or previews with dryRun). */
  async importIssues(
    ctx: RequestContext, key: string, dto: { jql: string; limit?: number }, dryRun: boolean, fetcher?: typeof fetch,
  ): Promise<ImportReport & { fetched: number }> {
    const limit = Math.min(Math.max(1, dto.limit ?? JIRA_DEFAULT_LIMIT), JIRA_MAX_LIMIT);
    try {
      const jira = await this.client(ctx.workspaceId, fetcher);
      const custom = await jira.customFields();
      const { issues, more } = await jira.search(dto.jql, limit, custom);
      if (!issues.length) throw new BadRequestException('no Jira issues match that JQL');
      const plan = planJiraRecords(issues.map((i) => issueRecord(i, custom)));
      if (more) plan.warnings.unshift(`stopped at ${limit} issues; narrow the JQL or raise the limit (up to ${JIRA_MAX_LIMIT}) for the rest`);
      const report = await this.imports.jiraPlan(ctx, key, plan, dryRun, 'jira-api');
      if (!dryRun) {
        await this.imports.sprintsMoved(ctx, key);
        const versions = await this.syncVersions(ctx, key, jira, jiraProjectKeys(dto.jql, issues.map((i) => i.key)));
        report.createdReleases = [...new Set([...report.createdReleases, ...versions.added])];
        if (versions.warning) report.warnings.push(versions.warning);
      }
      return { ...report, fetched: issues.length };
    } catch (err) {
      JiraService.fail(err);
    }
  }

  /** Jira's create screens for the issue types named, from `jiraKey` or the project the last sync read. */
  async createScreens(ctx: RequestContext, key: string, jiraKey: string | undefined, typeNames: string[], fetcher?: typeof fetch) {
    const last = jiraKey ? null : await this.syncStatus(ctx, key);
    const projectKey = (jiraKey ?? jiraProjectKeys(last?.query ?? '')[0])?.toUpperCase();
    if (!projectKey) throw new BadRequestException('say which Jira project to copy the form from, such as PE');
    try {
      const jira = await this.client(ctx.workspaceId, fetcher);
      const wanted = new Set(typeNames.map((n) => n.toLowerCase()));
      const all = await jira.createTypes(projectKey);
      if (!all.length) throw new BadRequestException(`Jira shows no issue types to create in ${projectKey}; the connected account needs permission to create issues there`);
      const types = all.filter((t) => wanted.has(t.name.trim().replace(/\s+/g, ' ').toLowerCase()));
      const screens: { name: string; fields: JiraFormField[] }[] = [];
      // A few at a time, so a project with many types answers soon without tripping Jira's rate limit.
      for (let i = 0; i < types.length; i += 4) {
        screens.push(...(await Promise.all(types.slice(i, i + 4).map(async (t) => ({ name: t.name, fields: await jira.createFields(projectKey, t.id) })))));
      }
      screens.push(...all.filter((t) => !types.includes(t)).map((t) => ({ name: t.name, fields: [] })));
      return { projectKey, screens };
    } catch (err) {
      JiraService.fail(err);
    }
  }

  /** The project's latest whole-project sync, or null. */
  async syncStatus(ctx: RequestContext, key: string): Promise<SyncState | null> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      'SELECT * FROM import_syncs WHERE project_id = $1 ORDER BY started_at DESC LIMIT 1', [project.id],
    );
    return rows[0] ? syncState(rows[0]) : null;
  }

  /**
   * Starts copying every issue that matches JQL into a project, in batches, in the background.
   * A stopped or failed sync with the same JQL resumes after the last key it imported. After a
   * finished one, a new sync reads the issues created since and the ones updated in Jira since,
   * and brings those up to date, keeping what people changed in Trace.
   */
  async startSync(ctx: RequestContext, key: string, dto: { jql: string }, fetcher?: typeof fetch): Promise<SyncState> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const jql = withoutOrder(dto.jql);
    if (!jql) throw new BadRequestException('enter the JQL for the issues to copy, such as project = PE');
    const jira = await this.client(ctx.workspaceId, fetcher).catch((err) => JiraService.fail(err));
    const last = await this.syncStatus(ctx, key);
    if (last?.status === 'running') throw new ConflictException('a sync is already running for this project');
    const same = last?.query === jql;
    const resume = last && same && (last.status === 'stopped' || last.status === 'failed');
    // After a finished sync with the same JQL: issues created since (keys only grow) and
    // issues updated since that sync started.
    // Unless Trace reads more now than it did then, so everything is read once more.
    const after = same && last?.status === 'done' && last.version >= SYNC_VERSION;
    const afterKey = resume ? last.afterKey : after ? laterKey(last.afterKey, last.cursor) : null;
    const since = resume ? last.since : after ? last.startedAt : null;
    let total: number | null;
    try {
      const run = runJql(jql, afterKey, since ? new Date(since) : null);
      total = await jira.count(resume && last.cursor ? `(${run}) AND key > ${last.cursor}` : run);
    } catch (err) {
      JiraService.fail(err);
    }

    let id: string;
    if (resume) {
      id = last.id;
      await this.db.query(
        `UPDATE import_syncs SET status = 'running', error = NULL, total = $2, updated_at = now(), finished_at = NULL WHERE id = $1`,
        [id, total],
      );
    } else {
      const { rows } = await this.db.query(
        `INSERT INTO import_syncs (workspace_id, project_id, source, query, after_key, since, total, started_by, version)
         VALUES ($1, $2, 'jira', $3, $4, $5, $6, $7, $8) RETURNING id`,
        [ctx.workspaceId, project.id, jql, afterKey, since, total, ctx.actor, SYNC_VERSION],
      );
      id = rows[0].id;
    }
    await this.audit.record({
      workspaceId: ctx.workspaceId, action: 'import.sync_started', target: project.key,
      details: { jql, total, ...(since ? { updatedSince: since, newAfter: afterKey } : {}) },
    });
    const entry = { stop: false, done: Promise.resolve() };
    entry.done = this.runSync(id, ctx, project.key, jira, entry);
    this.running.set(id, entry);
    return (await this.syncStatus(ctx, key))!;
  }

  /** Asks a running sync to stop after its current batch. */
  async stopSync(ctx: RequestContext, key: string): Promise<SyncState | null> {
    const last = await this.syncStatus(ctx, key);
    if (last?.status !== 'running') return last;
    const entry = this.running.get(last.id);
    if (entry) {
      entry.stop = true;
      await entry.done;
    } else {
      await this.db.query(`UPDATE import_syncs SET status = 'stopped', updated_at = now() WHERE id = $1`, [last.id]);
    }
    return this.syncStatus(ctx, key);
  }

  /** Waits for a sync started in this process; for tests. */
  async settle(id: string) {
    await this.running.get(id)?.done;
  }

  /**
   * Copies the versions of these Jira projects onto the project's releases, so the Releases page
   * matches Jira's, with the category of each status, which its progress goes by. A failure here is a warning: the issues are already in.
   */
  private async syncVersions(ctx: RequestContext, key: string, jira: JiraClient, projectKeys: string[]) {
    const added: string[] = [];
    try {
      const people = new Map<string, { who: string | null; name: string | null }>();
      for (const projectKey of projectKeys) {
        const versions = await jira.versions(projectKey);
        for (const v of versions) {
          if (v.driver && !people.has(v.driver)) {
            const who = await jira.user(v.driver);
            people.set(v.driver, { who: who?.emailAddress || who?.displayName || null, name: who?.displayName || null });
          }
        }
        await this.imports.jiraStatusCategories(ctx, key, await jira.statusCategories(projectKey).catch(() => new Map()));
        added.push(...(await this.imports.jiraVersions(ctx, key, versions.map((v) => {
          const p = v.driver ? people.get(v.driver) : null;
          return { ...v, driverWho: p?.who, driverName: p?.name };
        }))));
      }
      return { added, warning: null };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log.warn(`releases from Jira for ${key}: ${message}`);
      return { added, warning: `issues are in, but Jira's releases could not be read: ${message}`.slice(0, 300) };
    }
  }

  private async runSync(id: string, ctx: RequestContext, key: string, jira: JiraClient, entry: { stop: boolean }) {
    await Promise.resolve(); // let startSync return first
    const finish = (status: SyncState['status'], error: string | null = null) =>
      this.db.query(
        `UPDATE import_syncs SET status = $2, error = $3, updated_at = now(), finished_at = CASE WHEN $2 = 'stopped' THEN NULL ELSE now() END
         WHERE id = $1`,
        [id, status, error],
      );
    try {
      const custom = await jira.customFields();
      const seen = new Set<string>();
      // Once the issues are in, the releases follow, with Jira's dates, driver and order.
      const done = async () => {
        await this.imports.sprintsMoved(ctx, key);
        const { rows } = await this.db.query('SELECT query, warnings FROM import_syncs WHERE id = $1', [id]);
        const versions = await this.syncVersions(ctx, key, jira, jiraProjectKeys(rows[0].query, [...seen]));
        if (versions.warning) {
          await this.db.query('UPDATE import_syncs SET warnings = $2 WHERE id = $1', [
            id, JSON.stringify([...(rows[0].warnings as string[]), versions.warning].slice(-30)),
          ]);
        }
        await finish('done');
      };
      for (;;) {
        if (entry.stop) return void (await finish('stopped'));
        const { rows } = await this.db.query('SELECT query, cursor, warnings, after_key, since FROM import_syncs WHERE id = $1', [id]);
        const run = runJql(rows[0].query, rows[0].after_key, rows[0].since);
        const { issues, more } = await jira.search(batchJql(run, rows[0].cursor), SYNC_BATCH, custom);
        if (!issues.length) return void (await done());
        for (const i of issues) seen.add(i.key.replace(/\d+$/, '1')); // one key per project is enough
        const plan = planJiraRecords(issues.map((i) => issueRecord(i, custom)));
        const report = await this.imports.jiraPlan(ctx, key, plan, false, 'jira-api', { audit: false });
        // Keep each kind of warning once; counts in them are per batch.
        const warnings = [...new Set([...(rows[0].warnings as string[]), ...report.warnings])].slice(-30);
        await this.db.query(
          `UPDATE import_syncs SET cursor = $2, fetched = fetched + $3, created = created + $4, skipped = skipped + $5,
             warnings = $6, updated = updated + $7, updated_at = now() WHERE id = $1`,
          [id, issues.at(-1)!.key, issues.length, report.created, report.skipped, JSON.stringify(warnings), report.updated ?? 0],
        );
        if (!more) return void (await done());
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log.warn(`sync ${id} failed: ${message}`);
      await finish('failed', message.slice(0, 500)).catch(() => undefined);
    } finally {
      this.running.delete(id);
      const { rows } = await this.db.query('SELECT status, created, updated, skipped FROM import_syncs WHERE id = $1', [id]).catch(() => ({ rows: [] }));
      if (rows[0] && rows[0].status !== 'running') {
        await this.audit.record({
          workspaceId: ctx.workspaceId, action: 'import.jira', target: key,
          details: { sync: id, status: rows[0].status, created: rows[0].created, updated: rows[0].updated, skipped: rows[0].skipped },
        });
      }
    }
  }
}
