import { BadRequestException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { accessFor } from '../access/access.guard.js';
import { PERMISSION_INFO, updateNeeds } from '../access/permissions.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { DocsService } from '../docs/docs.service.js';
import { EventsService } from '../events/events.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { fieldsOf } from '../work-rules/work-rules.service.js';
import type { UpdateWorkItemDto } from '../work-items/work-items.dto.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import {
  cleanFileName, excerpt, formatDuration, idsIn, MAX_FILE_BYTES, MAX_FILES, mentionsIn, parseDuration, REACTIONS, readHistory, undoOf,
} from './activity.js';

/** Pinned until a person picks their own, as in the teams Trace grew up with. */
const DEFAULT_PINS = ['sprint', 'release'];
const MAX_HISTORY = 500;

/** Everything that happens on a ticket besides its fields: comments, files, work logged and who watches it. */
@Injectable()
export class ActivityService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
    private readonly items: WorkItemsService,
    private readonly docs: DocsService,
  ) {}

  /** Tells open pages to reload; people hear through the history row instead. */
  private changed(ctx: RequestContext, project: ProjectRow, item: any, what: string) {
    this.events.publish({
      type: 'work_item.activity', workspaceId: ctx.workspaceId, projectKey: project.key, ref: `${project.key}-${item.number}`,
      entityId: item.id, actor: ctx.actor, data: { title: item.title, what },
    });
  }

  private history(tx: Queryable, ctx: RequestContext, project: ProjectRow, item: any, action: string, changes: Record<string, unknown>) {
    return recordHistory(tx, { projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor, action, changes });
  }

  /** The author may change their own; someone who administers the project may remove anyone's. */
  private async assertOwn(ctx: RequestContext, project: ProjectRow, authorId: string | null, what: string) {
    if (authorId === ctx.userId) return;
    const access = await accessFor(this.db, ctx.workspaceId, ctx.userId, project.key);
    if (!access?.permissions.includes('administer')) throw new ForbiddenException(`only its author or a project admin can remove this ${what}`);
  }

  /** One read for the ticket page: comments, history, work log, files, watchers and more. */
  async get(ctx: RequestContext, ref: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const itemRef = `${project.key}-${item.number}`;
    const [comments, history, worklogs, files, watchers, pins, sprints, rules, fields] = await Promise.all([
      this.db.query(
        `SELECT c.id, c.parent_id, c.author_id, CASE WHEN c.actor LIKE 'agent:%' THEN c.actor ELSE COALESCE(NULLIF(u.name, ''), c.actor) END AS author,
                CASE WHEN c.deleted_at IS NULL THEN c.body ELSE '' END AS body, c.created_at, c.edited_at, c.deleted_at IS NOT NULL AS deleted,
                COALESCE((SELECT json_agg(json_build_object('emoji', r.emoji, 'people', r.people, 'mine', r.mine) ORDER BY r.first)
                  FROM (SELECT x.emoji, json_agg(COALESCE(NULLIF(ru.name, ''), ru.email) ORDER BY x.created_at) AS people,
                               bool_or(x.user_id = $2) AS mine, min(x.created_at) AS first
                        FROM item_comment_reactions x JOIN users ru ON ru.id = x.user_id WHERE x.comment_id = c.id GROUP BY x.emoji) r), '[]') AS reactions
         FROM item_comments c LEFT JOIN users u ON u.id = c.author_id
         WHERE c.work_item_id = $1 ORDER BY c.created_at, c.id`,
        [item.id, ctx.userId],
      ),
      this.db.query(
        `SELECT h.id::text, h.actor AS email, h.action, h.changes, h.at, COALESCE(NULLIF(u.name, ''), h.actor) AS actor
         FROM history h LEFT JOIN users u ON u.workspace_id = $2 AND lower(u.email) = lower(h.actor)
         WHERE h.entity_type = 'work_item' AND h.entity_id = $1 ORDER BY h.at DESC, h.id DESC LIMIT ${MAX_HISTORY}`,
        [item.id, ctx.workspaceId],
      ),
      this.db.query(
        `SELECT l.id, l.author_id, CASE WHEN l.actor LIKE 'agent:%' THEN l.actor ELSE COALESCE(NULLIF(u.name, ''), l.actor) END AS author, l.minutes, to_char(l.worked_on, 'YYYY-MM-DD') AS worked_on, l.note, l.created_at
         FROM item_worklogs l LEFT JOIN users u ON u.id = l.author_id WHERE l.work_item_id = $1 ORDER BY l.created_at DESC`,
        [item.id],
      ),
      this.fileRows(item.id),
      this.watcherRows(item.id),
      this.db.query('SELECT fields FROM pinned_fields WHERE user_id = $1 AND project_id = $2', [ctx.userId, project.id]),
      // Sprints that ended with this ticket unfinished, newest first: Jira's "Sprint 93 +2".
      this.db.query(
        `SELECT name FROM sprints WHERE project_id = $1 AND state = 'closed' AND id IS DISTINCT FROM $3
           AND report -> 'carried' @> jsonb_build_array(jsonb_build_object('ref', $2::text)) ORDER BY completed_at DESC NULLS LAST`,
        [project.id, itemRef, item.sprint_id],
      ),
      this.db.query(
        `SELECT x.id, r.name AS rule, x.status, x.error, x.at FROM automation_runs x JOIN automation_rules r ON r.id = x.rule_id
         WHERE r.workspace_id = $1 AND x.ref = $2 AND x.status <> 'no_match' ORDER BY x.at DESC LIMIT 5`,
        [ctx.workspaceId, itemRef],
      ),
      fieldsOf(this.db, project.id),
    ]);
    const ids = idsIn(history.rows);
    const { rows: named } = ids.length
      ? await this.db.query(
          `SELECT id::text, COALESCE(NULLIF(name, ''), email) AS name FROM users WHERE id = ANY($1::uuid[]) AND workspace_id = $2
           UNION ALL SELECT id::text, name FROM sprints WHERE id = ANY($1::uuid[]) AND project_id = $3
           UNION ALL SELECT id::text, name FROM releases WHERE id = ANY($1::uuid[]) AND project_id = $3
           UNION ALL SELECT id::text, $4 || '-' || number || ' ' || title FROM work_items WHERE id = ANY($1::uuid[]) AND project_id = $3`,
          [ids, ctx.workspaceId, project.id, project.key],
        )
      : { rows: [] };
    const spent = worklogs.rows.reduce((n, l) => n + l.minutes, 0);
    // The tickets, tests, pages and Atlassian links in its text, as they are now, for live chips.
    const text = [item.description, ...comments.rows.map((c) => c.body), ...worklogs.rows.map((l) => l.note)].filter(Boolean).join('\n\n');
    const [refs, links] = await Promise.all([
      this.docs.refsIn(ctx, project, text),
      this.docs.linkTargets(ctx, project, text, null).catch(() => ({})),
    ]);
    return {
      comments: comments.rows,
      history: readHistory(history.rows, new Map(named.map((n) => [n.id, n.name])), new Set(fields.filter((f) => f.kind === 'user').map((f) => f.name))),
      worklogs: worklogs.rows,
      attachments: files,
      watchers,
      watching: watchers.some((w) => w.id === ctx.userId),
      time: { estimate: item.estimate_minutes as number | null, spent, remaining: item.estimate_minutes ? Math.max(0, item.estimate_minutes - spent) : null },
      pinned: (pins.rows[0]?.fields as string[] | undefined) ?? DEFAULT_PINS,
      pastSprints: sprints.rows.map((s) => s.name as string),
      ruleRuns: rules.rows,
      refs,
      links,
    };
  }

  // ---- comments ----

  async addComment(ctx: RequestContext, ref: string, dto: { body: string; parentId?: string }) {
    const body = dto.body.trim();
    if (!body) throw new BadRequestException('a comment needs some text');
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const id = await this.db.tx(async (tx) => {
      let root: string | null = null;
      let replyTo: string | null = null;
      if (dto.parentId) {
        const { rows } = await tx.query(
          'SELECT id, parent_id, author_id FROM item_comments WHERE id = $1 AND work_item_id = $2 AND deleted_at IS NULL', [dto.parentId, item.id],
        );
        if (!rows[0]) throw new NotFoundException('the comment you are replying to is gone');
        root = rows[0].parent_id ?? rows[0].id;
        replyTo = rows[0].author_id;
      }
      const { rows } = await tx.query(
        'INSERT INTO item_comments (work_item_id, parent_id, author_id, actor, body) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [item.id, root, ctx.userId, ctx.actor, body],
      );
      // Whoever joins the talk follows it, as in Jira; an agent's words don't sign its owner up.
      if (!ctx.actor.startsWith('agent:')) await tx.query('INSERT INTO item_watchers (work_item_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [item.id, ctx.userId]);
      await tx.query('UPDATE work_items SET updated_at = now() WHERE id = $1', [item.id]);
      await this.history(tx, ctx, project, item, 'commented', {
        commentId: rows[0].id, excerpt: excerpt(body), mentions: mentionsIn(body), ...(replyTo ? { replyTo } : {}),
      });
      return rows[0].id as string;
    });
    this.changed(ctx, project, item, 'comment');
    return { id };
  }

  private async comment(db: Queryable, itemId: string, id: string) {
    const { rows } = await db.query('SELECT * FROM item_comments WHERE id = $1 AND work_item_id = $2 AND deleted_at IS NULL', [id, itemId]);
    if (!rows[0]) throw new NotFoundException('comment not found');
    return rows[0];
  }

  async editComment(ctx: RequestContext, ref: string, id: string, text: string) {
    const body = text.trim();
    if (!body) throw new BadRequestException('a comment needs some text');
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    await this.db.tx(async (tx) => {
      const c = await this.comment(tx, item.id, id);
      if (c.author_id !== ctx.userId) throw new ForbiddenException('only its author can edit a comment');
      if (c.body === body) return;
      await tx.query('UPDATE item_comments SET body = $2, edited_at = now() WHERE id = $1', [id, body]);
      // Someone mentioned only now hasn't heard yet; everyone else has.
      const before = new Set(mentionsIn(c.body));
      const mentions = mentionsIn(body).filter((m) => !before.has(m));
      if (mentions.length) await this.history(tx, ctx, project, item, 'comment_edited', { commentId: id, excerpt: excerpt(body), mentions });
    });
    this.changed(ctx, project, item, 'comment');
    return { id };
  }

  async removeComment(ctx: RequestContext, ref: string, id: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const c = await this.comment(this.db, item.id, id);
    await this.assertOwn(ctx, project, c.author_id, 'comment');
    await this.db.tx(async (tx) => {
      // Locked, so a reply being added at the same time isn't removed with it.
      await tx.query('SELECT 1 FROM item_comments WHERE id = $1 FOR UPDATE', [id]);
      const { rows } = await tx.query('SELECT 1 FROM item_comments WHERE parent_id = $1 LIMIT 1', [id]);
      if (rows[0]) {
        await tx.query(`UPDATE item_comments SET body = '', deleted_at = now() WHERE id = $1`, [id]);
        await tx.query('DELETE FROM item_comment_reactions WHERE comment_id = $1', [id]);
        return;
      }
      await tx.query('DELETE FROM item_comments WHERE id = $1', [id]);
      // The gap a removed comment left closes with its last reply.
      if (c.parent_id) {
        await tx.query(
          `DELETE FROM item_comments p WHERE p.id = $1 AND p.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM item_comments r WHERE r.parent_id = p.id)`,
          [c.parent_id],
        );
      }
    });
    this.changed(ctx, project, item, 'comment');
    return { id };
  }

  async react(ctx: RequestContext, ref: string, id: string, emoji: string, on: boolean) {
    if (!(REACTIONS as readonly string[]).includes(emoji)) throw new BadRequestException(`react with one of ${REACTIONS.join(' ')}`);
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    await this.comment(this.db, item.id, id);
    await this.db.query(
      on
        ? 'INSERT INTO item_comment_reactions (comment_id, user_id, emoji) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING'
        : 'DELETE FROM item_comment_reactions WHERE comment_id = $1 AND user_id = $2 AND emoji = $3',
      [id, ctx.userId, emoji],
    );
    this.changed(ctx, project, item, 'reaction');
    return { id, emoji, on };
  }

  // ---- files ----

  private async fileRows(itemId: string) {
    const { rows } = await this.db.query(
      `SELECT a.id, a.file_name, a.mime, a.size::float AS size, a.author_id, CASE WHEN a.actor LIKE 'agent:%' THEN a.actor ELSE COALESCE(NULLIF(u.name, ''), a.actor) END AS author, a.created_at
       FROM item_attachments a LEFT JOIN users u ON u.id = a.author_id WHERE a.work_item_id = $1 ORDER BY a.created_at DESC, a.id`,
      [itemId],
    );
    return rows;
  }

  async addFile(ctx: RequestContext, ref: string, name: string, type: string | undefined, data: unknown) {
    if (!Buffer.isBuffer(data) || !data.length) throw new BadRequestException('send the file as the body, with content-type application/octet-stream');
    if (data.length > MAX_FILE_BYTES) throw new PayloadTooLargeException('a file can be up to 25 MB');
    const mime = type && /^[\w.+-]{1,60}\/[\w.+-]{1,100}$/.test(type) ? type.toLowerCase() : 'application/octet-stream';
    const fileName = cleanFileName(name);
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const id = await this.db.tx(async (tx) => {
      const { rows: had } = await tx.query('SELECT count(*)::int AS n FROM item_attachments WHERE work_item_id = $1', [item.id]);
      if (had[0].n >= MAX_FILES) throw new BadRequestException(`a ticket holds up to ${MAX_FILES} files`);
      const { rows } = await tx.query(
        'INSERT INTO item_attachments (work_item_id, file_name, mime, size, data, author_id, actor) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
        [item.id, fileName, mime, data.length, data, ctx.userId, ctx.actor],
      );
      await tx.query('UPDATE work_items SET updated_at = now() WHERE id = $1', [item.id]);
      await this.history(tx, ctx, project, item, 'attachment_added', { file: fileName });
      return rows[0].id as string;
    });
    this.changed(ctx, project, item, 'attachment');
    return (await this.fileRows(item.id)).find((f) => f.id === id);
  }

  async file(ctx: RequestContext, ref: string, id: string) {
    const { item } = await this.items.resolve(this.db, ctx, ref);
    const { rows } = await this.db.query('SELECT file_name, mime, data FROM item_attachments WHERE id = $1 AND work_item_id = $2', [id, item.id]);
    if (!rows[0]) throw new NotFoundException('file not found');
    return rows[0] as { file_name: string; mime: string; data: Buffer };
  }

  async removeFile(ctx: RequestContext, ref: string, id: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const { rows } = await this.db.query('SELECT author_id, file_name FROM item_attachments WHERE id = $1 AND work_item_id = $2', [id, item.id]);
    if (!rows[0]) throw new NotFoundException('file not found');
    await this.assertOwn(ctx, project, rows[0].author_id, 'file');
    await this.db.tx(async (tx) => {
      await tx.query('DELETE FROM item_attachments WHERE id = $1', [id]);
      await this.history(tx, ctx, project, item, 'attachment_removed', { file: rows[0].file_name });
    });
    this.changed(ctx, project, item, 'attachment');
    return { id };
  }

  // ---- work log ----

  async logWork(ctx: RequestContext, ref: string, dto: { time: string; workedOn?: string; note?: string }) {
    const minutes = parseDuration(dto.time);
    if (!minutes || minutes > 100_000) throw new BadRequestException('give the time as 2h 30m, 1d or 45m (a day is 8 hours, a week 5 days)');
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const id = await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO item_worklogs (work_item_id, author_id, actor, minutes, worked_on, note)
         VALUES ($1, $2, $3, $4, COALESCE($5::date, current_date), $6) RETURNING id`,
        [item.id, ctx.userId, ctx.actor, minutes, dto.workedOn ?? null, dto.note?.trim() ?? ''],
      );
      await tx.query('UPDATE work_items SET updated_at = now() WHERE id = $1', [item.id]);
      await this.history(tx, ctx, project, item, 'work_logged', { minutes });
      return rows[0].id as string;
    });
    this.changed(ctx, project, item, 'worklog');
    return { id, minutes, time: formatDuration(minutes) };
  }

  async removeWork(ctx: RequestContext, ref: string, id: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const { rows } = await this.db.query('SELECT author_id, minutes FROM item_worklogs WHERE id = $1 AND work_item_id = $2', [id, item.id]);
    if (!rows[0]) throw new NotFoundException('that work log is not on this ticket');
    await this.assertOwn(ctx, project, rows[0].author_id, 'work log');
    await this.db.tx(async (tx) => {
      await tx.query('DELETE FROM item_worklogs WHERE id = $1', [id]);
      await this.history(tx, ctx, project, item, 'work_removed', { minutes: rows[0].minutes });
    });
    this.changed(ctx, project, item, 'worklog');
    return { id };
  }

  // ---- taking a change back ----

  /** Sets back what one change did, as a new edit with every rule an edit follows. */
  async undo(ctx: RequestContext, ref: string, historyId: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const [{ rows }, fields] = await Promise.all([
      this.db.query(`SELECT id::text, actor, action, changes, at FROM history WHERE id = $1 AND entity_type = 'work_item' AND entity_id = $2`, [historyId, item.id]),
      fieldsOf(this.db, project.id),
    ]);
    if (!rows[0]) throw new NotFoundException('that change is not on this ticket');
    const undo = undoOf(rows[0], new Set(fields.filter((f) => f.kind === 'user').map((f) => f.name)));
    if (!undo) throw new BadRequestException("this change can't be undone");
    const edit = undo.edit as UpdateWorkItemDto;
    if (undo.parentId !== undefined) {
      const { rows: parent } = undo.parentId
        ? await this.db.query('SELECT number FROM work_items WHERE id = $1 AND project_id = $2', [undo.parentId, project.id])
        : { rows: [] };
      if (undo.parentId && !parent[0]) throw new BadRequestException('what it was under is not in this project any more');
      edit.parentRef = parent[0] ? `${project.key}-${parent[0].number}` : null;
    }
    const access = await accessFor(this.db, ctx.workspaceId, ctx.userId, project.key);
    const missing = updateNeeds(edit as Record<string, unknown>).find((p) => !access?.permissions.includes(p));
    if (missing) throw new ForbiddenException(`you need the "${PERMISSION_INFO[missing].label}" permission in ${project.key} to undo this`);
    return this.items.update(ctx, ref, edit);
  }

  // ---- watchers and pinned fields ----

  private async watcherRows(itemId: string) {
    const { rows } = await this.db.query(
      `SELECT u.id, COALESCE(NULLIF(u.name, ''), u.email) AS name FROM item_watchers w JOIN users u ON u.id = w.user_id
       WHERE w.work_item_id = $1 ORDER BY w.created_at`,
      [itemId],
    );
    return rows as { id: string; name: string }[];
  }

  async watch(ctx: RequestContext, ref: string, on: boolean) {
    const { item } = await this.items.resolve(this.db, ctx, ref);
    await this.db.query(
      on
        ? 'INSERT INTO item_watchers (work_item_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING'
        : 'DELETE FROM item_watchers WHERE work_item_id = $1 AND user_id = $2',
      [item.id, ctx.userId],
    );
    return { watching: on, watchers: await this.watcherRows(item.id) };
  }

  async pin(ctx: RequestContext, key: string, fields: string[]) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const pinned = [...new Set(fields)];
    await this.db.query(
      `INSERT INTO pinned_fields (user_id, project_id, fields) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, project_id) DO UPDATE SET fields = EXCLUDED.fields`,
      [ctx.userId, project.id, pinned],
    );
    return { pinned };
  }
}
