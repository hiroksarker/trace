import { statfs } from 'node:fs/promises';
import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit, ServiceUnavailableException,
} from '@nestjs/common';
import { browsable } from '../access/access.guard.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import { JiraError } from '../import/jira-api.js';
import { JiraService } from '../import/jira.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { type ConfluenceAttachment, ConfluenceClient, type ConfluenceEntry } from './confluence-api.js';
import { adfToDoc, mediaFile, sameJson } from './adf.js';
import { adfToMarkdown, cleanTitle, MAX_BODY } from './docs.js';
import { CollabService } from './collab.js';
import { DocsService, MAX_PAGES } from './docs.service.js';

/** Files larger than this stay in Confluence; the page links to them. */
export const MAX_FILE = (Number(process.env.TRACE_DOCS_MAX_FILE_MB) || 25) * 1024 * 1024;
/** Linked spaces run again on their own this often; 0 turns that off. */
export const AUTO_MINUTES = process.env.TRACE_CONFLUENCE_SYNC_MINUTES === undefined ? 60 : Math.max(0, Number(process.env.TRACE_CONFLUENCE_SYNC_MINUTES) || 0);
/** Pages copied at once, and files downloaded at once for one page. */
export const WORKERS = Math.min(16, Math.max(1, Number(process.env.TRACE_CONFLUENCE_WORKERS) || 4));
const FILE_WORKERS = 3;
/** Pages picked up between checks for a stop. */
const BATCH = WORKERS * 5;
/**
 * Disk guard: once the disk Trace writes to has less than this free, or the database is larger
 * than TRACE_DOCS_MAX_DB_GB, files are linked to Confluence instead of copied. Pages and
 * comments still come in; the files follow on a later sync once there is room.
 */
const MIN_FREE = (Number(process.env.TRACE_DOCS_MIN_FREE_GB) || 5) * 1024 ** 3;
const MAX_DB = (Number(process.env.TRACE_DOCS_MAX_DB_GB) || 0) * 1024 ** 3;
const DISK_PATH = process.env.TRACE_DOCS_DISK_PATH || '/';

/** Runs `fn` over `items`, at most `n` at a time; stops taking new ones once `stop()` says so. */
export async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>, stop: () => boolean = () => false) {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !stop()) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}
const TRACE_MARK = 'Copied from Confluence';

export interface ConfluenceSyncState {
  id: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  phase: 'listing' | 'copying';
  since: string | null;
  /** Pages and posts Confluence listed. */
  listed: number;
  /** Of those, how many needed copying in this run, and how many are done. */
  due: number;
  copied: number;
  created: number;
  updated: number;
  /** Pages no longer in Confluence, kept in Trace and marked. */
  removed: number;
  attachments: number;
  comments: number;
  warnings: string[];
  error: string | null;
  startedBy: string;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface ConfluenceLinkView {
  id: string;
  spaceId: string;
  spaceKey: string;
  spaceName: string;
  auto: boolean;
  createdBy: string;
  createdAt: string;
  /** Pages in Trace from this space, and the space's home page there. */
  pages: number;
  home: number | null;
  sync: ConfluenceSyncState | null;
}

const syncState = (r: any): ConfluenceSyncState => ({
  id: r.id, status: r.status, phase: r.phase, since: r.since, listed: r.listed, due: r.due, copied: r.copied, created: r.created,
  updated: r.updated, removed: r.removed, attachments: r.attachments, comments: r.comments, warnings: r.warnings, error: r.error,
  startedBy: r.started_by, startedAt: r.started_at, updatedAt: r.updated_at, finishedAt: r.finished_at,
});

/** A Confluence page or blog post address on `site`: its content id, or null. */
export function confluenceContentId(raw: string, site: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.host.toLowerCase() !== new URL(site).host.toLowerCase()) return null;
  const m = /\/wiki\/spaces\/[^/]+\/(?:pages\/(?:edit-v2\/)?(\d+)|blog\/(?:\d{4}\/\d{2}\/\d{2}\/)?(\d+))/.exec(url.pathname);
  if (m) return m[1] ?? m[2];
  const id = url.searchParams.get('pageId');
  return id && /^\d+$/.test(id) ? id : null;
}

/** Where each entry goes: its parent's Confluence id (null: top level) and its place among siblings. */
export function layout(
  entries: Pick<ConfluenceEntry, 'id' | 'kind' | 'parentId' | 'position' | 'title' | 'createdAt'>[],
  homeId: string | null, blogId: string,
): Map<string, { parent: string | null; position: number }> {
  const ids = new Set(entries.map((e) => e.id));
  const home = homeId && ids.has(homeId) ? homeId : null;
  const parentOf = (e: (typeof entries)[number]): string | null => {
    if (e.id === home) return null;
    if (e.id === blogId) return home;
    if (e.kind === 'blogpost') return blogId;
    if (e.parentId && ids.has(e.parentId) && e.parentId !== e.id) return e.parentId;
    return home;
  };
  const groups = new Map<string | null, typeof entries>();
  for (const e of entries) {
    const p = parentOf(e);
    groups.set(p, [...(groups.get(p) ?? []), e]);
  }
  const out = new Map<string, { parent: string | null; position: number }>();
  for (const [parent, list] of groups) {
    // Confluence's own order; blog posts newest first; title breaks ties.
    const sorted = [...list].sort((a, b) =>
      a.kind === 'blogpost' && b.kind === 'blogpost'
        ? String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))
        : (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title));
    sorted.forEach((e, i) => out.set(e.id, { parent, position: i + 1 }));
  }
  // A parent chain that loops (it shouldn't) is cut at the top level.
  for (const id of out.keys()) {
    const seen = new Set<string>();
    let at: string | null = id;
    while (at && !seen.has(at)) {
      seen.add(at);
      at = out.get(at)?.parent ?? null;
    }
    if (at) out.get(id)!.parent = null;
  }
  return out;
}

