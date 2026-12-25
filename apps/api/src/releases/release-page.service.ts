import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AiService } from '../ai/ai.service.js';
import { AssistSchema } from '../ai/assist.js';
import type { RequestContext } from '../common/context.js';
import { diff, recordHistory } from '../common/history.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { DocsService } from '../docs/docs.service.js';
import type { ProjectRow } from '../projects/projects.service.js';
import { CATEGORY, readEvent, rulesSummary, SUMMARY_SYSTEM, summaryPrompt, type SummaryInput } from './page.js';
import { ReleasesService } from './releases.controller.js';

/** More than any release holds; keeps one page from reading a whole project. */
const MAX_ITEMS = 3000;
const MAX_HISTORY = 200;
const MAX_LINKS = 100;

export interface LinkInput { title?: string; url?: string; category?: string; status?: string }

/** One release's own page: its details, approvers, related work, work items, history and summary. */
@Injectable()
export class ReleasePageService {
  constructor(
    private readonly db: DbService,
    private readonly releases: ReleasesService,
    private readonly ai: AiService,
    private readonly docs: DocsService,
  ) {}

  private async find(ctx: RequestContext, id: string) {
    const { rows } = await this.db.query(
      `SELECT r.*, p.key, p.name AS project_name FROM releases r JOIN projects p ON p.id = r.project_id WHERE r.id = $1 AND p.workspace_id = $2`,
      [id, ctx.workspaceId],
    );
    if (!rows[0]) throw new NotFoundException(`release ${id} not found`);
    return { release: rows[0], project: { id: rows[0].project_id, key: rows[0].key, name: rows[0].project_name } as ProjectRow };
  }

  private log(tx: Queryable, ctx: RequestContext, projectId: string, id: string, action: string, changes: Record<string, unknown> = {}) {
    return recordHistory(tx, { projectId, entityType: 'release', entityId: id, actor: ctx.actor, action, changes });
  }

  async get(ctx: RequestContext, id: string) {
    const { release, project } = await this.find(ctx, id);
    const [row, approvers, links, contributors, refs, targets] = await Promise.all([
      this.releases.one(project.id, id),
      this.approvers(id),
      this.links(id),
      this.db.query(
        `SELECT u.id, COALESCE(NULLIF(u.name, ''), u.email) AS name, count(*)::int AS items
         FROM work_items w JOIN users u ON u.id = w.assignee_id WHERE w.release_id = $1 GROUP BY u.id ORDER BY count(*) DESC, 2`,
        [id],
      ),
      this.docs.refsIn(ctx, project, release.section_body),
      this.docs.linkTargets(ctx, project, release.section_body, null).catch(() => ({})),
    ]);
    return {
      ...row, project: { key: project.key, name: project.name }, stage: release.stage,
      section: { title: release.section_title, body: release.section_body },
      approvers, links, contributors: contributors.rows, refs, targets,
    };
  }

  private async approvers(id: string) {
    const { rows } = await this.db.query(
      `SELECT u.id, COALESCE(NULLIF(u.name, ''), u.email) AS name, a.status, a.note, a.decided_at
       FROM release_approvers a JOIN users u ON u.id = a.user_id WHERE a.release_id = $1 ORDER BY a.created_at, 2`,
      [id],
    );
    return rows as { id: string; name: string; status: 'pending' | 'approved' | 'declined'; note: string; decided_at: string | null }[];
  }

  private async links(id: string) {
    const { rows } = await this.db.query('SELECT id, title, url, category, status FROM release_links WHERE release_id = $1 ORDER BY created_at, id', [id]);
    return rows;
  }

  /** Every work item in the release, small enough to send whole so the page filters at once. */
  async items(ctx: RequestContext, id: string) {
    const { project } = await this.find(ctx, id);
    const { rows } = await this.db.query(
      `SELECT $2 || '-' || w.number AS ref, w.title, w.type, COALESCE(it.name, initcap(w.type)) AS issue_type, COALESCE(it.subtask, false) AS subtask,
              w.priority, w.status, COALESCE(s.name, w.status) AS state, ${CATEGORY('w', 's')} AS category,
              w.assignee_id, COALESCE(NULLIF(u.name, ''), u.email) AS assignee, w.created_at, w.updated_at,
              e.epic, d.dev
       FROM work_items w
       LEFT JOIN item_types it ON it.id = w.item_type_id
       LEFT JOIN workflow_states s ON s.id = w.state_id
       LEFT JOIN users u ON u.id = w.assignee_id
       LEFT JOIN work_items parent ON parent.id = w.parent_id
       LEFT JOIN LATERAL (
         SELECT json_build_object('ref', $2 || '-' || x.number, 'title', x.title) AS epic FROM work_items x
         WHERE x.type = 'epic' AND x.id IN (w.parent_id, parent.parent_id) ORDER BY x.id = w.parent_id DESC LIMIT 1) e ON true
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('kind', k.kind, 'count', k.n, 'state', k.state) ORDER BY k.kind) AS dev FROM (
           SELECT l.kind, count(*)::int AS n, (array_agg(l.state ORDER BY l.updated_at DESC))[1] AS state
           FROM item_links l WHERE l.work_item_id = w.id GROUP BY l.kind) k) d ON true
       WHERE w.release_id = $1 ORDER BY w.created_at, w.number LIMIT ${MAX_ITEMS}`,
      [id, project.key],
    );
    return rows.map((r) => ({ ...r, dev: r.dev ?? [] }));
  }

