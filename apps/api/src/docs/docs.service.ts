import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { browsable } from '../access/access.guard.js';
import { AuditService, requestInfo } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { parseRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { JiraService } from '../import/jira.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import {
  cleanTitle, diffLines, fillTemplate, linkTasks, mentions, MAX_BODY, openTasks, positionBetween, TEMPLATES, wouldCycle,
  type PageStatus,
} from './docs.js';
import { CollabService } from './collab.js';
import { type AtlassianTarget, linkKey, type LinkTarget, pageUrls, parseAtlassianUrl } from './links.js';
import { adfToDoc, isPageDoc, sameJson, linkTasksInDoc, type PmNode } from './adf.js';

/** A page as the tree lists it: no body. */
export interface PageNode {
  id: string;
  number: number;
  ref: string;
  parent_id: string | null;
  position: number;
  title: string;
  emoji: string;
  status: PageStatus;
  updated_at: string;
  updated_by: string;
  /** The Confluence space it was synced from, if any. */
  space: string | null;
}

/** A thing a page mentions, as its live chip shows it now. */
export interface LiveRef {
  ref: string;
  kind: 'item' | 'case' | 'page';
  title: string;
  /** Item: its stage; case: its latest result; page: its status. */
  status: string | null;
  /** Item: its project's own status name. */
  state?: string | null;
  type?: string | null;
  assignee?: string | null;
  updated_at?: string;
}

const NODE = `d.id, d.number, p.key || '-DOC-' || d.number AS ref, d.parent_id, d.position, d.title, d.emoji, d.status,
  d.updated_at, d.updated_by, d.source_link_id AS link, (SELECT l.space_name FROM confluence_links l WHERE l.id = d.source_link_id) AS space`;

/** At most this many pages in one space, and open tasks turned into items at once. */
export const MAX_PAGES = Math.max(1, Number(process.env.TRACE_DOCS_MAX_PAGES) || 20_000);
export const MAX_TASKS = 50;

