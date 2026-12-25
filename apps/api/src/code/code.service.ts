import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { accessFor, browsable } from '../access/access.guard.js';
import { AiService } from '../ai/ai.service.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { PicksService } from '../picks/picks.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import {
  applyCodeReview,
  buildCodePrompt,
  buildMatchPrompt,
  cleanMatches,
  CODE_SYSTEM,
  CodeReviewSchema,
  CommitMatchSchema,
  MATCH_SYSTEM,
  rulesInsight,
  suggestItems,
  type CodeEvidence,
  type CodeInsight,
  type ItemCandidate,
} from './insight.js';

const MAX_AI_COMMITS = 20;

@Injectable()
export class CodeService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
    private readonly items: WorkItemsService,
    private readonly picks: PicksService,
    private readonly ai: AiService,
  ) {}

  // ---- code summary for one item ----

  private async evidence(ctx: RequestContext, ref: string): Promise<{ ev: CodeEvidence; itemId: string; projectId: string; linkCount: number }> {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const itemRef = formatRef('item', project.key, item.number);
    const [{ rows: links }, { rows: criteria }] = await Promise.all([
      this.db.query(
        `SELECT kind, external_id, url, title, state, author, repo FROM item_links
         WHERE work_item_id = $1 AND kind IN ('commit', 'pull_request') ORDER BY updated_at DESC`,
        [item.id],
      ),
      this.db.query(
        `SELECT c.text, coalesce(array_agg(p.key || '-TC-' || t.number) FILTER (WHERE t.id IS NOT NULL), '{}') AS tests
         FROM acceptance_criteria c
         LEFT JOIN criterion_coverage cc ON cc.criterion_id = c.id
         LEFT JOIN test_cases t ON t.id = cc.test_case_id
         LEFT JOIN projects p ON p.id = t.project_id
         WHERE c.work_item_id = $1 GROUP BY c.id ORDER BY c.position`,
        [item.id],
      ),
    ]);
    const commits = links.filter((l) => l.kind === 'commit');
    const { rows: files } = await this.db.query(
      `SELECT path, count(DISTINCT sha)::int AS commits FROM commit_files
       WHERE workspace_id = $1 AND sha = ANY($2) GROUP BY path ORDER BY commits DESC, path LIMIT 500`,
      [ctx.workspaceId, commits.map((c) => String(c.external_id).toLowerCase())],
    );
    const picked = files.length
      ? (await this.picks.pick(ctx, project.key, { files: files.map((f) => f.path), limit: 5 })).picks.filter((p) => p.score >= 25)
      : [];
    return {
      itemId: item.id,
      projectId: project.id,
      linkCount: links.length,
      ev: {
        item: { ref: itemRef, type: item.type, title: item.title, description: item.description ?? '', status: item.status },
        criteria: criteria.map((c) => ({ text: c.text, tests: c.tests })),
        commits: commits.map((c) => ({ sha: c.external_id, title: c.title, author: c.author, repo: c.repo, url: c.url })),
        pullRequests: links
          .filter((l) => l.kind === 'pull_request')
          .map((l) => ({ id: l.external_id, title: l.title, state: l.state, author: l.author, repo: l.repo, url: l.url })),
        files,
        picks: picked.map((p) => ({ ref: p.ref, title: p.title, reasons: p.reasons })),
      },
    };
  }

  /**
   * Summarises the code linked to an item: what changed, how risky it looks
   * and which tests to run. With `useAi`, the workspace's model writes the
   * summary, checks the acceptance criteria and suggests tests to add.
   */
  async summarize(ctx: RequestContext, ref: string, useAi: boolean) {
    const { ev, itemId, projectId, linkCount } = await this.evidence(ctx, ref);
    let insight = rulesInsight(ev);
    let model: string | null = null;
    if (useAi) {
      if (!linkCount) throw new BadRequestException(`nothing is linked to ${ev.item.ref} yet, so there is no code to summarise`);
      const answer = await this.ai.ask(ctx, {
        feature: 'code_summary',
        projectId,
        schema: CodeReviewSchema,
        system: CODE_SYSTEM,
        prompt: buildCodePrompt(ev),
        task: 'summarise the code linked to this item',
      });
      insight = applyCodeReview(insight, answer.output, ev.criteria.map((c) => c.text));
      model = answer.model;
    }
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO item_code_insights (work_item_id, report, model, created_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (work_item_id) DO UPDATE SET report = $2, model = $3, created_by = $4, created_at = now()`,
        [itemId, { ...insight, linkCount }, model, ctx.actor],
      );
      await recordHistory(tx, {
        projectId, entityType: 'work_item', entityId: itemId, actor: ctx.actor,
        action: 'code_summarized', changes: { level: insight.level, files: insight.counts.files, model },
      });
    });
    return this.latest(ctx, ref);
  }

  /** The latest code summary, and whether code was linked since it was written. */
  async latest(ctx: RequestContext, ref: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const [{ rows }, { rows: count }] = await Promise.all([
      this.db.query('SELECT report, model, created_by, created_at FROM item_code_insights WHERE work_item_id = $1', [item.id]),
      this.db.query("SELECT count(*)::int AS n FROM item_links WHERE work_item_id = $1 AND kind IN ('commit', 'pull_request')", [item.id]),
    ]);
    if (!rows[0]) throw new NotFoundException(`${formatRef('item', project.key, item.number)} has no code summary yet`);
    const { linkCount, ...report } = rows[0].report as CodeInsight & { linkCount: number };
    return {
      ...report,
      model: rows[0].model,
      writtenBy: rows[0].created_by,
      writtenAt: rows[0].created_at,
      outdated: count[0].n !== linkCount,
    };
  }

  // ---- commits that name no item ----

  /** The project's open items, with the files and authors of their linked commits. */
  private async candidates(ctx: RequestContext, projectId: string, key: string): Promise<ItemCandidate[]> {
    const { rows } = await this.db.query(
      `SELECT w.number, w.title, coalesce(w.description, '') AS description, w.status,
         coalesce(array_agg(DISTINCT f.path) FILTER (WHERE f.path IS NOT NULL), '{}') AS files,
         coalesce(array_agg(DISTINCT l.author) FILTER (WHERE l.author IS NOT NULL), '{}') AS authors
       FROM work_items w
       LEFT JOIN item_links l ON l.work_item_id = w.id AND l.kind = 'commit'
       LEFT JOIN commit_files f ON f.workspace_id = $2 AND f.sha = lower(l.external_id)
       WHERE w.project_id = $1 AND (w.status <> 'done' OR w.updated_at > now() - interval '30 days')
       GROUP BY w.id ORDER BY w.number DESC LIMIT 400`,
      [projectId, ctx.workspaceId],
    );
    return rows.map((r) => ({
      ref: formatRef('item', key, r.number),
      title: r.title,
      description: r.description,
      status: r.status,
      files: new Set<string>(r.files),
      authors: new Set<string>(r.authors),
    }));
  }

  /**
   * SQL for the commits (alias `c`) a member may see: those from a repository that one of their projects
   * is connected to, or already has code from. Others can be a private project's, so only workspace owners see them.
   */
  private visibleCommits(ctx: RequestContext) {
    return `(EXISTS (SELECT 1 FROM users a WHERE a.id = '${ctx.userId}'::uuid AND a.role = 'owner')
      OR EXISTS (SELECT 1 FROM projects p WHERE p.workspace_id = c.workspace_id AND ${browsable(ctx.userId)} AND (
        EXISTS (SELECT 1 FROM project_repositories r WHERE r.project_id = p.id
                  AND lower(r.repo) IN (lower(c.repo), lower(split_part(c.repo, '/', 1))))
        OR EXISTS (SELECT 1 FROM item_links l JOIN work_items w ON w.id = l.work_item_id
                    WHERE w.project_id = p.id AND l.kind IN ('commit', 'pull_request') AND lower(l.repo) = lower(c.repo)))))`;
  }

  /**
   * Commits pushed to GitHub that name no item, newest first, each with the
   * project's items it most likely belongs to and the model's pick, if asked.
   */
  async unlinked(ctx: RequestContext, key: string, includeResolved = false) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [{ rows }, items] = await Promise.all([
      this.db.query(
        `SELECT id, sha, repo, branch, url, message, author, files, pushed_at, ai_suggestion, resolution, linked_ref, resolved_by, resolved_at
         FROM unlinked_commits c WHERE workspace_id = $1 ${includeResolved ? '' : 'AND resolution IS NULL'} AND ${this.visibleCommits(ctx)}
         ORDER BY pushed_at DESC, sha LIMIT 100`,
        [ctx.workspaceId],
      ),
      this.candidates(ctx, project.id, project.key),
    ]);
    const titles = new Map(items.map((i) => [i.ref, i.title]));
    const commits = rows.map((r) => {
      const ai = r.ai_suggestion && r.ai_suggestion.project === project.key ? r.ai_suggestion : null;
      return {
        id: r.id,
        sha: r.sha,
        repo: r.repo,
        branch: r.branch,
        url: r.url,
        message: r.message,
        author: r.author,
        files: r.files,
        pushedAt: r.pushed_at,
        resolution: r.resolution,
        linkedRef: r.linked_ref,
        resolvedBy: r.resolved_by,
        resolvedAt: r.resolved_at,
        suggestions: suggestItems({ id: r.id, sha: r.sha, message: r.message, branch: r.branch, author: r.author, files: r.files }, items),
        ai: ai ? { ...ai, title: ai.ref ? (titles.get(ai.ref) ?? null) : null } : null,
      };
    });
    return { project: project.key, commits };
  }

  /**
   * Commits that name no item but most likely belong to this one, for its Development panel:
   * the model picked it, or it is among the top suggestions with at least medium confidence.
   */
  async suggestedFor(ctx: RequestContext, ref: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const itemRef = formatRef('item', project.key, item.number);
    const { commits } = await this.unlinked(ctx, project.key);
    const out = [];
    for (const c of commits) {
      const rank = c.suggestions.findIndex((s) => s.ref === itemRef);
      const rule = rank >= 0 && rank < 3 && c.suggestions[rank].confidence !== 'low' ? c.suggestions[rank] : null;
      const byAi = c.ai?.ref === itemRef ? c.ai : null;
      if (!rule && !byAi) continue;
      out.push({
        id: c.id, sha: c.sha, repo: c.repo, branch: c.branch, url: c.url, message: c.message, author: c.author, pushedAt: c.pushedAt,
        confidence: byAi?.confidence ?? rule!.confidence,
        reasons: byAi ? [byAi.reason] : rule!.reasons,
        via: byAi ? ('ai' as const) : ('rules' as const),
        // Another item fits better by the rules: say so, so nobody links it here by mistake.
        betterFit: rank > 0 && !byAi ? c.suggestions[0].ref : null,
      });
    }
    return { ref: itemRef, commits: out.slice(0, 20) };
  }

  /** Asks the workspace's model which item each open commit belongs to. Nothing is linked until a person says so. */
  async suggestWithAi(ctx: RequestContext, key: string, ids?: string[]) {
    const { commits } = await this.unlinked(ctx, key);
    const chosen = commits.filter((c) => !ids?.length || ids.includes(c.id)).slice(0, MAX_AI_COMMITS);
    if (!chosen.length) throw new BadRequestException('no unlinked commits to match');
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const items = await this.candidates(ctx, project.id, project.key);
    // The model sees every rule candidate plus the most recent open items.
    const shown = new Map<string, { ref: string; title: string; status: string }>();
    for (const c of chosen) for (const s of c.suggestions) shown.set(s.ref, { ref: s.ref, title: s.title, status: items.find((i) => i.ref === s.ref)?.status ?? '' });
    for (const i of items.filter((i) => i.status !== 'done')) {
      if (shown.size >= 80) break;
      shown.set(i.ref, { ref: i.ref, title: i.title, status: i.status });
    }
    const answer = await this.ai.ask(ctx, {
      feature: 'commit_match',
      projectId: project.id,
      schema: CommitMatchSchema,
      system: MATCH_SYSTEM,
      prompt: buildMatchPrompt(
        chosen.map((c) => ({ id: c.id, sha: c.sha, message: c.message, branch: c.branch, author: c.author, files: c.files, candidates: c.suggestions })),
        [...shown.values()],
      ),
      task: 'match these commits to work items',
    });
    const picks = cleanMatches(answer.output, new Set(chosen.map((c) => c.id)), new Set(items.map((i) => i.ref)));
    for (const [id, pick] of picks) {
      await this.db.query('UPDATE unlinked_commits SET ai_suggestion = $2 WHERE id = $1 AND workspace_id = $3', [
        id, { ...pick, project: project.key, model: answer.model, at: new Date().toISOString() }, ctx.workspaceId,
      ]);
    }
    return { ...(await this.unlinked(ctx, key)), model: answer.model, matched: [...picks.values()].filter((p) => p.ref).length };
  }

  /** Linking a commit writes to an item, so the caller must be able to edit that project's items. */
  private async canEdit(ctx: RequestContext, key: string) {
    const access = await accessFor(this.db, ctx.workspaceId, ctx.userId, key);
    if (!access?.permissions.includes('browse')) throw new NotFoundException(`project ${key} not found`);
    if (!access.permissions.includes('edit_items')) throw new ForbiddenException(`you need the "Edit work items" permission in ${key}`);
  }

  private async openCommit(ctx: RequestContext, id: string) {
    const { rows } = await this.db.query(`SELECT c.* FROM unlinked_commits c WHERE c.id = $1 AND c.workspace_id = $2 AND ${this.visibleCommits(ctx)}`, [
      id, ctx.workspaceId,
    ]);
    if (!rows[0]) throw new NotFoundException('commit not found');
    if (rows[0].resolution) {
      throw new ConflictException(
        rows[0].resolution === 'linked' ? `already linked to ${rows[0].linked_ref} by ${rows[0].resolved_by}` : `ignored by ${rows[0].resolved_by}`,
      );
    }
    return rows[0];
  }

  /** A person links a commit to an item. It then shows on the item like any GitHub link. */
  async link(ctx: RequestContext, id: string, ref: string, via?: 'ai' | 'rules') {
    const commit = await this.openCommit(ctx, id);
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    await this.canEdit(ctx, project.key);
    const itemRef = formatRef('item', project.key, item.number);
    const title = commit.message.split('\n')[0].slice(0, 300);
    await this.db.tx(async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE unlinked_commits SET resolution = 'linked', linked_ref = $3, resolved_by = $4, resolved_at = now()
         WHERE id = $1 AND workspace_id = $2 AND resolution IS NULL`,
        [id, ctx.workspaceId, itemRef, ctx.actor],
      );
      if (!rowCount) throw new ConflictException('someone else just handled this commit');
      await tx.query(
        `INSERT INTO item_links (work_item_id, kind, external_id, url, title, state, author, repo)
         VALUES ($1, 'commit', $2, $3, $4, 'pushed', $5, $6) ON CONFLICT (work_item_id, kind, external_id) DO NOTHING`,
        [item.id, commit.sha, commit.url, title, commit.author, commit.repo],
      );
      await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor,
        action: 'commit_linked', changes: { url: commit.url, title, state: 'pushed', by: 'hand', suggestedBy: via ?? null },
      });
    });
    this.events.publish({
      type: 'work_item.linked', workspaceId: ctx.workspaceId, projectKey: project.key, ref: itemRef, entityId: item.id,
      actor: ctx.actor, data: { kind: 'commit', url: commit.url, state: 'pushed' },
    });
    return { commit: commit.sha, linkedTo: itemRef };
  }

  /** Sets a commit aside: a chore, a merge or work outside Trace. */
  async ignore(ctx: RequestContext, id: string) {
    const commit = await this.openCommit(ctx, id);
    await this.db.query(
      `UPDATE unlinked_commits SET resolution = 'ignored', resolved_by = $3, resolved_at = now()
       WHERE id = $1 AND workspace_id = $2 AND resolution IS NULL`,
      [id, ctx.workspaceId, ctx.actor],
    );
    return { commit: commit.sha, ignored: true };
  }
}