  async history(ctx: RequestContext, id: string) {
    const { release, project } = await this.find(ctx, id);
    const { rows } = await this.db.query(
      `SELECT h.id::text, COALESCE(NULLIF(u.name, ''), h.actor) AS actor, h.at, h.action, h.changes, h.ref, h.title FROM (
         (SELECT id, actor, at, action, changes, NULL AS ref, NULL AS title FROM history
          WHERE entity_type = 'release' AND entity_id = $1 ORDER BY at DESC LIMIT ${MAX_HISTORY})
         UNION ALL
         (SELECT h.id, h.actor, h.at, h.action, h.changes, $5 || '-' || w.number, w.title FROM history h JOIN work_items w ON w.id = h.entity_id
          WHERE h.project_id = $2 AND h.entity_type = 'work_item' AND h.changes ?| ARRAY['release_id', 'release']
            AND ($1::text IN (h.changes -> 'release_id' ->> 'from', h.changes -> 'release_id' ->> 'to')
              OR $3 IN (h.changes -> 'release' ->> 'from', h.changes -> 'release' ->> 'to'))
          ORDER BY h.at DESC LIMIT ${MAX_HISTORY})
       ) h LEFT JOIN users u ON u.workspace_id = $4 AND lower(u.email) = lower(h.actor)
       ORDER BY h.at DESC, h.id DESC LIMIT ${MAX_HISTORY}`,
      [id, project.id, release.name, ctx.workspaceId, project.key],
    );
    const ids = [...new Set(rows.flatMap((r) => [r.changes?.userId, r.changes?.driver_id?.from, r.changes?.driver_id?.to]).filter(Boolean))];
    const { rows: people } = ids.length
      ? await this.db.query(`SELECT id::text, COALESCE(NULLIF(name, ''), email) AS name FROM users WHERE id::text = ANY($1) AND workspace_id = $2`, [ids, ctx.workspaceId])
      : { rows: [] };
    const names = new Map(people.map((p) => [p.id as string, p.name as string]));
    return rows.flatMap((r) => {
      const e = readEvent(r, release, names);
      return e ? [{ ...e, title: r.title as string | null }] : [];
    });
  }

  // ---- approvers ----

  async addApprover(ctx: RequestContext, id: string, userId: string) {
    const { project } = await this.find(ctx, id);
    const { rows } = await this.db.query(
      `SELECT 'browse' = ANY(project_permissions($3, id)) AS sees FROM users WHERE id = $1 AND workspace_id = $2`, [userId, ctx.workspaceId, project.id],
    );
    if (!rows[0]) throw new NotFoundException(`member ${userId} not found`);
    if (!rows[0].sees) throw new BadRequestException("that person can't see this project, so they can't approve its releases");
    await this.db.tx(async (tx) => {
      const { rowCount } = await tx.query(
        'INSERT INTO release_approvers (release_id, user_id, requested_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, userId, ctx.userId],
      );
      if (rowCount) await this.log(tx, ctx, project.id, id, 'approver_added', { userId });
    });
    return this.approvers(id);
  }

  async removeApprover(ctx: RequestContext, id: string, userId: string) {
    const { project } = await this.find(ctx, id);
    await this.db.tx(async (tx) => {
      const { rowCount } = await tx.query('DELETE FROM release_approvers WHERE release_id = $1 AND user_id = $2', [id, userId]);
      if (!rowCount) throw new NotFoundException('that person is not an approver of this release');
      await this.log(tx, ctx, project.id, id, 'approver_removed', { userId });
    });
    return this.approvers(id);
  }