/** An attachment as the page's Markdown shows it. */
export function mediaMarkdown(
  attrs: Record<string, any>,
  files: { id: string; name: string; mime: string; fileId: string | null }[],
): string {
  const name = String(attrs.__fileName ?? attrs.alt ?? '');
  const f = files.find((x) => attrs.id && x.fileId === attrs.id) ?? (name ? files.find((x) => x.name === name) : undefined);
  const label = (f?.name ?? name).replace(/[[\]\\]/g, '');
  if (!f) return label ? `*(file not copied: ${label})*` : '';
  return f.mime.startsWith('image/') ? `![${String(attrs.alt ?? '').replace(/[[\]\\]/g, '') || label}](attachment:${f.id})` : `[📎 ${label}](attachment:${f.id})`;
}

interface Run {
  id: string;
  link: { id: string; workspace_id: string; project_id: string; space_id: string; space_key: string; space_name: string };
  project: ProjectRow;
  client: ConfluenceClient;
  actor: string;
  since: Date | null;
  warnings: string[];
  people: Map<string, Promise<{ name: string; userId: string | null }>>;
  /** Confluence content id -> the page's number in Trace, for links between pages. */
  numbers: Map<string, number>;
  /** The disk guard's last answer, and whether it held back any file this run. */
  room: { checked: number; ok: boolean };
  held?: boolean;
}

/**
 * Keeps a project's Docs in step with whole Confluence spaces: pages and blog posts with their
 * tree, attachments and comments. A run lists the space (no bodies), then copies what is due:
 * new pages, pages whose Confluence version moved on, and pages with new comments or files.
 */