/** Docs: each project is a space of pages, linked live to its work. */
@Injectable()
export class DocsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly items: WorkItemsService,
    private readonly jira: JiraService,
    private readonly collab: CollabService,
  ) {}

  templates() {
    return TEMPLATES.map(({ id, name, emoji, description }) => ({ id, name, emoji, description }));
  }

  /** Every page of a space, in tree order (parents first, siblings by position). */
  async tree(ctx: RequestContext, key: string): Promise<PageNode[]> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT ${NODE} FROM doc_pages d JOIN projects p ON p.id = d.project_id WHERE d.project_id = $1
       ORDER BY d.position, d.number`,
      [project.id],
    );
    return rows;
  }

  private async page(db: Queryable, project: ProjectRow, number: number | string, lock = false) {
    const n = Number(number);
    if (!Number.isInteger(n) || n < 1) throw new NotFoundException(`page ${number} is not in ${project.key}`);
    const { rows } = await db.query(
      `SELECT *, to_char(verified_until, 'YYYY-MM-DD') AS verified_until, live IS NOT NULL AS live FROM doc_pages WHERE project_id = $1 AND number = $2 ${lock ? 'FOR UPDATE' : ''}`, [project.id, n],
    );
    if (!rows[0]) throw new NotFoundException(`${project.key}-DOC-${n} not found`);
    return rows[0];
  }

  /** A page with its body, what it mentions as it is now, what links to it, and what has moved on since it was written. */
  async get(ctx: RequestContext, key: string, number: string | number) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const page = await this.page(this.db, project, number);
    // For the Docs home: what each person read lately, and what many people read.
    if (!requestInfo.getStore()?.quiet) await this.db.query(
      `INSERT INTO doc_views (user_id, page_id) VALUES ($1, $2)
       ON CONFLICT (user_id, page_id) DO UPDATE SET viewed_at = now(), views = doc_views.views + 1`,
      [ctx.userId, page.id],
    );
    const [crumbs, owner, refs, backlinks, comments, children] = await Promise.all([
      this.db.query(
        `WITH RECURSIVE up AS (
           SELECT id, parent_id, number, title, emoji, 0 AS depth FROM doc_pages WHERE id = $1
           UNION ALL
           SELECT d.id, d.parent_id, d.number, d.title, d.emoji, up.depth + 1 FROM doc_pages d JOIN up ON d.id = up.parent_id WHERE up.depth < 50
         )
         SELECT number, title, emoji FROM up WHERE depth > 0 ORDER BY depth DESC`,
        [page.id],
      ),
      page.owner_id ? this.db.query('SELECT id, name, email FROM users WHERE id = $1', [page.owner_id]) : Promise.resolve({ rows: [] }),
      this.liveRefs(ctx, page.id),
      this.db.query(
        `SELECT p.key || '-DOC-' || d.number AS ref, d.number, d.title, d.emoji, p.key AS project_key
         FROM doc_refs r JOIN doc_pages d ON d.id = r.page_id JOIN projects p ON p.id = d.project_id
         WHERE r.target_page_id = $1 AND ${browsable(ctx.userId)} ORDER BY d.title`,
        [page.id],
      ),
      this.db.query('SELECT count(*) FILTER (WHERE resolved_at IS NULL)::int AS open FROM doc_comments WHERE page_id = $1', [page.id]),
      this.db.query(
        `SELECT ${NODE} FROM doc_pages d JOIN projects p ON p.id = d.project_id WHERE d.parent_id = $1 ORDER BY d.position, d.number`,
        [page.id],
      ),
    ]);
    // Work the page names that changed after the page was last edited: the page may be out of date.
    const checked = page.verified_at && page.verified_at > page.updated_at ? page.verified_at : page.updated_at;
    const changed = refs.filter((r) => r.kind === 'item' && r.updated_at && r.updated_at > checked);
    const expired = page.status === 'verified' && !!page.verified_until && page.verified_until < new Date().toISOString().slice(0, 10);
    const { search: _search, ...rest } = page;
    const links = await this.linkTargets(ctx, project, page.body, page.content).catch(() => ({}));
    return {
      ...rest,
      links,
      ref: `${project.key}-DOC-${page.number}`,
      project_key: project.key,
      breadcrumbs: crumbs.rows,
      owner: owner.rows[0] ?? null,
      refs,
      backlinks: backlinks.rows,
      children: children.rows,
      open_comments: comments.rows[0].open,
      open_tasks: openTasks(page.body).length,
      freshness: { changed: changed.map((r) => ({ ref: r.ref, title: r.title, state: r.state ?? r.status, updated_at: r.updated_at })), expired: !!expired },
    };
  }

  /**
   * Where the page's Atlassian links go in Trace, by address: the copied Confluence page (by id on
   * the connected site, else by the title in the address), the work item a Jira issue was imported
   * as, or the copied file. Only targets the caller can browse; links with none stay as they are.
   */
  async linkTargets(ctx: RequestContext, project: ProjectRow, body: string, content: unknown): Promise<Record<string, LinkTarget>> {
    const urls = pageUrls(body, content);
    if (!urls.length) return {};
    const { rows: s } = await this.db.query('SELECT site_url FROM jira_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    const site: string | null = s[0]?.site_url ?? null;
    // Keyed without the #section: the reader looks links up the same way, so an anchor with brackets in it,
    // such as #Release-238---(V-4.60.19), can't make the two disagree.
    const parsed = [...new Set(urls.map(linkKey))].map((u) => [u, parseAtlassianUrl(u, site)] as const).filter((x): x is [string, AtlassianTarget] => !!x[1]);
    if (!parsed.length) return {};
    const ids = new Set<string>(), titles = new Set<string>(), keys = new Set<string>(), filePages = new Set<string>();
    for (const [, t] of parsed) {
      if (t.kind === 'page') {
        if (t.id) ids.add(t.id);
        if (t.title) titles.add(t.title.toLowerCase());
      } else if (t.kind === 'issue') keys.add(t.key);
      else filePages.add(t.pageId);
    }
    const seen = browsable(ctx.userId);
    const [byId, byTitle, issues, files] = await Promise.all([
      ids.size
        ? this.db.query(
          `SELECT d.source_id, p.key || '-DOC-' || d.number AS ref, d.title, d.project_id FROM doc_pages d JOIN projects p ON p.id = d.project_id
           WHERE p.workspace_id = $1 AND d.source = 'confluence' AND d.source_id = ANY($2) AND ${seen}`, [ctx.workspaceId, [...ids]])
        : { rows: [] },
      titles.size
        ? this.db.query(
          `SELECT lower(d.title) AS t, p.key || '-DOC-' || d.number AS ref, d.title, d.project_id, l.space_key FROM doc_pages d JOIN projects p ON p.id = d.project_id
           LEFT JOIN confluence_links l ON l.id = d.source_link_id
           WHERE p.workspace_id = $1 AND lower(d.title) = ANY($2) AND ${seen}`, [ctx.workspaceId, [...titles]])
        : { rows: [] },
      keys.size
        ? this.db.query(
          `SELECT e.external_key, p.key || '-' || w.number AS ref, w.title, w.project_id FROM external_refs e
           JOIN work_items w ON w.id = e.entity_id JOIN projects p ON p.id = w.project_id
           WHERE p.workspace_id = $1 AND e.source = 'jira' AND e.entity_type = 'work_item' AND e.external_key = ANY($2) AND ${seen}`, [ctx.workspaceId, [...keys]])
        : { rows: [] },
      filePages.size
        ? this.db.query(
          `SELECT a.id, a.file_name, d.source_id FROM doc_attachments a JOIN doc_pages d ON d.id = a.page_id JOIN projects p ON p.id = d.project_id
           WHERE p.workspace_id = $1 AND d.source_id = ANY($2) AND a.data IS NOT NULL AND ${seen}`, [ctx.workspaceId, [...filePages]])
        : { rows: [] },
    ]);
    // Several matches: this project's first; still several, no guess.
    const pick = <R extends { project_id: string }>(rows: R[]): R | null => {
      const here = rows.filter((r) => r.project_id === project.id);
      const from = here.length ? here : rows;
      return from.length === 1 ? from[0] : null;
    };
    const group = <R,>(rows: R[], key: (r: R) => string) => {
      const m = new Map<string, R[]>();
      for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
      return m;
    };
    const idRows = group(byId.rows, (r: any) => r.source_id);
    const titleRows = group(byTitle.rows, (r: any) => r.t);
    const issueRows = group(issues.rows, (r: any) => r.external_key);
    const fileRows = group(files.rows, (r: any) => `${r.source_id}/${r.file_name}`);
    const out: Record<string, LinkTarget> = {};
    for (const [url, t] of parsed) {
      let hit: any = null;
      if (t.kind === 'page') {
        hit = (t.id && pick(idRows.get(t.id) ?? [])) || null;
        if (!hit && t.title) {
          const named = titleRows.get(t.title.toLowerCase()) ?? [];
          const inSpace = t.space ? named.filter((r: any) => r.space_key?.toLowerCase() === t.space!.toLowerCase()) : [];
          hit = pick(inSpace.length ? inSpace : named);
        }
        if (hit) out[url] = { kind: 'page', ref: hit.ref, title: hit.title };
      } else if (t.kind === 'issue') {
        hit = pick(issueRows.get(t.key) ?? []);
        if (hit) out[url] = { kind: 'item', ref: hit.ref, title: hit.title };
      } else {
        const f = fileRows.get(`${t.pageId}/${t.name}`)?.[0];
        if (f) out[url] = { kind: 'file', ref: f.id, title: f.file_name };
      }
    }
    return out;
  }

  /** What a page mentions, read now, limited to projects the caller can browse. */
  private async liveRefs(ctx: RequestContext, pageId: string): Promise<LiveRef[]> {
    const { rows } = await this.db.query(
      `SELECT 'item' AS kind, p.key || '-' || w.number AS ref, w.title, w.status, w.type,
              (SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id) AS state, u.name AS assignee, w.updated_at
       FROM doc_refs r JOIN work_items w ON w.id = r.work_item_id JOIN projects p ON p.id = w.project_id
       LEFT JOIN users u ON u.id = w.assignee_id
       WHERE r.page_id = $1 AND ${browsable(ctx.userId)}
       UNION ALL
       SELECT 'case', p.key || '-TC-' || t.number, t.title,
              (SELECT res.status FROM test_results res WHERE res.test_case_id = t.id AND res.status <> 'untested'
               ORDER BY res.recorded_at DESC LIMIT 1),
              NULL, NULL, NULL, t.updated_at
       FROM doc_refs r JOIN test_cases t ON t.id = r.test_case_id JOIN projects p ON p.id = t.project_id
       WHERE r.page_id = $1 AND ${browsable(ctx.userId)}
       UNION ALL
       SELECT 'page', p.key || '-DOC-' || d.number, d.title, d.status, NULL, NULL, NULL, d.updated_at
       FROM doc_refs r JOIN doc_pages d ON d.id = r.target_page_id JOIN projects p ON p.id = d.project_id
       WHERE r.page_id = $1 AND ${browsable(ctx.userId)}`,
      [pageId],
    );
    return rows;
  }

  /** What any text mentions, such as a ticket's description: items, cases and pages the caller can browse. */
  async refsIn(ctx: RequestContext, project: ProjectRow, text: string): Promise<LiveRef[]> {
    const m = mentions(text);
    const seen = browsable(ctx.userId);
    const pairs = (list: { key: string; number: number }[]) => [list.map((x) => x.key), list.map((x) => x.number)];
    const [items, cases, pages] = await Promise.all([
      m.items.length
        ? this.db.query(
          `SELECT 'item' AS kind, p.key || '-' || w.number AS ref, w.title, w.status, w.type,
                  (SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id) AS state, u.name AS assignee, w.updated_at
           FROM work_items w JOIN projects p ON p.id = w.project_id LEFT JOIN users u ON u.id = w.assignee_id
           WHERE p.workspace_id = $1 AND (p.key, w.number) IN (SELECT * FROM unnest($2::text[], $3::int[])) AND ${seen}`,
          [ctx.workspaceId, ...pairs(m.items)])
        : { rows: [] },
      m.cases.length
        ? this.db.query(
          `SELECT 'case' AS kind, p.key || '-TC-' || t.number AS ref, t.title,
                  (SELECT res.status FROM test_results res WHERE res.test_case_id = t.id AND res.status <> 'untested'
                   ORDER BY res.recorded_at DESC LIMIT 1) AS status, t.updated_at
           FROM test_cases t JOIN projects p ON p.id = t.project_id
           WHERE p.workspace_id = $1 AND (p.key, t.number) IN (SELECT * FROM unnest($2::text[], $3::int[])) AND ${seen}`,
          [ctx.workspaceId, ...pairs(m.cases)])
        : { rows: [] },
      m.pages.length || m.titles.length
        ? this.db.query(
          `SELECT 'page' AS kind, p.key || '-DOC-' || d.number AS ref, d.title, d.status, d.updated_at
           FROM doc_pages d JOIN projects p ON p.id = d.project_id
           WHERE p.workspace_id = $1 AND ((p.key, d.number) IN (SELECT * FROM unnest($2::text[], $3::int[]))
             OR (d.project_id = $4 AND lower(d.title) = ANY($5::text[]))) AND ${seen}`,
          [ctx.workspaceId, ...pairs(m.pages), project.id, m.titles.map((t) => t.toLowerCase())])
        : { rows: [] },
    ]);
    return [...items.rows, ...cases.rows, ...pages.rows];
  }

  /** Works out what a page mentions and stores it, for backlinks and the item panel. */
  async storeRefs(db: Queryable, ctx: Pick<RequestContext, 'workspaceId'>, project: ProjectRow, pageId: string, body: string) {
    const m = mentions(body);
    await db.query('DELETE FROM doc_refs WHERE page_id = $1', [pageId]);
    const pairs = (list: { key: string; number: number }[]) => [list.map((x) => x.key), list.map((x) => x.number)];
    if (m.items.length) {
      const [keys, nums] = pairs(m.items);
      await db.query(
        `INSERT INTO doc_refs (page_id, work_item_id)
         SELECT DISTINCT $1::uuid, w.id FROM unnest($3::text[], $4::int[]) AS x(key, number)
         JOIN projects p ON p.key = x.key AND p.workspace_id = $2 JOIN work_items w ON w.project_id = p.id AND w.number = x.number
         ON CONFLICT DO NOTHING`,
        [pageId, ctx.workspaceId, keys, nums],
      );
    }
    if (m.cases.length) {
      const [keys, nums] = pairs(m.cases);
      await db.query(
        `INSERT INTO doc_refs (page_id, test_case_id)
         SELECT DISTINCT $1::uuid, t.id FROM unnest($3::text[], $4::int[]) AS x(key, number)
         JOIN projects p ON p.key = x.key AND p.workspace_id = $2 JOIN test_cases t ON t.project_id = p.id AND t.number = x.number
         ON CONFLICT DO NOTHING`,
        [pageId, ctx.workspaceId, keys, nums],
      );
    }
    if (m.pages.length || m.titles.length) {
      const [keys, nums] = pairs(m.pages);
      await db.query(
        `INSERT INTO doc_refs (page_id, target_page_id)
         SELECT DISTINCT $1::uuid, d.id FROM doc_pages d JOIN projects p ON p.id = d.project_id
         WHERE p.workspace_id = $2 AND d.id <> $1 AND (
           (p.key, d.number) IN (SELECT * FROM unnest($3::text[], $4::int[]))
           OR (d.project_id = $5 AND lower(d.title) = ANY($6::text[])))
         ON CONFLICT DO NOTHING`,
        [pageId, ctx.workspaceId, keys, nums, project.id, m.titles.map((t) => t.toLowerCase())],
      );
    }
  }

  /** Pages that link to `title` with [[...]] before a page had that title: work their links out again. */
  private async relink(db: Queryable, ctx: RequestContext, project: ProjectRow, title: string) {
    const { rows } = await db.query(
      `SELECT id, body FROM doc_pages WHERE project_id = $1 AND position('[[' || lower($2) IN lower(body)) > 0`, [project.id, title],
    );
    for (const r of rows) await this.storeRefs(db, ctx, project, r.id, r.body);
  }

  private async position(db: Queryable, projectId: string, parentId: string | null, beforeId?: string | null): Promise<number> {
    const { rows } = await db.query(
      `SELECT id, position FROM doc_pages WHERE project_id = $1 AND parent_id IS NOT DISTINCT FROM $2 ORDER BY position, number`,
      [projectId, parentId],
    );
    if (!beforeId) return positionBetween(rows.at(-1)?.position ?? null, null);
    const i = rows.findIndex((r) => r.id === beforeId);
    if (i < 0) return positionBetween(rows.at(-1)?.position ?? null, null);
    return positionBetween(i > 0 ? rows[i - 1].position : null, rows[i].position);
  }

  private async parentId(db: Queryable, project: ProjectRow, parent: number | null | undefined): Promise<string | null> {
    if (parent == null) return null;
    return (await this.page(db, project, parent)).id;
  }

  async create(
    ctx: RequestContext, key: string,
    dto: { title: string; body?: string; content?: PmNode | null; emoji?: string; parent?: number | null; template?: string; release?: string },
  ) {
    const title = cleanTitle(dto.title);
    if (!title) throw new BadRequestException('a page needs a title');
    const template = dto.template ? TEMPLATES.find((t) => t.id === dto.template) : null;
    if (dto.template && !template) throw new BadRequestException(`no template "${dto.template}"; use one of: ${TEMPLATES.map((t) => t.id).join(', ')}`);
    const created = await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const { rows: count } = await tx.query('SELECT count(*)::int AS n FROM doc_pages WHERE project_id = $1', [project.id]);
      if (count[0].n >= MAX_PAGES) throw new BadRequestException(`a space holds at most ${MAX_PAGES} pages`);
      const parentId = await this.parentId(tx, project, dto.parent);
      const body = dto.body ?? (template ? fillTemplate(template, project.key, dto.release) : '');
      if (body.length > MAX_BODY) throw new BadRequestException('the page is too long');
      const content = pageContent(dto.content, body);
      const { rows: num } = await tx.query(
        'UPDATE projects SET next_doc_number = next_doc_number + 1 WHERE id = $1 RETURNING next_doc_number - 1 AS n', [project.id],
      );
      const { rows } = await tx.query(
        `INSERT INTO doc_pages (project_id, number, parent_id, position, title, emoji, body, content, owner_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING id, number`,
        [project.id, num[0].n, parentId, await this.position(tx, project.id, parentId), title,
          dto.emoji ?? template?.emoji ?? '', body, content, ctx.userId, ctx.actor],
      );
      await tx.query(
        'INSERT INTO doc_page_versions (page_id, version, title, body, content, note, actor) VALUES ($1, 1, $2, $3, $4, $5, $6)',
        [rows[0].id, title, body, content, template ? `Created from ${template.name}` : 'Created', ctx.actor],
      );
      await this.storeRefs(tx, ctx, project, rows[0].id, body);
      await this.relink(tx, ctx, project, title);
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'doc.created', target: `${project.key}-DOC-${rows[0].number}`, details: { title } }, tx);
      return { key: project.key, number: rows[0].number as number };
    });
    return this.get(ctx, created.key, created.number);
  }

  /**
   * Saves a page. A change to its title or body is a new version; when `baseVersion` is given and
   * someone saved since, nothing is saved and the answer is a 409 with their version, so no edit
   * is ever lost silently.
   */
  async update(
    ctx: RequestContext, key: string, number: string,
    dto: {
      title?: string; body?: string; content?: PmNode | null; emoji?: string; baseVersion?: number; note?: string;
      status?: PageStatus; verifiedUntil?: string | null; ownerId?: string | null;
      /** Saved from the live editor, so its shared draft is this version and stays. */
      live?: boolean;
    },
  ) {
    let dropLive: string | null = null;
    const saved = await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const page = await this.page(tx, project, number, true);
      const title = dto.title === undefined ? page.title : cleanTitle(dto.title);
      if (!title) throw new BadRequestException('a page needs a title');
      const body = dto.body ?? page.body;
      if (body.length > MAX_BODY) throw new BadRequestException('the page is too long');
      // A new body without content (a Markdown edit, or an API client) makes the Markdown the whole page again.
      const doc = dto.content !== undefined ? pageContent(dto.content, body) : dto.body !== undefined && dto.body !== page.body ? null : page.content;
      const content = title !== page.title || body !== page.body || !sameJson(doc, page.content);
      if (content && dto.baseVersion !== undefined && dto.baseVersion !== page.version) {
        throw new ConflictException({
          message: `${page.updated_by} saved version ${page.version} while you were editing; your changes are not saved yet`,
          version: page.version, title: page.title, body: page.body, content: page.content, updated_by: page.updated_by,
        });
      }
      if (dto.ownerId) {
        const { rowCount } = await tx.query('SELECT 1 FROM users WHERE id = $1 AND workspace_id = $2', [dto.ownerId, ctx.workspaceId]);
        if (!rowCount) throw new BadRequestException(`${dto.ownerId} is not a member of this workspace`);
      }
      const status = dto.status ?? page.status;
      // Verifying a page keeps it verified for 90 days unless a date is given.
      const verifiedUntil = dto.verifiedUntil !== undefined
        ? dto.verifiedUntil
        : dto.status === 'verified' && page.status !== 'verified'
          ? new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)
          : status === 'verified' ? page.verified_until : null;
      const version = content ? page.version + 1 : page.version;
      await tx.query(
        `UPDATE doc_pages SET title = $2, body = $3, content = $12, emoji = $4, status = $5, verified_until = $6, owner_id = $7, version = $8,
           verified_at = CASE WHEN $11 THEN now() ELSE verified_at END,
           updated_by = CASE WHEN $9 THEN $10 ELSE updated_by END, updated_at = CASE WHEN $9 THEN now() ELSE updated_at END
         WHERE id = $1`,
        [page.id, title, body, dto.emoji ?? page.emoji, status, verifiedUntil,
          dto.ownerId === undefined ? page.owner_id : dto.ownerId, version, content, ctx.actor, dto.status === 'verified', doc],
      );
      if (content) {
        await tx.query(
          'INSERT INTO doc_page_versions (page_id, version, title, body, content, note, actor) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [page.id, version, title, body, doc, (dto.note ?? '').slice(0, 300), ctx.actor],
        );
        if (body !== page.body) await this.storeRefs(tx, ctx, project, page.id, body);
        if (title !== page.title) await this.relink(tx, ctx, project, title);
        // A save from outside the live editor replaces the shared draft its editors work on.
        if (!dto.live && page.live) dropLive = page.id;
      }
      if (content || status !== page.status) {
        await this.audit.record({
          workspaceId: ctx.workspaceId, action: 'doc.changed', target: `${project.key}-DOC-${page.number}`,
          details: { version, ...(status !== page.status ? { status: { from: page.status, to: status } } : {}) },
        }, tx);
      }
      return project.key;
    });
    if (dropLive) await this.collab.drop(dropLive);
    return this.get(ctx, saved, number);
  }

  /**
   * Starts the page's live draft (a Yjs update from the editor) when it has none, so the editors
   * who open it next all join the same one. `version` is the saved version the draft starts from.
   */
  async startLive(ctx: RequestContext, key: string, number: string, dto: { state: string; version: number }) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const page = await this.page(this.db, project, number);
    if (page.live) return { id: page.id, started: false };
    if (dto.version !== page.version) {
      throw new ConflictException({ message: `${page.updated_by} saved version ${page.version}; reopen the page`, version: page.version });
    }
    let started: boolean;
    try {
      started = await this.collab.seed(page.id, Buffer.from(dto.state, 'base64'));
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'not a live draft');
    }
    return { id: page.id, started };
  }

  /** Moves a page under another (or to the top level), before a sibling or at the end. */
  async move(ctx: RequestContext, key: string, number: string, dto: { parent?: number | null; before?: number | null }) {
    await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const page = await this.page(tx, project, number, true);
      const parentId = await this.parentId(tx, project, dto.parent);
      const { rows } = await tx.query('SELECT id, parent_id FROM doc_pages WHERE project_id = $1', [project.id]);
      if (wouldCycle(page.id, parentId, new Map(rows.map((r) => [r.id, r.parent_id])))) {
        throw new BadRequestException('a page cannot move under itself or one of its own pages');
      }
      const before = dto.before == null ? null : (await this.page(tx, project, dto.before)).id;
      const position = await this.position(tx, project.id, parentId, before === page.id ? null : before);
      await tx.query('UPDATE doc_pages SET parent_id = $2, position = $3 WHERE id = $1', [page.id, parentId, position]);
    });
    return this.tree(ctx, key);
  }

  /** Deletes a page. Its own pages move up to its parent, so nothing else is lost. */
  async remove(ctx: RequestContext, key: string, number: string) {
    return this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const page = await this.page(tx, project, number, true);
      const { rowCount } = await tx.query('UPDATE doc_pages SET parent_id = $2 WHERE parent_id = $1', [page.id, page.parent_id]);
      await tx.query('DELETE FROM doc_pages WHERE id = $1', [page.id]);
      if (page.live) await this.collab.drop(page.id);
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'doc.removed', target: `${project.key}-DOC-${page.number}`,
        details: { title: page.title, movedUp: rowCount },
      }, tx);
      return { removed: `${project.key}-DOC-${page.number}`, title: page.title, movedUp: rowCount ?? 0 };
    });
  }

  async versions(ctx: RequestContext, key: string, number: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const page = await this.page(this.db, project, number);
    const { rows } = await this.db.query(
      `SELECT version, title, note, actor, created_at, length(body) AS size FROM doc_page_versions WHERE page_id = $1 ORDER BY version DESC`,
      [page.id],
    );
    return rows;
  }

  /** One version, and its line diff against another (the one before it by default). */
  async version(ctx: RequestContext, key: string, number: string, version: number, against?: number) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const page = await this.page(this.db, project, number);
    const other = against ?? version - 1;
    const { rows } = await this.db.query(
      'SELECT version, title, body, note, actor, created_at FROM doc_page_versions WHERE page_id = $1 AND version = ANY($2::int[])',
      [page.id, [version, other]],
    );
    const v = rows.find((r) => r.version === version);
    if (!v) throw new NotFoundException(`version ${version} not found`);
    const base = rows.find((r) => r.version === other);
    return { ...v, against: base?.version ?? null, diff: diffLines(base?.body ?? '', v.body) };
  }

  /** Brings back an old version as a new one; nothing in between is lost. */
  async restore(ctx: RequestContext, key: string, number: string, version: number) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const page = await this.page(this.db, project, number);
    const { rows } = await this.db.query('SELECT title, body, content FROM doc_page_versions WHERE page_id = $1 AND version = $2', [page.id, version]);
    if (!rows[0]) throw new NotFoundException(`version ${version} not found`);
    return this.update(ctx, key, number, { title: rows[0].title, body: rows[0].body, content: rows[0].content, note: `Restored version ${version}` });
  }

  // ---- comments ----

  async comments(ctx: RequestContext, key: string, number: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const page = await this.page(this.db, project, number);
    const { rows } = await this.db.query(
      `SELECT c.id, c.body, c.quote, c.actor, u.name AS author, c.author_id, c.resolved_at, c.resolved_by, c.created_at
       FROM doc_comments c LEFT JOIN users u ON u.id = c.author_id WHERE c.page_id = $1 ORDER BY c.created_at`,
      [page.id],
    );
    return rows;
  }

  async addComment(ctx: RequestContext, key: string, number: string, dto: { body: string; quote?: string }) {
    const body = dto.body.trim();
    if (!body) throw new BadRequestException('a comment needs some text');
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const page = await this.page(this.db, project, number);
    await this.db.query(
      'INSERT INTO doc_comments (page_id, author_id, actor, body, quote) VALUES ($1, $2, $3, $4, $5)',
      [page.id, ctx.userId, ctx.actor, body, (dto.quote ?? '').trim().slice(0, 1000)],
    );
    return this.comments(ctx, key, number);
  }

  async resolveComment(ctx: RequestContext, key: string, number: string, id: string, resolved: boolean) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const page = await this.page(this.db, project, number);
    const { rowCount } = await this.db.query(
      `UPDATE doc_comments SET resolved_at = CASE WHEN $3 THEN now() END, resolved_by = CASE WHEN $3 THEN $4 END
       WHERE id = $1 AND page_id = $2`,
      [/^[0-9a-f-]{36}$/i.test(id) ? id : null, page.id, resolved, ctx.actor],
    );
    if (!rowCount) throw new NotFoundException('comment not found');
    return this.comments(ctx, key, number);
  }

  // ---- search and backlinks ----

  /** Pages whose title or text match, across the spaces the caller can browse (or one space). */
  async search(ctx: RequestContext, q: string, key?: string) {
    const text = q.trim();
    if (!text) return [];
    const { rows } = await this.db.query(
      `WITH query AS (SELECT websearch_to_tsquery('english', $2) || websearch_to_tsquery('simple', $2) AS q)
       SELECT p.key || '-DOC-' || d.number AS ref, p.key AS project_key, d.number, d.title, d.emoji, d.status, d.updated_at, d.updated_by,
         ts_headline('english', d.body, query.q, 'MaxWords=24, MinWords=8, StartSel=«, StopSel=», MaxFragments=1') AS snippet
       FROM doc_pages d JOIN projects p ON p.id = d.project_id, query
       WHERE p.workspace_id = $1 AND ${browsable(ctx.userId)} AND ($3::text IS NULL OR p.key = upper($3))
         AND (d.search @@ query.q OR d.title ILIKE '%' || $2 || '%')
       ORDER BY (d.title ILIKE '%' || $2 || '%') DESC, ts_rank(d.search, query.q) DESC, d.updated_at DESC LIMIT 30`,
      [ctx.workspaceId, text.slice(0, 200), key ?? null],
    );
    return rows;
  }

  /** The pages that mention a work item, for its panel. */
  async forItem(ctx: RequestContext, ref: string) {
    const { key, number } = parseRef('item', ref);
    const { rows } = await this.db.query(
      `SELECT p.key || '-DOC-' || d.number AS ref, p.key AS project_key, d.number, d.title, d.emoji, d.status, d.updated_at, d.updated_by
       FROM work_items w JOIN projects ip ON ip.id = w.project_id
       JOIN doc_refs r ON r.work_item_id = w.id JOIN doc_pages d ON d.id = r.page_id JOIN projects p ON p.id = d.project_id
       WHERE ip.workspace_id = $1 AND ip.key = $2 AND w.number = $3 AND ${browsable(ctx.userId)}
       ORDER BY d.updated_at DESC`,
      [ctx.workspaceId, key, number],
    );
    return rows;
  }

  /** Pages changed most recently in a space, for its home. */
  async recent(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT ${NODE}, d.version, (d.status = 'verified' AND d.verified_until < current_date) AS expired
       FROM doc_pages d JOIN projects p ON p.id = d.project_id WHERE d.project_id = $1 ORDER BY d.updated_at DESC LIMIT 12`,
      [project.id],
    );
    return rows;
  }

  // ---- turning plans into work ----

  /**
   * Turns a page's unchecked checklist lines into work items, and writes each new ref into its
   * line, so the page and the board stay one plan. `lines` picks some; all open tasks otherwise.
   */
  async createItems(
    ctx: RequestContext, key: string, number: string,
    dto: { type?: 'story' | 'task' | 'bug'; lines?: number[]; parentRef?: string; baseVersion?: number },
  ) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const page = await this.page(this.db, project, number);
    if (dto.baseVersion !== undefined && dto.baseVersion !== page.version) {
      throw new ConflictException(`${page.updated_by} saved a newer version; reload the page first`);
    }
    const open = openTasks(page.body);
    const tasks = open.filter((t) => !dto.lines || dto.lines.includes(t.line));
    if (!tasks.length) throw new BadRequestException('the page has no unchecked tasks without a work item; write them as "- [ ] Do the thing"');
    if (tasks.length > MAX_TASKS) throw new BadRequestException(`turn at most ${MAX_TASKS} tasks into work items at once`);
    const made: { line: number; ref: string; title: string }[] = [];
    for (const t of tasks) {
      const item = await this.items.create(ctx, project.key, {
        type: dto.type ?? 'story', title: t.text.slice(0, 300), parentRef: dto.parentRef,
        description: `From [${page.title}](${project.key}-DOC-${page.number}).`,
      });
      made.push({ line: t.line, ref: item.ref, title: item.title });
    }
    // A structured page gets the refs too; if its tasks can't be matched up, the Markdown carries on alone.
    const content = isPageDoc(page.content)
      ? linkTasksInDoc(page.content, made.map((m) => ({ index: open.findIndex((t) => t.line === m.line), ref: m.ref })), open.length)
      : null;
    const saved = await this.update(ctx, project.key, number, {
      body: linkTasks(page.body, made), content, baseVersion: page.version, note: `Created ${made.map((m) => m.ref).join(', ')}`,
    });
    return { created: made, page: saved };
  }

  /** Brings a Confluence page (on the connected Jira site) into the space as Markdown. */
  async importConfluence(ctx: RequestContext, key: string, dto: { url: string; parent?: number | null }) {
    const page = await this.jira.confluenceMarkdown(ctx.workspaceId, dto.url);
    const note = `Imported from Confluence on ${new Date().toISOString().slice(0, 10)}.`;
    const doc = adfToDoc(page.doc);
    return this.create(ctx, key, {
      title: page.title, parent: dto.parent ?? null,
      body: `> [!INFO]\n> Imported from [Confluence](${dto.url}) on ${new Date().toISOString().slice(0, 10)}.\n\n${page.markdown}`,
      content: {
        ...doc,
        content: [
          { type: 'callout', attrs: { kind: 'info' }, content: [{ type: 'paragraph', content: [
            { type: 'text', text: 'Imported from ' },
            { type: 'text', text: 'Confluence', marks: [{ type: 'link', attrs: { href: dto.url } }] },
            { type: 'text', text: note.replace('Imported from Confluence', '') },
          ] }] },
          ...(doc.content ?? []),
        ],
      },
    });
  }
}

/** The content to store with a body: a well-formed document of sane size, or null for Markdown only. */
function pageContent(content: PmNode | null | undefined, _body: string): PmNode | null {
  if (!content) return null;
  if (!isPageDoc(content)) throw new BadRequestException('content must be an editor document: {"type": "doc", "content": [...]}');
  if (JSON.stringify(content).length > MAX_BODY * 8) throw new BadRequestException('the page is too long');
  return content;
}
