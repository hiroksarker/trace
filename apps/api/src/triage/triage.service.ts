import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AiService } from '../ai/ai.service.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import {
  applyReview,
  buildTriagePrompt,
  groupFailures,
  TRIAGE_SYSTEM,
  TriageReviewSchema,
  type FailedResult,
  type TriageGroup,
} from './classify.js';
import type { FileGroupDto } from './triage.dto.js';

interface Report {
  run: string;
  failed: number;
  summary: string | null;
  groups: TriageGroup[];
}

@Injectable()
export class TriageService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
    private readonly items: WorkItemsService,
    private readonly ai: AiService,
  ) {}

  private async resolveRun(db: Queryable, ctx: RequestContext, ref: string) {
    const { key, number } = parseRef('run', ref);
    const project = await projectByKey(db, ctx.workspaceId, key);
    const { rows } = await db.query('SELECT * FROM test_runs WHERE project_id = $1 AND number = $2', [project.id, number]);
    if (!rows[0]) throw new NotFoundException(`${ref} not found`);
    return { project, run: rows[0], runRef: formatRef('run', project.key, rows[0].number) };
  }

  /** Runs in a project, newest first, with result counts. */
  async listRuns(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT tr.number, tr.name, tr.source, tr.commit_sha, tr.created_at,
         count(r.id) FILTER (WHERE r.status = 'passed')::int AS passed,
         count(r.id) FILTER (WHERE r.status = 'failed')::int AS failed,
         count(r.id) FILTER (WHERE r.status IN ('blocked', 'skipped'))::int AS other,
         count(r.id) FILTER (WHERE r.status = 'untested')::int AS untested,
         (t.run_id IS NOT NULL) AS triaged
       FROM test_runs tr
       LEFT JOIN test_results r ON r.run_id = tr.id
       LEFT JOIN run_triage t ON t.run_id = tr.id
       WHERE tr.project_id = $1
       GROUP BY tr.id, t.run_id ORDER BY tr.created_at DESC, tr.number DESC LIMIT 100`,
      [project.id],
    );
    return rows.map(({ number, ...r }) => ({ ref: formatRef('run', project.key, number), ...r }));
  }

  private async failures(projectKey: string, run: { id: string; created_at: Date }): Promise<FailedResult[]> {
    const { rows: failed } = await this.db.query(
      `SELECT r.id, r.test_case_id, r.message, t.number, t.title,
         (SELECT w.number FROM criterion_coverage cc
            JOIN acceptance_criteria c ON c.id = cc.criterion_id
            JOIN work_items w ON w.id = c.work_item_id
          WHERE cc.test_case_id = t.id ORDER BY w.number LIMIT 1) AS story_number
       FROM test_results r JOIN test_cases t ON t.id = r.test_case_id
       WHERE r.run_id = $1 AND r.status = 'failed' ORDER BY t.number`,
      [run.id],
    );
    if (!failed.length) return [];
    // The last 10 decided results of each case from runs before this one.
    const { rows: past } = await this.db.query(
      `SELECT test_case_id, status FROM (
         SELECT r.test_case_id, r.status,
           row_number() OVER (PARTITION BY r.test_case_id ORDER BY tr.created_at DESC, tr.number DESC) AS n
         FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
         WHERE r.test_case_id = ANY($1) AND r.run_id <> $2 AND tr.created_at <= $3
           AND r.status IN ('passed', 'failed')
       ) x WHERE n <= 10 ORDER BY test_case_id, n`,
      [failed.map((f) => f.test_case_id), run.id, run.created_at],
    );
    const history = new Map<string, ('passed' | 'failed')[]>();
    for (const p of past) history.set(p.test_case_id, [...(history.get(p.test_case_id) ?? []), p.status]);
    return failed.map((f) => ({
      resultId: f.id,
      caseRef: formatRef('case', projectKey, f.number),
      title: f.title,
      message: f.message,
      storyRef: f.story_number ? formatRef('item', projectKey, f.story_number) : null,
      history: history.get(f.test_case_id) ?? [],
    }));
  }

  /**
   * Groups the run's failures by likely cause. With `useAi`, the workspace's
   * model reviews the groups and rewrites the drafts; rules alone need no key.
   */
  async triage(ctx: RequestContext, runRef: string, useAi: boolean) {
    const { project, run, runRef: ref } = await this.resolveRun(this.db, ctx, runRef);
    const failed = await this.failures(project.key, run);
    let groups = groupFailures(ref, failed);
    let summary: string | null = null;
    let model: string | null = null;

    if (useAi && groups.length) {
      const answer = await this.ai.ask(ctx, {
        feature: 'triage',
        projectId: project.id,
        schema: TriageReviewSchema,
        system: TRIAGE_SYSTEM,
        prompt: buildTriagePrompt(ref, run.name, groups),
        task: 'triage this run',
      });
      groups = applyReview(groups, answer.output);
      summary = answer.output.summary.trim().slice(0, 2000) || null;
      model = answer.model;
    }

    // Keep what was already filed when triaging again, matched by signature.
    const previous = await this.load(run.id);
    for (const g of groups) {
      const filed = previous?.report.groups.find((p) => p.signature === g.signature && p.filedRef && p.filedRef !== 'filing');
      if (filed) g.filedRef = filed.filedRef;
    }

    const report: Report = { run: ref, failed: failed.length, summary, groups };
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO run_triage (run_id, report, model, created_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (run_id) DO UPDATE SET report = $2, model = $3, created_by = $4, created_at = now()`,
        [run.id, report, model, ctx.actor],
      );
      await recordHistory(tx, {
        projectId: project.id, entityType: 'test_run', entityId: run.id, actor: ctx.actor,
        action: 'triaged', changes: { groups: groups.length, failed: failed.length, model },
      });
    });
    this.events.publish({
      type: 'test_run.triaged', workspaceId: ctx.workspaceId, projectKey: project.key, ref, entityId: run.id,
      actor: ctx.actor, data: { groups: groups.length },
    });
    return this.get(ctx, ref);
  }

  private async load(
    runId: string,
  ): Promise<{ report: Report; model: string | null; created_by: string; created_at: Date } | null> {
    const { rows } = await this.db.query('SELECT report, model, created_by, created_at FROM run_triage WHERE run_id = $1', [
      runId,
    ]);
    return rows[0] ?? null;
  }

  async get(ctx: RequestContext, runRef: string) {
    const { run } = await this.resolveRun(this.db, ctx, runRef);
    const row = await this.load(run.id);
    if (!row) throw new NotFoundException(`${runRef.toUpperCase()} has not been triaged yet`);
    return { ...row.report, model: row.model, triagedBy: row.created_by, triagedAt: row.created_at };
  }

  /**
   * Files one group's draft: a bug for a product bug, a task for anything
   * else. Linked to the story the first failed case covers and the run's release.
   */
  async fileGroup(ctx: RequestContext, runRef: string, groupId: number, dto: FileGroupDto) {
    const { project, run, runRef: ref } = await this.resolveRun(this.db, ctx, runRef);
    const row = await this.load(run.id);
    if (!row) throw new NotFoundException(`${ref} has not been triaged yet`);
    const index = row.report.groups.findIndex((g) => g.id === groupId);
    if (index < 0) throw new NotFoundException(`group ${groupId} not found in ${ref}`);

    // Reserve the group so two people cannot file it twice.
    const { rowCount } = await this.db.query(
      `UPDATE run_triage SET report = jsonb_set(report, ARRAY['groups', $2::text, 'filedRef'], '"filing"')
       WHERE run_id = $1 AND report->'groups'->$2::int->>'filedRef' IS NULL`,
      [run.id, String(index)],
    );
    if (!rowCount) {
      throw new ConflictException(`group ${groupId} was already filed as ${row.report.groups[index].filedRef}`);
    }

    const group = row.report.groups[index];
    const isBug = group.cause === 'product_bug';
    const setFiled = (value: string | null) =>
      this.db.query(
        `UPDATE run_triage SET report = jsonb_set(report, ARRAY['groups', $2::text, 'filedRef'], $3::jsonb)
         WHERE run_id = $1`,
        [run.id, String(index), JSON.stringify(value)],
      );
    try {
      const item = await this.items.create(ctx, project.key, {
        type: isBug ? 'bug' : 'task',
        title: dto.title ?? group.draft.title,
        description: group.draft.description,
        severity: isBug ? (dto.severity ?? group.draft.severity) : undefined,
        status: 'todo',
        // A bug sits under the story it was found in; a test or environment task is linked to it instead.
        parentRef: isBug ? (group.results.find((r) => r.storyRef)?.storyRef ?? undefined) : undefined,
        releaseId: run.release_id ?? undefined,
      });
      const story = group.results.find((r) => r.storyRef)?.storyRef;
      if (!isBug && story) await this.items.addLink(ctx, item.ref, 'relates to', story);
      if (isBug) {
        await this.db.query('UPDATE work_items SET found_in_result_id = $1 WHERE id = $2', [
          group.results[0].resultId, item.id,
        ]);
      }
      await setFiled(item.ref);
      return { group: groupId, filed: item };
    } catch (err) {
      await setFiled(null);
      throw err;
    }
  }
}