@Injectable()
export class ConfluenceSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('ConfluenceSync');
  private readonly running = new Map<string, { stop: boolean; done: Promise<void> }>();
  private timer?: NodeJS.Timeout;
  /** For tests: the fetch Confluence is read with. */
  fetcher?: typeof fetch;

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly jira: JiraService,
    private readonly docs: DocsService,
    private readonly collab: CollabService,
  ) {}

  async onModuleInit() {
    await this.db.query(
      `UPDATE confluence_syncs SET status = 'stopped', error = 'the server restarted; sync again to continue', updated_at = now()
       WHERE status = 'running'`,
    ).catch(() => undefined);
    if (AUTO_MINUTES > 0) {
      this.timer = setInterval(() => void this.tick().catch((err) => this.log.warn(`auto sync: ${(err as Error).message}`)), 5 * 60_000);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    for (const r of this.running.values()) r.stop = true;
  }

  private static fail(err: unknown): never {
    if (err instanceof JiraError) {
      if (err.status === 400 || err.status === 404) throw new BadRequestException(`Confluence: ${err.message}`);
      throw new ServiceUnavailableException(`Confluence: ${err.message}`);
    }
    throw err;
  }

  private client(workspaceId: string) {
    return this.jira.confluence(workspaceId, this.fetcher);
  }

  /** Spaces the connection can see, and which of them this project already keeps in step. */
  async spaces(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const client = await this.client(ctx.workspaceId);
    const spaces = await client.spaces().catch((err) => ConfluenceSyncService.fail(err));
    const { rows } = await this.db.query(
      `SELECT l.space_id, p.key FROM confluence_links l JOIN projects p ON p.id = l.project_id WHERE l.workspace_id = $1`, [ctx.workspaceId],
    );
    const where = new Map<string, string[]>();
    for (const r of rows) where.set(r.space_id, [...(where.get(r.space_id) ?? []), r.key]);
    return {
      site: client.address,
      spaces: spaces.map((s) => ({ ...s, linked: (where.get(s.id) ?? []).includes(project.key), linkedTo: where.get(s.id) ?? [] })),
    };
  }

  /** The spaces this project keeps in step, each with its latest run. */
  async links(ctx: RequestContext, key: string): Promise<ConfluenceLinkView[]> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT l.*, (SELECT count(*)::int FROM doc_pages d WHERE d.source_link_id = l.id) AS pages,
              (SELECT d.number FROM doc_pages d WHERE d.source_link_id = l.id AND d.parent_id IS NULL AND d.source_removed_at IS NULL
               ORDER BY d.number LIMIT 1) AS home,
              (SELECT row_to_json(s) FROM confluence_syncs s WHERE s.link_id = l.id ORDER BY s.started_at DESC LIMIT 1) AS sync
       FROM confluence_links l WHERE l.project_id = $1 ORDER BY l.space_name`,
      [project.id],
    );
    return rows.map((r) => ({
      id: r.id, spaceId: r.space_id, spaceKey: r.space_key, spaceName: r.space_name, auto: r.auto, createdBy: r.created_by,
      createdAt: r.created_at, pages: r.pages, home: r.home, sync: r.sync ? syncState(r.sync) : null,
    }));
  }

  private async link(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query('SELECT * FROM confluence_links WHERE id = $1 AND project_id = $2', [
      /^[0-9a-f-]{36}$/i.test(id) ? id : null, project.id,
    ]);
    if (!rows[0]) throw new NotFoundException('that Confluence space is not linked to this project');
    return { project, link: rows[0] };
  }

  /**
   * Links spaces (by key, or every space the connection can see) to the project and starts
   * copying each. A space already linked starts its next run instead.
   */
  async add(ctx: RequestContext, key: string, dto: { spaces?: string[]; all?: boolean; auto?: boolean }) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const client = await this.client(ctx.workspaceId);
    let spaces;
    try {
      const visible = await client.spaces();
      if (dto.all) spaces = visible;
      else {
        const wanted = [...new Set((dto.spaces ?? []).map((s) => s.trim()).filter(Boolean))];
        if (!wanted.length) throw new BadRequestException('pick at least one Confluence space');
        spaces = wanted.map((k) => {
          const s = visible.find((v) => v.key.toLowerCase() === k.toLowerCase());
          if (!s) throw new BadRequestException(`no Confluence space ${k} on ${new URL(client.address).host}, or this account cannot see it`);
          return s;
        });
      }
    } catch (err) {
      ConfluenceSyncService.fail(err);
    }
    if (!spaces.length) throw new BadRequestException('this Confluence account cannot see any spaces');
    for (const s of spaces) {
      const { rows } = await this.db.query(
        `INSERT INTO confluence_links (workspace_id, project_id, space_id, space_key, space_name, auto, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (project_id, space_id) DO UPDATE SET space_key = $4, space_name = $5, auto = COALESCE($8, confluence_links.auto)
         RETURNING id`,
        [ctx.workspaceId, project.id, s.id, s.key, s.name, dto.auto ?? true, ctx.actor, dto.auto ?? null],
      );
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'docs.confluence_linked', target: project.key, details: { space: s.key } });
      const last = await this.lastRun(rows[0].id);
      if (last?.status !== 'running') await this.begin(rows[0].id, ctx.workspaceId, ctx.actor, client);
    }
    return this.links(ctx, key);
  }

  async update(ctx: RequestContext, key: string, id: string, dto: { auto: boolean }) {
    const { link } = await this.link(ctx, key, id);
    await this.db.query('UPDATE confluence_links SET auto = $2 WHERE id = $1', [link.id, dto.auto]);
    return this.links(ctx, key);
  }

  /** Runs a linked space's sync now: copies what changed since the last one. */
  async sync(ctx: RequestContext, key: string, id: string) {
    const { link } = await this.link(ctx, key, id);
    const last = await this.lastRun(link.id);
    if (last?.status === 'running') throw new ConflictException(`${link.space_key} is already syncing`);
    await this.begin(link.id, ctx.workspaceId, ctx.actor, await this.client(ctx.workspaceId));
    return this.links(ctx, key);
  }

  /** Every linked space of the project, one after another is fine: each runs in the background. */
  async syncAll(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query('SELECT id FROM confluence_links WHERE project_id = $1', [project.id]);
    if (!rows.length) throw new BadRequestException('link a Confluence space first');
    const client = await this.client(ctx.workspaceId);
    for (const r of rows) if ((await this.lastRun(r.id))?.status !== 'running') await this.begin(r.id, ctx.workspaceId, ctx.actor, client);
    return this.links(ctx, key);
  }

  /** Asks a running sync to stop after the page it is on; the next run carries on. */
  async stop(ctx: RequestContext, key: string, id: string) {
    const { link } = await this.link(ctx, key, id);
    await this.halt(link.id);
    return this.links(ctx, key);
  }

  private async halt(linkId: string) {
    const last = await this.lastRun(linkId);
    if (last?.status !== 'running') return;
    const entry = this.running.get(last.id);
    if (entry) {
      entry.stop = true;
      await entry.done;
    } else {
      await this.db.query(`UPDATE confluence_syncs SET status = 'stopped', updated_at = now() WHERE id = $1`, [last.id]);
    }
  }

  /** Stops keeping a space in step. Its pages stay, as ordinary pages. */
  async unlink(ctx: RequestContext, key: string, id: string) {
    const { project, link } = await this.link(ctx, key, id);
    await this.halt(link.id);
    await this.db.query(
      `UPDATE doc_pages SET source_latest = source_version, source_extras_due = false WHERE source_link_id = $1`, [link.id],
    );
    await this.db.query('DELETE FROM confluence_links WHERE id = $1', [link.id]);
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'docs.confluence_unlinked', target: project.key, details: { space: link.space_key } });
    return this.links(ctx, key);
  }

  private async lastRun(linkId: string): Promise<ConfluenceSyncState | null> {
    const { rows } = await this.db.query('SELECT * FROM confluence_syncs WHERE link_id = $1 ORDER BY started_at DESC LIMIT 1', [linkId]);
    return rows[0] ? syncState(rows[0]) : null;
  }

  /** Waits for a run started in this process; for tests. */
  async settle(linkId: string) {
    const last = await this.lastRun(linkId);
    if (last) await this.running.get(last.id)?.done;
  }

  /** Starts a run. Changes are read since the start of the last finished one. */
  private async begin(linkId: string, workspaceId: string, actor: string, client: ConfluenceClient): Promise<string> {
    const { rows: done } = await this.db.query(
      `SELECT started_at FROM confluence_syncs WHERE link_id = $1 AND status = 'done' ORDER BY started_at DESC LIMIT 1`, [linkId],
    );
    let id: string;
    try {
      const { rows } = await this.db.query(
        'INSERT INTO confluence_syncs (link_id, since, started_by) VALUES ($1, $2, $3) RETURNING id',
        [linkId, done[0]?.started_at ?? null, actor],
      );
      id = rows[0].id;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictException('that space is already syncing');
      throw err;
    }
    const entry = { stop: false, done: Promise.resolve() };
    this.running.set(id, entry);
    entry.done = this.run(id, linkId, workspaceId, actor, client, entry);
    return id;
  }

  /** Starts the runs that are due for linked spaces set to keep themselves up to date. */
  async tick() {
    if (AUTO_MINUTES <= 0) return;
    const { rows } = await this.db.query(
      `SELECT l.id, l.workspace_id FROM confluence_links l JOIN jira_settings j ON j.workspace_id = l.workspace_id
       WHERE l.auto AND NOT EXISTS (
         SELECT 1 FROM confluence_syncs s WHERE s.link_id = l.id AND (s.status = 'running' OR s.started_at > now() - make_interval(mins => $1)))
       ORDER BY l.created_at LIMIT 3`,
      [AUTO_MINUTES],
    );
    for (const r of rows) {
      try {
        await this.begin(r.id, r.workspace_id, 'Confluence sync', await this.client(r.workspace_id));
      } catch (err) {
        this.log.warn(`auto sync of ${r.id}: ${(err as Error).message}`);
      }
    }
  }

  private async progress(id: string, set: Record<string, number | string>, add: Record<string, number> = {}) {
    const cols = [...Object.keys(set).map((k, i) => `${k} = $${i + 2}`), ...Object.keys(add).map((k, i) => `${k} = ${k} + $${i + 2 + Object.keys(set).length}`)];
    await this.db.query(`UPDATE confluence_syncs SET ${[...cols, 'updated_at = now()'].join(', ')} WHERE id = $1`, [id, ...Object.values(set), ...Object.values(add)]);
  }

  /** Whether there is room to store another file; checked at most every 20 seconds. */
  private async hasRoom(run: Run): Promise<boolean> {
    const room = run.room;
    if (Date.now() - room.checked < 20_000) return room.ok;
    room.checked = Date.now();
    let ok = true;
    try {
      const fs = await statfs(DISK_PATH);
      if (fs.bavail * fs.bsize < MIN_FREE) ok = false;
    } catch {
      // no answer from the disk: go by the database size alone
    }
    if (ok && MAX_DB > 0) {
      const { rows } = await this.db.query('SELECT pg_database_size(current_database())::bigint AS n');
      if (Number(rows[0].n) > MAX_DB) ok = false;
    }
    if (!ok && room.ok) this.log.warn('disk guard: files link to Confluence until there is room');
    room.ok = ok;
    return ok;
  }

  private warn(run: Run, message: string) {
    if (run.warnings.length < 50 && !run.warnings.includes(message)) run.warnings.push(message.slice(0, 300));
  }

  private async run(id: string, linkId: string, workspaceId: string, actor: string, client: ConfluenceClient, entry: { stop: boolean }) {
    await Promise.resolve(); // let the caller return first
    const finish = (status: ConfluenceSyncState['status'], warnings: string[], error: string | null = null) =>
      this.db.query(
        `UPDATE confluence_syncs SET status = $2, error = $3, warnings = $4, updated_at = now(), finished_at = now() WHERE id = $1`,
        [id, status, error, JSON.stringify(warnings)],
      );
    const warnings: string[] = [];
    let target = '';
    try {
      const { rows: links } = await this.db.query('SELECT * FROM confluence_links WHERE id = $1', [linkId]);
      const link = links[0];
      const { rows: projects } = await this.db.query('SELECT * FROM projects WHERE id = $1', [link.project_id]);
      target = projects[0].key;
      const { rows: s } = await this.db.query('SELECT since FROM confluence_syncs WHERE id = $1', [id]);
      const run: Run = {
        id, link, project: projects[0], client, actor, since: s[0].since ? new Date(s[0].since) : null, warnings,
        people: new Map(), numbers: new Map(), room: { checked: 0, ok: true },
      };
      await this.list(run);
      const { rows: nums } = await this.db.query(
        `SELECT source_id, number FROM doc_pages WHERE project_id = $1 AND source = 'confluence'`, [run.project.id],
      );
      for (const r of nums) run.numbers.set(r.source_id, r.number);
      const failed: string[] = [];
      for (;;) {
        if (entry.stop) return void (await finish('stopped', warnings));
        const { rows } = await this.db.query(
          `SELECT id, number, title, version, source_id, source_kind, source_version, source_latest, source_extras_due FROM doc_pages
           WHERE source_link_id = $1 AND source_removed_at IS NULL AND (source_version IS DISTINCT FROM source_latest OR source_extras_due)
             AND NOT (id = ANY($2::uuid[]))
           ORDER BY number LIMIT ${BATCH}`,
          [linkId, failed],
        );
        if (!rows.length) break;
        await pool(rows, WORKERS, async (page) => {
          try {
            await this.copy(run, page);
          } catch (err) {
            failed.push(page.id);
            this.warn(run, `${page.title}: ${err instanceof Error ? err.message : String(err)}`);
          }
          await this.progress(id, { warnings: JSON.stringify(warnings) }, { copied: 1 });
        }, () => entry.stop);
      }
      if (run.held) {
        // Files held back for room come in on the next sync, once there is room.
        await this.db.query(
          `UPDATE doc_pages SET source_extras_due = true WHERE source_link_id = $1 AND id IN (
             SELECT page_id FROM doc_attachments WHERE source_id IS NOT NULL AND data IS NULL AND source_version IS NULL AND size <= $2)`,
          [linkId, MAX_FILE],
        );
      }
      await finish('done', warnings);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log.warn(`sync ${id} failed: ${message}`);
      await finish('failed', warnings, message.slice(0, 500)).catch(() => undefined);
    } finally {
      this.running.delete(id);
      const { rows } = await this.db.query('SELECT * FROM confluence_syncs WHERE id = $1', [id]).catch(() => ({ rows: [] as any[] }));
      if (rows[0]) {
        await this.audit.record({
          workspaceId, actor, action: 'docs.confluence_synced', target,
          details: {
            sync: id, status: rows[0].status, created: rows[0].created, updated: rows[0].updated, removed: rows[0].removed,
            attachments: rows[0].attachments, comments: rows[0].comments,
          },
        });
      }
    }
  }

  /**
   * Reads the space's list of pages and posts and lays the tree out in Trace: new pages become
   * placeholders that are filled in next, and every page gets its Confluence parent and place.
   */
  private async list(run: Run) {
    const { client, link, project } = run;
    const space = await client.space(link.space_key).catch(async (err) => {
      // The key can change in Confluence; the id can't.
      const all = await client.spaces();
      const s = all.find((x) => x.id === link.space_id);
      if (!s) throw err;
      return s;
    });
    await this.db.query('UPDATE confluence_links SET space_key = $2, space_name = $3 WHERE id = $1', [link.id, space.key, space.name]);
    const entries = await client.entries(link.space_id);
    // Folders hold pages but aren't listed with them: read the ones pages sit in.
    const byId = new Map(entries.map((e) => [e.id, e]));
    const waiting = entries.filter((e) => e.parentType === 'folder' && e.parentId).map((e) => e.parentId!);
    let folders = 0;
    while (waiting.length && folders < 1000) {
      const fid = waiting.shift()!;
      if (byId.has(fid)) continue;
      try {
        const f = await client.folder(fid);
        byId.set(f.id, f);
        folders++;
        if (f.parentType === 'folder' && f.parentId) waiting.push(f.parentId);
      } catch (err) {
        this.warn(run, `a folder (${fid}) could not be read: ${(err as Error).message}`);
      }
    }
    const all = [...byId.values()];
    const blogId = `blog:${link.space_id}`;
    if (all.some((e) => e.kind === 'blogpost')) {
      all.push({ id: blogId, kind: 'folder', title: 'Blog posts', parentId: null, parentType: null, position: Number.MAX_SAFE_INTEGER, version: 1, authorId: null, createdAt: null });
    }
    const places = layout(all, space.homepageId, blogId);
    let touched = new Set<string>();
    if (run.since) {
      try {
        touched = await client.touchedSince(space.key, (Date.now() - run.since.getTime()) / 60_000 + 15);
      } catch (err) {
        this.warn(run, `new comments and files could not be looked up, so only changed pages were read: ${(err as Error).message}`);
      }
    }
    await this.progress(run.id, { listed: entries.length });

    const { rows: existing } = await this.db.query(
      `SELECT id, source_id, source_version, source_latest, title, parent_id, position, source_removed_at FROM doc_pages
       WHERE project_id = $1 AND source = 'confluence' AND (source_link_id = $2 OR source_link_id IS NULL OR source_id = ANY($3::text[]))`,
      [project.id, link.id, all.map((e) => e.id)],
    );
    const have = new Map(existing.map((r) => [r.source_id as string, r]));
    // New pages, as placeholders, numbered in tree order so the space reads in order.
    const fresh = all.filter((e) => !have.has(e.id));
    const { rows: count } = await this.db.query('SELECT count(*)::int AS n FROM doc_pages WHERE project_id = $1', [project.id]);
    const room = Math.max(0, MAX_PAGES - count[0].n);
    if (fresh.length > room) this.warn(run, `a space in Trace holds at most ${MAX_PAGES} pages; ${fresh.length - room} pages were left out`);
    const adding = fresh.slice(0, room);
    const site = client.address;
    for (let i = 0; i < adding.length; i += 200) {
      const chunk = adding.slice(i, i + 200);
      await this.db.tx(async (tx) => {
        const { rows: num } = await tx.query(
          'UPDATE projects SET next_doc_number = next_doc_number + $2 WHERE id = $1 RETURNING next_doc_number - $2 AS first', [project.id, chunk.length],
        );
        const stub = (e: ConfluenceEntry) => e.kind === 'folder';
        const { rows } = await tx.query(
          `INSERT INTO doc_pages (project_id, number, title, body, emoji, created_by, updated_by, source, source_id, source_kind, source_link_id,
             source_url, source_version, source_latest, source_extras_due, synced_at)
           SELECT $1, $2 + x.i, x.title, '', x.emoji, 'Confluence', 'Confluence', 'confluence', x.sid, x.kind, $3, x.url,
             CASE WHEN x.stub THEN 1 END, x.latest, NOT x.stub, CASE WHEN x.stub THEN now() END
           FROM unnest($4::int[], $5::text[], $6::text[], $7::text[], $8::text[], $9::bool[], $10::int[], $11::text[])
             AS x(i, title, sid, kind, url, stub, latest, emoji)
           RETURNING id, source_id`,
          [
            project.id, num[0].first, link.id, chunk.map((_, j) => j), chunk.map((e) => cleanTitle(e.title) || 'Untitled'),
            chunk.map((e) => e.id), chunk.map((e) => (e.id === blogId ? 'blog' : e.kind)),
            chunk.map((e) => (e.kind === 'folder' ? null : `${site}/wiki/pages/viewpage.action?pageId=${e.id}`)),
            chunk.map(stub), chunk.map((e) => (stub(e) ? 1 : e.version)), chunk.map((e) => (e.kind === 'folder' ? (e.id === blogId ? '📰' : '📁') : '')),
          ],
        );
        await tx.query(
          `INSERT INTO doc_page_versions (page_id, version, title, body, note, actor)
           SELECT d.id, 1, d.title, '', $2, 'Confluence' FROM doc_pages d WHERE d.id = ANY($1::uuid[]) AND d.source_kind IN ('folder', 'blog')`,
          [rows.map((r) => r.id), `${TRACE_MARK}`],
        );
        for (const r of rows) have.set(r.source_id, { id: r.id, source_id: r.source_id, source_version: null, fresh: true });
      });
    }
    // Parents, places and what is due, for every listed entry, in one statement per chunk.
    const listed = all.filter((e) => have.has(e.id));
    const created = adding.filter((e) => e.kind !== 'folder').length;
    let changed = 0;
    for (let i = 0; i < listed.length; i += 500) {
      const chunk = listed.slice(i, i + 500);
      const place = (e: ConfluenceEntry) => places.get(e.id)!;
      const parentRow = (e: ConfluenceEntry) => {
        const p = place(e).parent;
        return p ? (have.get(p)?.id ?? null) : null;
      };
      const due = chunk.map((e) => {
        const r = have.get(e.id)!;
        const moved = e.kind !== 'folder' && !r.fresh && r.source_version != null && r.source_version !== e.version;
        if (moved) changed++;
        return e.kind !== 'folder' && (r.fresh || moved || r.source_version == null || touched.has(e.id));
      });
      await this.db.query(
        `UPDATE doc_pages d SET parent_id = x.parent, position = x.pos, source_link_id = $1, source_removed_at = NULL,
           source_latest = CASE WHEN x.folder THEN d.source_latest ELSE x.latest END,
           source_extras_due = d.source_extras_due OR x.extras,
           title = CASE WHEN x.folder THEN x.title ELSE d.title END
         FROM unnest($2::uuid[], $3::uuid[], $4::float8[], $5::int[], $6::bool[], $7::bool[], $8::text[]) AS x(id, parent, pos, latest, extras, folder, title)
         WHERE d.id = x.id AND x.parent IS DISTINCT FROM x.id`,
        [
          link.id, chunk.map((e) => have.get(e.id)!.id), chunk.map(parentRow), chunk.map((e) => place(e).position),
          chunk.map((e) => e.version), due, chunk.map((e) => e.kind === 'folder'), chunk.map((e) => cleanTitle(e.title) || 'Untitled'),
        ],
      );
    }
    // Pages that left Confluence (deleted, archived or moved to another space) stay, marked.
    const { rowCount: removed } = await this.db.query(
      `UPDATE doc_pages SET source_removed_at = now(), source_latest = source_version, source_extras_due = false
       WHERE source_link_id = $1 AND source_removed_at IS NULL AND NOT (source_id = ANY($2::text[]))`,
      [link.id, listed.map((e) => e.id)],
    );
    const { rows: due } = await this.db.query(
      `SELECT count(*)::int AS n FROM doc_pages WHERE source_link_id = $1 AND source_removed_at IS NULL
         AND (source_version IS DISTINCT FROM source_latest OR source_extras_due)`,
      [link.id],
    );
    await this.progress(run.id, { phase: 'copying', due: due[0].n, created, updated: changed, removed: removed ?? 0 });
  }

  private person(run: Run, accountId: string | null): Promise<{ name: string; userId: string | null }> {
    if (!accountId) return Promise.resolve({ name: 'Confluence', userId: null });
    let p = run.people.get(accountId);
    if (!p) {
      p = (async () => {
        const who = await run.client.user(accountId);
        if (!who) return { name: 'Confluence user', userId: null };
        const { rows } = who.email
          ? await this.db.query('SELECT id FROM users WHERE workspace_id = $1 AND lower(email) = lower($2)', [run.link.workspace_id, who.email])
          : { rows: [] as any[] };
        return { name: who.name, userId: rows[0]?.id ?? null };
      })();
      run.people.set(accountId, p);
    }
    return p;
  }

  private hooks(run: Run, files: { id: string; name: string; mime: string; fileId: string | null }[]) {
    return {
      media: (attrs: Record<string, any>) => mediaMarkdown(attrs, files),
      link: (url: string) => {
        const id = confluenceContentId(url, run.client.address);
        const n = id ? run.numbers.get(id) : undefined;
        return n ? `${run.project.key}-DOC-${n}` : null;
      },
    };
  }

  /** Brings one page up to date: its files, its comments if due, and its body if Confluence has a newer version. */
  private async copy(run: Run, page: any) {
    const kind: 'page' | 'blogpost' = page.source_kind === 'blogpost' ? 'blogpost' : 'page';
    const bodyDue = page.source_version !== page.source_latest;
    const files = await this.copyFiles(run, page, kind);
    if (page.source_extras_due) await this.copyComments(run, page, kind, files);
    if (!bodyDue) {
      await this.db.query('UPDATE doc_pages SET source_extras_due = false, synced_at = now() WHERE id = $1', [page.id]);
      return;
    }
    const b = await run.client.body(kind, page.source_id);
    const hooks = this.hooks(run, files);
    let markdown = adfToMarkdown(b.doc, hooks).trim();
    // The page as Confluence's editor had it, for Trace's editor: expands, columns, merged cells and colours stay.
    let doc: unknown = adfToDoc(b.doc, { link: hooks.link, media: (attrs) => mediaFile(attrs, files) });
    if (markdown.length > MAX_BODY || JSON.stringify(doc).length > MAX_BODY * 8) doc = null;
    if (markdown.length > MAX_BODY) {
      markdown = `${markdown.slice(0, MAX_BODY - 200)}\n\n> [!WARNING]\n> This page is longer than Trace keeps; open it in Confluence for the rest.`;
      this.warn(run, `${b.title}: longer than a Trace page holds, so it was cut short`);
    }
    const author = await this.person(run, b.authorId);
    const title = cleanTitle(b.title) || 'Untitled';
    let dropLive = false;
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query('SELECT version, title, body, content, source_version, live IS NOT NULL AS live FROM doc_pages WHERE id = $1 FOR UPDATE', [page.id]);
      const now = rows[0];
      const first = now.source_version == null;
      if (!first) {
        const { rows: last } = await tx.query('SELECT note FROM doc_page_versions WHERE page_id = $1 ORDER BY version DESC LIMIT 1', [page.id]);
        if (last[0] && !String(last[0].note).startsWith(TRACE_MARK)) {
          this.warn(run, `${title} was edited in Trace and changed in Confluence; Confluence's version is in now, and the Trace edit is in its history`);
        }
      }
      const content = first || title !== now.title || markdown !== now.body || !sameJson(doc, now.content);
      const version = first ? now.version : content ? now.version + 1 : now.version;
      const url = b.webui ? `${run.client.address}/wiki${b.webui}` : null;
      await tx.query(
        `UPDATE doc_pages SET title = $2, body = $3, content = $10, version = $4, updated_by = $5, updated_at = COALESCE($6::timestamptz, now()),
           source_version = $7, source_latest = GREATEST(source_latest, $7), source_extras_due = false, synced_at = now(),
           source_url = COALESCE($8, source_url), owner_id = COALESCE(owner_id, $9)
         WHERE id = $1`,
        [page.id, title, markdown, version, author.name, b.createdAt, b.version, url, author.userId, doc],
      );
      if (content) {
        await tx.query(
          `INSERT INTO doc_page_versions (page_id, version, title, body, content, note, actor) VALUES ($1, $2, $3, $4, $7, $5, $6)
           ON CONFLICT (page_id, version) DO UPDATE SET title = $3, body = $4, content = $7, note = $5, actor = $6`,
          [page.id, version, title, markdown, `${TRACE_MARK} version ${b.version}`, author.name, doc],
        );
        await this.docs.storeRefs(tx, { workspaceId: run.link.workspace_id }, run.project, page.id, markdown);
        dropLive = now.live;
      }
    });
    // Confluence's newer version replaces the draft anyone was editing live in Trace.
    if (dropLive) await this.collab.drop(page.id);
  }

  /** The page's files: new and changed ones are downloaded, ones gone from Confluence are removed. */
  private async copyFiles(run: Run, page: any, kind: 'page' | 'blogpost') {
    const list: ConfluenceAttachment[] = await run.client.attachments(kind, page.source_id);
    const { rows: have } = await this.db.query(
      'SELECT id, source_id, source_version, data IS NOT NULL AS stored FROM doc_attachments WHERE page_id = $1 AND source_id IS NOT NULL', [page.id],
    );
    const byId = new Map(have.map((r) => [r.source_id, r]));
    let copied = 0;
    await pool(list, FILE_WORKERS, async (a) => {
      const old = byId.get(a.id);
      const big = a.fileSize > MAX_FILE;
      if (old && old.source_version === a.version && (old.stored || big)) return;
      let data: Buffer | null = null;
      let held = false; // not downloaded: failed, or no room
      let noRoom = false;
      if (!big && !(await this.hasRoom(run))) {
        held = noRoom = true;
        run.held = true;
        if (old?.stored) return; // keep the older copy until there is room for the new one
        this.warn(run, 'the disk is nearly full, so new files link to Confluence for now; sync again once there is room to copy them');
      } else if (!big) {
        try {
          data = await run.client.download(page.source_id, a.id, MAX_FILE);
        } catch (err) {
          this.warn(run, `${page.title}: ${a.title} could not be downloaded (${(err as Error).message})`);
          if (old) return;
          held = true;
        }
        if (data === null && !held) this.warn(run, `${page.title}: ${a.title} is larger than ${MAX_FILE / 1024 / 1024} MB, so the page links to it in Confluence`);
      } else {
        this.warn(run, `${page.title}: ${a.title} is larger than ${MAX_FILE / 1024 / 1024} MB, so the page links to it in Confluence`);
      }
      await this.db.query(
        `INSERT INTO doc_attachments (page_id, file_name, mime, size, data, source_id, source_file_id, source_version, source_url, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Confluence')
         ON CONFLICT (page_id, source_id) WHERE source_id IS NOT NULL DO UPDATE SET file_name = $2, mime = $3, size = $4, data = $5,
           source_file_id = $7, source_version = $8, source_url = $9, updated_at = now()`,
        [page.id, a.title.slice(0, 255), a.mediaType.slice(0, 120), data?.length ?? a.fileSize, data, a.id, a.fileId,
          // A file held back for room keeps no version, so a later sync fetches it.
          noRoom ? null : a.version,
          a.webui ? `${run.client.address}/wiki${a.webui}` : null],
      );
      if (data) copied++;
    });
    await this.db.query(
      'DELETE FROM doc_attachments WHERE page_id = $1 AND source_id IS NOT NULL AND NOT (source_id = ANY($2::text[]))', [page.id, list.map((a) => a.id)],
    );
    if (copied) await this.progress(run.id, {}, { attachments: copied });
    const { rows } = await this.db.query(
      'SELECT id, file_name AS name, mime, source_file_id AS "fileId" FROM doc_attachments WHERE page_id = $1', [page.id],
    );
    return rows as { id: string; name: string; mime: string; fileId: string | null }[];
  }

  /**
   * The page's Confluence comments, footer and inline, with replies. Ones deleted in Confluence
   * go; a comment resolved in Trace stays resolved. Comments written in Trace are left alone.
   */
  private async copyComments(run: Run, page: any, kind: 'page' | 'blogpost', files: { id: string; name: string; mime: string; fileId: string | null }[]) {
    const list = await run.client.comments(kind, page.source_id);
    const names = new Map<string, string>();
    let added = 0;
    const keep: string[] = [];
    for (const c of list) {
      const who = await this.person(run, c.authorId);
      names.set(c.id, who.name);
      let body = adfToMarkdown(c.doc, this.hooks(run, files)).trim();
      if (!body) continue;
      if (c.parentId) body = `↪ Reply to ${names.get(c.parentId) ?? 'a comment'}: ${body}`;
      keep.push(c.id);
      const { rows } = await this.db.query(
        `INSERT INTO doc_comments (page_id, author_id, actor, body, quote, resolved_at, resolved_by, created_at, source_id)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() END, CASE WHEN $6 THEN 'Confluence' END, COALESCE($7::timestamptz, now()), $8)
         ON CONFLICT (page_id, source_id) WHERE source_id IS NOT NULL DO UPDATE SET author_id = $2, actor = $3, body = $4, quote = $5,
           resolved_at = COALESCE(doc_comments.resolved_at, EXCLUDED.resolved_at), resolved_by = COALESCE(doc_comments.resolved_by, EXCLUDED.resolved_by)
         RETURNING (xmax = 0) AS inserted`,
        [page.id, who.userId, who.name, body.slice(0, 10_000), c.quote.slice(0, 1000), c.resolved, c.createdAt, c.id],
      );
      if (rows[0]?.inserted) added++;
    }
    await this.db.query(
      'DELETE FROM doc_comments WHERE page_id = $1 AND source_id IS NOT NULL AND NOT (source_id = ANY($2::text[]))', [page.id, keep],
    );
    if (added) await this.progress(run.id, {}, { comments: added });
  }

  // ---- files on pages ----

  async attachments(ctx: RequestContext, key: string, number: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT a.id, a.file_name, a.mime, a.size, a.data IS NOT NULL AS stored, a.source_url, a.created_by, a.updated_at
       FROM doc_attachments a JOIN doc_pages d ON d.id = a.page_id WHERE d.project_id = $1 AND d.number = $2 ORDER BY lower(a.file_name)`,
      [project.id, Number(number) || 0],
    );
    return rows;
  }

  /** A file's bytes, for someone who can read its page. */
  async file(ctx: RequestContext, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException('file not found');
    const { rows } = await this.db.query(
      `SELECT a.file_name, a.mime, a.data FROM doc_attachments a JOIN doc_pages d ON d.id = a.page_id JOIN projects p ON p.id = d.project_id
       WHERE a.id = $1 AND p.workspace_id = $2 AND ${browsable(ctx.userId)}`,
      [id, ctx.workspaceId],
    );
    if (!rows[0]) throw new NotFoundException('file not found');
    if (!rows[0].data) throw new NotFoundException('this file is larger than Trace keeps; open it in Confluence');
    return rows[0] as { file_name: string; mime: string; data: Buffer };
  }
}