  /** The caller's own answer. Only a person answers: an agent can't approve in its owner's name. */
  async decide(ctx: RequestContext, id: string, status: 'pending' | 'approved' | 'declined', note = '') {
    const { project } = await this.find(ctx, id);
    if (ctx.actor.startsWith('agent:')) throw new BadRequestException('an approver answers in person; an agent cannot approve a release');
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query('SELECT status, note FROM release_approvers WHERE release_id = $1 AND user_id = $2 FOR UPDATE', [id, ctx.userId]);
      if (!rows[0]) throw new BadRequestException('you are not an approver of this release');
      const text = status === 'pending' ? '' : note.trim();
      if (rows[0].status === status && rows[0].note === text) return;
      await tx.query(
        `UPDATE release_approvers SET status = $3, note = $4, decided_at = CASE WHEN $3 = 'pending' THEN NULL ELSE now() END
         WHERE release_id = $1 AND user_id = $2`,
        [id, ctx.userId, status, text],
      );
      await this.log(tx, ctx, project.id, id, status === 'pending' ? 'approval_reset' : status, text ? { note: text } : {});
    });
    return this.approvers(id);
  }

  // ---- related work ----

  /** A web address, so a link can't run script in the reader's page. */
  private address(url: string): string {
    const text = /^[a-z][a-z0-9+.-]*:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    try {
      const u = new URL(text);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    } catch {
      // Said below.
    }
    throw new BadRequestException('give a web address, such as https://example.com/design');
  }

  async addLink(ctx: RequestContext, id: string, dto: Required<Pick<LinkInput, 'url' | 'category'>> & LinkInput) {
    const { project } = await this.find(ctx, id);
    const url = this.address(dto.url);
    const title = dto.title?.trim() || new URL(url).hostname;
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query('SELECT count(*)::int AS n FROM release_links WHERE release_id = $1', [id]);
      if (rows[0].n >= MAX_LINKS) throw new BadRequestException(`a release holds up to ${MAX_LINKS} links`);
      await tx.query('INSERT INTO release_links (release_id, title, url, category, status, created_by) VALUES ($1, $2, $3, $4, $5, $6)', [
        id, title, url, dto.category, dto.status ?? 'todo', ctx.actor,
      ]);
      await this.log(tx, ctx, project.id, id, 'link_added', { title });
    });
    return this.links(id);
  }

  async updateLink(ctx: RequestContext, id: string, linkId: string, dto: LinkInput) {
    const { project } = await this.find(ctx, id);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query('SELECT title, url, category, status FROM release_links WHERE id = $1 AND release_id = $2 FOR UPDATE', [linkId, id]);
      if (!rows[0]) throw new NotFoundException('that related work is not on this release');
      const url = dto.url === undefined ? undefined : this.address(dto.url);
      const changes = diff(rows[0], { title: dto.title?.trim() || undefined, url, category: dto.category, status: dto.status });
      const keys = Object.keys(changes);
      if (!keys.length) return;
      await tx.query(`UPDATE release_links SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [linkId, ...keys.map((k) => changes[k].to)]);
      await this.log(tx, ctx, project.id, id, 'link_updated', { title: changes.title?.to ?? rows[0].title });
    });
    return this.links(id);
  }

  async removeLink(ctx: RequestContext, id: string, linkId: string) {
    const { project } = await this.find(ctx, id);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query('DELETE FROM release_links WHERE id = $1 AND release_id = $2 RETURNING title', [linkId, id]);
      if (!rows[0]) throw new NotFoundException('that related work is not on this release');
      await this.log(tx, ctx, project.id, id, 'link_removed', { title: rows[0].title });
    });
    return this.links(id);
  }

  // ---- summary ----

  /** Where the release stands in a few lines: by the workspace's model, or by rules without one. */
  async summary(ctx: RequestContext, id: string, useAi: boolean) {
    const { release, project } = await this.find(ctx, id);
    const [row, items, approvers, readiness, { rows: day }] = await Promise.all([
      this.releases.one(project.id, id), this.items(ctx, id), this.approvers(id), this.releases.readiness(ctx, id),
      this.db.query(`SELECT to_char(current_date, 'YYYY-MM-DD') AS today`),
    ]);
    const epics = new Map<string, { title: string; done: number; total: number }>();
    for (const i of items) {
      if (!i.epic) continue;
      const e = epics.get(i.epic.ref) ?? { title: i.epic.title, done: 0, total: 0 };
      e.total++;
      if (i.category === 'done') e.done++;
      epics.set(i.epic.ref, e);
    }
    const weight: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
    const input: SummaryInput = {
      name: row.name, status: row.status, stage: release.stage, releaseDate: row.release_date, today: day[0].today, progress: row.progress,
      readiness, approvers, epics: [...epics.values()],
      open: items.filter((i) => i.category !== 'done').sort((a, b) => weight[a.priority] - weight[b.priority]),
    };
    if (!useAi) return { text: rulesSummary(input), model: null };
    const { output, model } = await this.ai.ask(ctx, {
      feature: 'release_summary', projectId: project.id, markdown: true,
      schema: AssistSchema, system: SUMMARY_SYSTEM, task: 'summarise this release', prompt: summaryPrompt(input),
    });
    return { text: output.text.trim(), model };
  }
}
