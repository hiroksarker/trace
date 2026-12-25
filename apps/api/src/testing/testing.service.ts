import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService, type Queryable } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { projectByKey } from '../projects/projects.service.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import type {
  BulkCasesDto, BulkResultDto, CaseRefsDto, CreatePlanDto, RerunDto, ResultStatusDto, UpdatePlanDto, UpdateResultStatusDto, UpdateRunDto,
  AssignDto, CreateCharterDto, CreateRunDto, CreateTestCaseDto, FileDefectDto, RecordResultDto, RowResultDto, SavePlanDto, SharedStepsDto, UpdateCharterDto, UpdateTestCaseDto,
} from './testing.dto.js';
import { cleanFeature, featureTree, inFeature } from './features.js';
import {
  CONTENT_FIELDS, parseEstimate, reviewReadiness, rulesOf, writingProblems, type CaseDraft, type CaseRules, type CaseStatus,
} from './authoring.js';

const STATUS_NAMES: Record<CaseStatus, string> = { draft: 'a draft', review: 'in review', approved: 'approved', deprecated: 'deprecated' };

async function caseRules(db: Queryable, projectId: string): Promise<CaseRules> {
  const { rows } = await db.query('SELECT case_rules FROM projects WHERE id = $1', [projectId]);
  return rulesOf(rows[0]?.case_rules);
}

function estimateOf(text: string | undefined): number | null {
  if (text === undefined || !text.trim()) return null;
  const minutes = parseEstimate(text);
  if (minutes === null || minutes < 1) throw new BadRequestException(`"${text}" is not an estimate; use minutes, such as 30m or 1h 15m`);
  return minutes;
}
import { memberOf, milestones, overview, reports, runList, todo } from './manage.js';
import {
  activity, addResultStatus, addTests, bulkCases, caseHistory, caseResults, casesCsv, closePlan, comparison, deleteCase, distribution,
  getPlan, insertPlan, listPlans, removeTests, rerunCases, resolvePlan, resolveRun, resultStatuses, runCsv, undeleteCase,
  updatePlan, updateResultStatus, updateRun,
} from './parity.js';
import { addRows, casesUsing, dataOf, deleteShared, listShared, recordRow, resultRows, saveShared, setRows, withShared } from './repeat.js';
import { caseReview, charters, createCharter, plan, savePlan, signOff, updateCharter, withdrawSignOff } from './practice.js';

const presentCase = (key: string, row: any) => {
  const { number, project_id, ...rest } = row;
  return { ref: formatRef('case', key, number), ...rest };
};

@Injectable()
export class TestingService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
    private readonly items: WorkItemsService,
  ) {}

  // ---- test cases ----

  async createCase(ctx: RequestContext, key: string, dto: CreateTestCaseDto) {
    return this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const rules = await caseRules(tx, project.id);
      const steps = await withShared(tx, project.id, dto.steps ?? []);
      const draft: CaseDraft = {
        title: dto.title, template: dto.template ?? 'steps', steps,
        steps_text: dto.stepsText ?? '', expected_text: dto.expectedText ?? '',
      };
      const problems = writingProblems(draft, rules);
      if (problems.length) throw new BadRequestException(`This test case can't be saved yet: ${problems.join('; ')}.`);
      const estimate = estimateOf(dto.estimate);
      const { rows: counter } = await tx.query(
        'UPDATE projects SET next_case_number = next_case_number + 1 WHERE id = $1 RETURNING next_case_number - 1 AS n',
        [project.id],
      );
      try {
        const { rows } = await tx.query(
          `INSERT INTO test_cases (project_id, number, title, preconditions, steps, automation_key, tags, feature,
             template, case_type, priority, estimate_minutes, objective, steps_text, expected_text, status, created_by, data_table)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING *`,
          [
            project.id, counter[0].n, dto.title, dto.preconditions ?? '',
            JSON.stringify(steps), dto.automationKey ?? null, dto.tags ?? [], cleanFeature(dto.feature),
            draft.template, dto.type ?? (dto.automationKey ? 'automated' : 'functional'), dto.priority ?? 'medium', estimate,
            dto.objective ?? '', draft.steps_text, draft.expected_text, rules.requireReview ? 'draft' : 'approved', ctx.actor,
            dataOf(dto.dataTable),
          ],
        );
        for (const ref of dto.itemRefs ?? []) await this.mapTo(tx, ctx, project, rows[0].id, ref);
        await recordHistory(tx, {
          projectId: project.id, entityType: 'test_case', entityId: rows[0].id, actor: ctx.actor,
          action: 'created', changes: { title: dto.title },
        });
        return presentCase(project.key, rows[0]);
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          throw new ConflictException(`automation key "${dto.automationKey}" is already used`);
        }
        throw err;
      }
    });
  }

  async listCases(ctx: RequestContext, key: string, feature?: string, deleted = false) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT t.*, coalesce(array_agg(p.key || '-' || w.number ORDER BY w.number) FILTER (WHERE w.id IS NOT NULL), '{}') AS items
       FROM test_cases t
       LEFT JOIN case_items ci ON ci.test_case_id = t.id
       LEFT JOIN work_items w ON w.id = ci.work_item_id
       LEFT JOIN projects p ON p.id = w.project_id
       WHERE t.project_id = $1 AND (t.deleted_at IS NOT NULL) = $2 GROUP BY t.id ORDER BY t.feature, t.number`,
      [project.id, deleted],
    );
    return rows
      .filter((r) => feature === undefined || (feature === '' ? !r.feature : inFeature(r.feature, feature)))
      .map((r) => presentCase(project.key, r));
  }

  /** The project's feature folders as a tree, with case counts. */
  async features(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      'SELECT feature, count(*)::int AS cases FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL GROUP BY feature',
      [project.id],
    );
    return featureTree(rows);
  }

  async updateCase(ctx: RequestContext, ref: string, dto: UpdateTestCaseDto) {
    return this.db.tx(async (tx) => {
      const { project, testCase } = await this.resolveCase(tx, ctx, ref);
      const rules = await caseRules(tx, project.id);
      const steps = dto.steps && (await withShared(tx, project.id, dto.steps));
      const draft: CaseDraft = {
        title: dto.title ?? testCase.title, template: dto.template ?? testCase.template, steps: steps ?? testCase.steps,
        steps_text: dto.stepsText ?? testCase.steps_text, expected_text: dto.expectedText ?? testCase.expected_text,
      };
      const problems = writingProblems(draft, rules);
      if (problems.length) throw new BadRequestException(`This test case can't be saved yet: ${problems.join('; ')}.`);
      const changes: Record<string, unknown> = {};
      const set = (col: string, value: unknown, shown: unknown = value) => {
        changes[col] = shown;
        return [col, value] as const;
      };
      const cols = [
        dto.title !== undefined && set('title', dto.title),
        dto.preconditions !== undefined && set('preconditions', dto.preconditions),
        steps !== undefined && set('steps', JSON.stringify(steps), steps.length),
        dto.dataTable !== undefined && set('data_table', dataOf(dto.dataTable), dto.dataTable?.rows.length ?? 0),
        dto.feature !== undefined && set('feature', cleanFeature(dto.feature)),
        dto.tags !== undefined && set('tags', dto.tags),
        dto.template !== undefined && set('template', dto.template),
        dto.type !== undefined && set('case_type', dto.type),
        dto.priority !== undefined && set('priority', dto.priority),
        dto.estimate !== undefined && set('estimate_minutes', estimateOf(dto.estimate)),
        dto.objective !== undefined && set('objective', dto.objective),
        dto.stepsText !== undefined && set('steps_text', dto.stepsText),
        dto.expectedText !== undefined && set('expected_text', dto.expectedText),
      ].filter(Boolean) as (readonly [string, unknown])[];
      if (!cols.length) return this.getCase(ctx, ref);
      // Under review, a case that says something new needs approving again, as in Zephyr.
      const rewritten = cols.some(([c]) => (CONTENT_FIELDS as readonly string[]).includes(c));
      if (rules.requireReview && rewritten && (testCase.status === 'approved' || testCase.status === 'review')) {
        cols.push(set('status', 'draft'), ['reviewed_by', null], ['reviewed_at', null]);
      }
      await tx.query(
        `UPDATE test_cases SET ${cols.map(([c], i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
        [testCase.id, ...cols.map(([, v]) => v)],
      );
      await recordHistory(tx, {
        projectId: project.id, entityType: 'test_case', entityId: testCase.id, actor: ctx.actor, action: 'updated', changes,
      });
      return null;
    }).then((r) => r ?? this.getCase(ctx, ref));
  }

  // ---- writing rules and review, TestRail and Zephyr style ----

  async caseRules(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return caseRules(this.db, project.id);
  }

  async setCaseRules(ctx: RequestContext, key: string, dto: Partial<CaseRules>) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const rules = { ...(await caseRules(this.db, project.id)), ...dto };
    if (rules.approvedOnlyInRuns && !rules.requireReview) {
      throw new BadRequestException('turn on review before asking for approved cases only');
    }
    await this.db.query('UPDATE projects SET case_rules = $2 WHERE id = $1', [project.id, rules]);
    return rules;
  }

  /** Sends a draft for review, if it passes the writing rules and the test design lint. */
  async submitCase(ctx: RequestContext, ref: string) {
    const { project, testCase } = await this.resolveCase(this.db, ctx, ref);
    if (testCase.status !== 'draft') throw new BadRequestException(`${ref} is ${STATUS_NAMES[testCase.status as CaseStatus]}, not a draft`);
    const rules = await caseRules(this.db, project.id);
    const { rows: refs } = await this.db.query(
      `SELECT (SELECT count(*) FROM case_items WHERE test_case_id = $1) + (SELECT count(*) FROM criterion_coverage WHERE test_case_id = $1) AS n`,
      [testCase.id],
    );
    const { problems, findings } = reviewReadiness(testCase, rules, Number(refs[0].n));
    if (problems.length) throw new BadRequestException({ message: `${ref} isn't ready for review: ${problems.join('; ')}`, findings });
    await this.setStatus(project.id, testCase.id, ctx.actor, 'review', 'submitted', {});
    return { ...(await this.getCase(ctx, ref)), findings };
  }

  /** Approves a case in review. With separate reviewers on, its author can't. */
  async approveCase(ctx: RequestContext, ref: string, note?: string) {
    const { project, testCase } = await this.resolveCase(this.db, ctx, ref);
    if (testCase.status !== 'review') throw new BadRequestException(`${ref} is ${STATUS_NAMES[testCase.status as CaseStatus]}; only a case in review can be approved`);
    const rules = await caseRules(this.db, project.id);
    if (rules.separateReviewer && testCase.created_by === ctx.actor) {
      throw new BadRequestException('you wrote this case, so someone else has to approve it');
    }
    await this.setStatus(project.id, testCase.id, ctx.actor, 'approved', 'approved', { note: note ?? null });
    return this.getCase(ctx, ref);
  }

  /** Sends a case in review back to its author as a draft, with what to fix. */
  async rejectCase(ctx: RequestContext, ref: string, note?: string) {
    const { project, testCase } = await this.resolveCase(this.db, ctx, ref);
    if (testCase.status !== 'review') throw new BadRequestException(`${ref} is not in review`);
    if (!note?.trim()) throw new BadRequestException('say what needs to change');
    await this.setStatus(project.id, testCase.id, ctx.actor, 'draft', 'sent back', { note });
    return this.getCase(ctx, ref);
  }

  /** Retires a case: it stays in reports but no new run picks it up. Restoring makes it a draft. */
  async deprecateCase(ctx: RequestContext, ref: string, restore = false) {
    const { project, testCase } = await this.resolveCase(this.db, ctx, ref);
    if (restore !== (testCase.status === 'deprecated')) throw new BadRequestException(`${ref} is ${STATUS_NAMES[testCase.status as CaseStatus]}`);
    const rules = await caseRules(this.db, project.id);
    await this.setStatus(project.id, testCase.id, ctx.actor, restore ? (rules.requireReview ? 'draft' : 'approved') : 'deprecated', restore ? 'restored' : 'deprecated', {});
    return this.getCase(ctx, ref);
  }

  private async setStatus(projectId: string, caseId: string, actor: string, status: CaseStatus, action: string, extra: { note?: string | null }) {
    const reviewed = status === 'approved' || action === 'sent back';
    await this.db.query(
      `UPDATE test_cases SET status = $2, updated_at = now(),
         reviewed_by = CASE WHEN $3 THEN $4 ELSE reviewed_by END, reviewed_at = CASE WHEN $3 THEN now() ELSE reviewed_at END,
         review_note = CASE WHEN $3 THEN $5 ELSE review_note END
       WHERE id = $1`,
      [caseId, status, reviewed, actor, extra.note ?? null],
    );
    await recordHistory(this.db, {
      projectId, entityType: 'test_case', entityId: caseId, actor, action, changes: { status, ...(extra.note ? { note: extra.note } : {}) },
    });
  }

  /** Maps a case to the story or epic it tests. */
  private async mapTo(tx: Queryable, ctx: RequestContext, project: { id: string; key: string }, caseId: string, ref: string) {
    const { project: itemProject, item } = await this.items.resolve(tx, ctx, ref);
    if (itemProject.id !== project.id) throw new BadRequestException(`${ref} is in another project`);
    await tx.query(
      'INSERT INTO case_items (test_case_id, work_item_id, mapped_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [caseId, item.id, ctx.actor],
    );
    await recordHistory(tx, {
      projectId: project.id, entityType: 'test_case', entityId: caseId, actor: ctx.actor,
      action: 'mapped', changes: { item: formatRef('item', itemProject.key, item.number) },
    });
  }

  async mapCase(ctx: RequestContext, caseRef: string, itemRef: string) {
    await this.db.tx(async (tx) => {
      const { project, testCase } = await this.resolveCase(tx, ctx, caseRef);
      await this.mapTo(tx, ctx, project, testCase.id, itemRef);
    });
    return this.getCase(ctx, caseRef);
  }

  async unmapCase(ctx: RequestContext, caseRef: string, itemRef: string) {
    await this.db.tx(async (tx) => {
      const { project, testCase } = await this.resolveCase(tx, ctx, caseRef);
      const { item } = await this.items.resolve(tx, ctx, itemRef);
      const { rowCount } = await tx.query('DELETE FROM case_items WHERE test_case_id = $1 AND work_item_id = $2', [testCase.id, item.id]);
      if (rowCount) {
        await recordHistory(tx, {
          projectId: project.id, entityType: 'test_case', entityId: testCase.id, actor: ctx.actor,
          action: 'unmapped', changes: { item: itemRef.toUpperCase() },
        });
      }
    });
    return this.getCase(ctx, caseRef);
  }

  /**
   * Test cases for a story or epic: mapped to it, mapped to its children (an
   * epic's stories, a story's subtasks), or covering one of their acceptance
   * criteria. Each with its latest result.
   */
  async itemTests(ctx: RequestContext, ref: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const { rows } = await this.db.query(
      `WITH RECURSIVE tree AS (
         SELECT id, number, 0 AS depth FROM work_items WHERE id = $1
         UNION ALL
         SELECT w.id, w.number, t.depth + 1 FROM work_items w JOIN tree t ON w.parent_id = t.id WHERE t.depth < 4
       ),
       linked AS (
         SELECT ci.test_case_id, t.number AS via, 'mapped' AS how FROM case_items ci JOIN tree t ON t.id = ci.work_item_id
         UNION
         SELECT cc.test_case_id, t.number, 'criterion' FROM criterion_coverage cc
           JOIN acceptance_criteria c ON c.id = cc.criterion_id JOIN tree t ON t.id = c.work_item_id
       )
       SELECT tc.number, tc.title, tc.feature,
         array_agg(DISTINCT l.via ORDER BY l.via) AS via, bool_or(l.how = 'mapped') AS mapped,
         (SELECT json_build_object('status', r.status, 'message', r.message, 'run', tr.number, 'runName', tr.name,
                   'source', tr.source, 'commit', tr.commit_sha, 'by', r.recorded_by, 'at', coalesce(r.recorded_at, tr.created_at))
          FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
          WHERE r.test_case_id = tc.id AND r.status <> 'untested'
          ORDER BY coalesce(r.recorded_at, tr.created_at) DESC, tr.number DESC LIMIT 1) AS latest
       FROM linked l JOIN test_cases tc ON tc.id = l.test_case_id
       GROUP BY tc.id ORDER BY tc.feature, tc.number`,
      [item.id],
    );
    const tests = rows.map((r) => ({
      ref: formatRef('case', project.key, r.number),
      title: r.title,
      feature: r.feature,
      mapped: r.mapped,
      via: (r.via as number[]).filter((n) => n !== item.number).map((n) => formatRef('item', project.key, n)),
      status: (r.latest?.status ?? 'untested') as string,
      // Where the latest result came from: a manual run, a CI pipeline upload, TestRail or a browser runner.
      last: r.latest
        ? {
            run: formatRef('run', project.key, r.latest.run), runName: r.latest.runName, source: r.latest.source,
            commit: r.latest.commit, message: r.latest.message, by: r.latest.by, at: r.latest.at,
          }
        : null,
    }));
    // Failing tests first, as a ticket shows them.
    const order: Record<string, number> = { failed: 0, blocked: 1, retest: 2, untested: 3, skipped: 4, passed: 5 };
    tests.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || a.ref.localeCompare(b.ref, undefined, { numeric: true }));
    const count = (st: string) => tests.filter((t) => t.status === st).length;
    return {
      item: formatRef('item', project.key, item.number),
      tests,
      summary: { total: tests.length, passed: count('passed'), failed: count('failed'), blocked: count('blocked'), retest: count('retest'), untested: count('untested') },
    };
  }

  private async resolveCase(db: Queryable, ctx: RequestContext, ref: string) {
    const { key, number } = parseRef('case', ref);
    const project = await projectByKey(db, ctx.workspaceId, key);
    const { rows } = await db.query('SELECT * FROM test_cases WHERE project_id = $1 AND number = $2', [
      project.id, number,
    ]);
    if (!rows[0]) throw new NotFoundException(`${ref} not found`);
    return { project, testCase: rows[0] };
  }

  async getCase(ctx: RequestContext, ref: string) {
    const { project, testCase } = await this.resolveCase(this.db, ctx, ref);
    const { rows: covers } = await this.db.query(
      `SELECT w.number, w.title, c.text AS criterion FROM criterion_coverage cc
       JOIN acceptance_criteria c ON c.id = cc.criterion_id
       JOIN work_items w ON w.id = c.work_item_id
       WHERE cc.test_case_id = $1 ORDER BY w.number`,
      [testCase.id],
    );
    const { rows: items } = await this.db.query(
      `SELECT w.number, w.title, w.type FROM case_items ci JOIN work_items w ON w.id = ci.work_item_id
       WHERE ci.test_case_id = $1 ORDER BY w.number`,
      [testCase.id],
    );
    return {
      ...presentCase(project.key, testCase),
      items: items.map((i) => ({ ref: formatRef('item', project.key, i.number), title: i.title, type: i.type })),
      covers: covers.map((c) => ({ ref: formatRef('item', project.key, c.number), title: c.title, criterion: c.criterion })),
    };
  }

  // ---- runs ----

  async createRun(ctx: RequestContext, key: string, dto: CreateRunDto, extra: { planId?: string; rerunOf?: string } = {}) {
    const run = await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);

      let caseIds: string[] = [];
      if (dto.caseRefs?.length) {
        for (const ref of dto.caseRefs) caseIds.push((await this.resolveCase(tx, ctx, ref)).testCase.id);
      } else if (dto.scope === 'all') {
        const { rows } = await tx.query('SELECT id FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL ORDER BY number', [project.id]);
        caseIds = rows.map((r) => r.id);
      } else if (dto.scope === 'feature') {
        if (!dto.feature) throw new BadRequestException('scope "feature" needs feature');
        const { rows } = await tx.query('SELECT id, feature FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL ORDER BY number', [project.id]);
        caseIds = rows.filter((r) => inFeature(r.feature, dto.feature!)).map((r) => r.id);
      } else if (dto.scope === 'item') {
        if (!dto.itemRef) throw new BadRequestException('scope "item" needs itemRef');
        const { tests } = await this.itemTests(ctx, dto.itemRef);
        for (const t of tests) caseIds.push((await this.resolveCase(tx, ctx, t.ref)).testCase.id);
      } else if (dto.scope) {
        const column = dto.scope === 'sprint' ? 'sprint_id' : 'release_id';
        const scopeId = dto.scope === 'sprint' ? dto.sprintId : dto.releaseId;
        if (!scopeId) throw new BadRequestException(`scope "${dto.scope}" needs ${dto.scope}Id`);
        const { rows } = await tx.query(
          `SELECT DISTINCT cc.test_case_id AS id FROM work_items w
           JOIN acceptance_criteria c ON c.work_item_id = w.id
           JOIN criterion_coverage cc ON cc.criterion_id = c.id
           WHERE w.project_id = $1 AND w.${column} = $2`,
          [project.id, scopeId],
        );
        caseIds = rows.map((r) => r.id);
      } else {
        throw new BadRequestException('give caseRefs or a scope');
      }
      caseIds = [...new Set(caseIds)];
      // Retired cases never join a run; with approval required, only approved ones do.
      const rules = await caseRules(tx, project.id);
      const { rows: states } = await tx.query(
        'SELECT id, number, status, deleted_at FROM test_cases WHERE id = ANY($1)', [caseIds],
      );
      const notReady = states.filter((c) => c.deleted_at || c.status === 'deprecated' || (rules.approvedOnlyInRuns && c.status !== 'approved'));
      if (dto.caseRefs?.length && notReady.length) {
        throw new BadRequestException(
          `${notReady.map((c) => `${formatRef('case', project.key, c.number)} (${c.deleted_at ? 'deleted' : STATUS_NAMES[c.status as CaseStatus]})`).join(', ')} ` +
            `can't go into a run${rules.approvedOnlyInRuns ? '; this project runs approved cases only' : ''}`,
        );
      }
      const skip = new Set(notReady.map((c) => c.id));
      const before = caseIds.length;
      caseIds = caseIds.filter((id) => !skip.has(id));
      if (!caseIds.length) {
        throw new BadRequestException(
          before && rules.approvedOnlyInRuns ? 'no approved test cases match; approve some first' : 'no test cases match, so there is nothing to run',
        );
      }
      if (dto.releaseId) {
        const { rows: rel } = await tx.query('SELECT 1 FROM releases WHERE id = $1 AND project_id = $2', [dto.releaseId, project.id]);
        if (!rel[0]) throw new BadRequestException('that milestone is not in this project');
      }
      const assignee = dto.assignTo ? (await memberOf(tx, ctx, dto.assignTo)).id : null;

      const { rows: counter } = await tx.query(
        'UPDATE projects SET next_run_number = next_run_number + 1 WHERE id = $1 RETURNING next_run_number - 1 AS n',
        [project.id],
      );
      const { rows } = await tx.query(
        `INSERT INTO test_runs (project_id, number, name, source, release_id, sprint_id, description, plan_id, rerun_of, created_by)
         VALUES ($1, $2, $3, 'manual', $4, $5, $6, $7, $8, $9) RETURNING id, number`,
        [project.id, counter[0].n, dto.name, dto.releaseId ?? null, dto.sprintId ?? null, dto.description ?? null,
         extra.planId ?? null, extra.rerunOf ?? null, ctx.actor],
      );
      for (const caseId of caseIds) {
        await tx.query('INSERT INTO test_results (run_id, test_case_id, assigned_to) VALUES ($1, $2, $3)', [rows[0].id, caseId, assignee]);
      }
      await addRows(tx, rows[0].id);
      await recordHistory(tx, {
        projectId: project.id, entityType: 'test_run', entityId: rows[0].id, actor: ctx.actor,
        action: 'created', changes: { name: dto.name, cases: caseIds.length },
      });
      return formatRef('run', project.key, rows[0].number);
    });
    return this.getRun(ctx, run);
  }

  private async resolveRun(db: Queryable, ctx: RequestContext, ref: string) {
    const { key, number } = parseRef('run', ref);
    const project = await projectByKey(db, ctx.workspaceId, key);
    const { rows } = await db.query('SELECT * FROM test_runs WHERE project_id = $1 AND number = $2', [
      project.id, number,
    ]);
    if (!rows[0]) throw new NotFoundException(`${ref} not found`);
    return { project, run: rows[0] };
  }

  async getRun(ctx: RequestContext, ref: string) {
    const { project, run } = await this.resolveRun(this.db, ctx, ref);
    const { rows } = await this.db.query(
      `SELECT r.id, t.number AS case_number, t.title, t.feature, r.status, r.duration_ms, r.message, r.evidence,
         r.recorded_by, r.recorded_at, r.attempts, r.assigned_to, u.name AS assignee, r.custom_status_id,
         (SELECT w.key || '-' || wi.number FROM work_items wi JOIN projects w ON w.id = wi.project_id
          WHERE wi.found_in_result_id = r.id ORDER BY wi.number LIMIT 1) AS defect,
         (SELECT json_build_object('total', count(*), 'done', count(*) FILTER (WHERE d.status <> 'untested'))
          FROM test_result_rows d WHERE d.result_id = r.id HAVING count(*) > 0) AS rows
       FROM test_results r JOIN test_cases t ON t.id = r.test_case_id LEFT JOIN users u ON u.id = r.assigned_to
       WHERE r.run_id = $1 ORDER BY t.feature, t.number`,
      [run.id],
    );
    const results = rows.map(({ case_number, ...r }) => ({ caseRef: formatRef('case', project.key, case_number), ...r }));
    const summary: Record<string, number> = {};
    for (const r of results) summary[r.status] = (summary[r.status] ?? 0) + 1;
    const { rows: rel } = run.release_id
      ? await this.db.query('SELECT name FROM releases WHERE id = $1', [run.release_id])
      : { rows: [] as { name: string }[] };
    const { rows: plan } = run.plan_id
      ? await this.db.query('SELECT number, name FROM run_plans WHERE id = $1', [run.plan_id])
      : { rows: [] as { number: number; name: string }[] };
    const { rows: from } = run.rerun_of
      ? await this.db.query('SELECT number FROM test_runs WHERE id = $1', [run.rerun_of])
      : { rows: [] as { number: number }[] };
    // Results with a project status (Flaky, N/A...) are counted under it too.
    const custom: Record<string, number> = {};
    for (const r of results) if (r.custom_status_id) custom[r.custom_status_id] = (custom[r.custom_status_id] ?? 0) + 1;
    return {
      ref: formatRef('run', project.key, run.number), name: run.name, source: run.source,
      milestone: rel[0]?.name ?? null, release_id: run.release_id, sprint_id: run.sprint_id, commit_sha: run.commit_sha, base_url: run.base_url ?? null,
      created_at: run.created_at, completed_at: run.completed_at, description: run.description ?? null,
      closed: Boolean(run.closed_by), closed_by: run.closed_by ?? null, summary, custom, results,
      plan: plan[0] ? { ref: formatRef('plan', project.key, plan[0].number), name: plan[0].name } : null,
      rerunOf: from[0] ? formatRef('run', project.key, from[0].number) : null,
      createdBy: run.created_by ?? null,
    };
  }

  async recordResult(ctx: RequestContext, runRef: string, dto: RecordResultDto) {
    const outcome = await this.db.tx(async (tx) => {
      const { project, run } = await this.resolveRun(tx, ctx, runRef);
      if (run.closed_by) throw new ConflictException(`${runRef.toUpperCase()} was closed by ${run.closed_by}; its results can't change`);
      const { testCase } = await this.resolveCase(tx, ctx, dto.caseRef);
      if (testCase.project_id !== project.id) throw new BadRequestException('case and run are in different projects');
      // A project status (Flaky, Passed with errors...) is stored with the built-in status it counts as.
      let customName: string | null = null;
      if (dto.customStatusId) {
        const { rows: st } = await tx.query(
          'SELECT name, counts_as FROM result_statuses WHERE id = $1 AND project_id = $2 AND active', [dto.customStatusId, project.id],
        );
        if (!st[0]) throw new BadRequestException('that result status is not in this project');
        dto.status = st[0].counts_as as RecordResultDto['status'];
        customName = st[0].name;
      }
      const { rows } = await tx.query(
        `INSERT INTO test_results (run_id, test_case_id, status, message, evidence, recorded_by, recorded_at, duration_ms, custom_status_id)
         VALUES ($1, $2, $3, $4, $5, $6, now(), $7, $8)
         ON CONFLICT (run_id, test_case_id) DO UPDATE
           SET status = EXCLUDED.status, message = EXCLUDED.message, evidence = EXCLUDED.evidence,
               recorded_by = EXCLUDED.recorded_by, recorded_at = now(),
               duration_ms = coalesce(EXCLUDED.duration_ms, test_results.duration_ms),
               custom_status_id = EXCLUDED.custom_status_id
         RETURNING id`,
        [run.id, testCase.id, dto.status, dto.message ?? null, JSON.stringify(dto.evidence ?? []), ctx.actor, dto.durationMs ?? null,
         dto.customStatusId ?? null],
      );
      // A result for the whole test is a result for each row of its data.
      await setRows(tx, rows[0].id, dto.status, ctx.actor);
      // Every result is kept in the run's history, as TestRail keeps each result of a test.
      await recordHistory(tx, {
        projectId: project.id, entityType: 'test_run', entityId: run.id, actor: ctx.actor,
        action: 'result_recorded',
        changes: {
          case: formatRef('case', project.key, testCase.number), status: dto.status, ...(customName ? { custom: customName } : {}),
          message: dto.message ?? null, durationMs: dto.durationMs ?? null,
        },
      });
      return { project, run, resultId: rows[0].id };
    });
    this.events.publish({
      type: `test_result.${dto.status}`, workspaceId: ctx.workspaceId, projectKey: outcome.project.key,
      ref: formatRef('run', outcome.project.key, outcome.run.number), entityId: outcome.resultId,
      actor: ctx.actor, data: { caseRef: dto.caseRef.toUpperCase(), message: dto.message ?? null },
    });
    return this.getRun(ctx, runRef);
  }

  /** A result for one row of a test's data; the test then counts as its worst row. */
  async recordRow(ctx: RequestContext, runRef: string, caseRef: string, position: number, dto: RowResultDto) {
    const { project, run } = await this.resolveRun(this.db, ctx, runRef);
    const { testCase } = await this.resolveCase(this.db, ctx, caseRef);
    const done = await this.db.tx((tx) => recordRow(tx, ctx, project, run.id, testCase, position, dto));
    this.events.publish({
      type: `test_result.${done.status}`, workspaceId: ctx.workspaceId, projectKey: project.key,
      ref: formatRef('run', project.key, run.number), entityId: done.resultId,
      actor: ctx.actor, data: { caseRef: formatRef('case', project.key, testCase.number), message: done.message },
    });
    return this.getRun(ctx, runRef);
  }

  /** Assigns tests in a run to a person, or unassigns them with a null userId. With no caseRefs, every test still untested. */
  async assign(ctx: RequestContext, runRef: string, dto: AssignDto) {
    await this.db.tx(async (tx) => {
      const { project, run } = await this.resolveRun(tx, ctx, runRef);
      if (run.closed_by) throw new ConflictException(`${runRef.toUpperCase()} is closed`);
      const user = dto.userId ? await memberOf(tx, ctx, dto.userId) : null;
      const caseIds: string[] = [];
      for (const ref of dto.caseRefs ?? []) {
        const { testCase } = await this.resolveCase(tx, ctx, ref);
        if (testCase.project_id !== project.id) throw new BadRequestException(`${ref} is in another project`);
        caseIds.push(testCase.id);
      }
      const { rowCount } = await tx.query(
        `UPDATE test_results SET assigned_to = $2 WHERE run_id = $1
         AND ${caseIds.length ? 'test_case_id = ANY($3)' : "status = 'untested'"}`,
        caseIds.length ? [run.id, user?.id ?? null, caseIds] : [run.id, user?.id ?? null],
      );
      await recordHistory(tx, {
        projectId: project.id, entityType: 'test_run', entityId: run.id, actor: ctx.actor,
        action: 'assigned', changes: { to: user?.name ?? null, tests: rowCount ?? 0 },
      });
    });
    return this.getRun(ctx, runRef);
  }

  overview(ctx: RequestContext, key: string) {
    return overview(this.db, ctx, key);
  }

  milestones(ctx: RequestContext, key: string) {
    return milestones(this.db, ctx, key);
  }

  runList(ctx: RequestContext, key: string) {
    return runList(this.db, ctx, key);
  }

  todo(ctx: RequestContext, key: string, userId?: string) {
    return todo(this.db, ctx, key, userId);
  }

  reports(ctx: RequestContext, key: string) {
    return reports(this.db, ctx, key);
  }

  // ---- QA practice: case review, test plans, sign-off, exploratory charters ----

  caseReview(ctx: RequestContext, key: string) {
    return caseReview(this.db, ctx, key);
  }

  plan(ctx: RequestContext, key: string, releaseId: string) {
    return plan(this.db, ctx, key, releaseId);
  }

  savePlan(ctx: RequestContext, key: string, releaseId: string, dto: SavePlanDto) {
    return savePlan(this.db, ctx, key, releaseId, dto);
  }

  signOff(ctx: RequestContext, key: string, releaseId: string, note: string) {
    return signOff(this.db, ctx, key, releaseId, note);
  }

  withdrawSignOff(ctx: RequestContext, key: string, releaseId: string) {
    return withdrawSignOff(this.db, ctx, key, releaseId);
  }

  charters(ctx: RequestContext, key: string, releaseId?: string) {
    return charters(this.db, ctx, key, releaseId);
  }

  createCharter(ctx: RequestContext, key: string, dto: CreateCharterDto) {
    return createCharter(this.db, ctx, key, dto);
  }

  updateCharter(ctx: RequestContext, id: string, dto: UpdateCharterDto) {
    return updateCharter(this.db, ctx, id, dto);
  }

  async closeRun(ctx: RequestContext, runRef: string) {
    await this.db.tx(async (tx) => {
      const { project, run } = await this.resolveRun(tx, ctx, runRef);
      if (run.closed_by) throw new ConflictException(`${runRef.toUpperCase()} is already closed`);
      await tx.query('UPDATE test_runs SET closed_by = $2, completed_at = coalesce(completed_at, now()) WHERE id = $1', [run.id, ctx.actor]);
      await recordHistory(tx, { projectId: project.id, entityType: 'test_run', entityId: run.id, actor: ctx.actor, action: 'closed', changes: {} });
    });
    return this.getRun(ctx, runRef);
  }

  /**
   * One test in a run: the case's steps, its result here, every result
   * recorded for it in this run, and its latest results in other runs.
   */
  async runTest(ctx: RequestContext, runRef: string, caseRef: string) {
    const { project, run } = await this.resolveRun(this.db, ctx, runRef);
    const testCase = await this.getCase(ctx, caseRef);
    const ref = testCase.ref;
    const [{ rows: result }, { rows: history }, { rows: other }] = await Promise.all([
      this.db.query(
        `SELECT r.id, r.status, r.message, r.duration_ms, r.recorded_by, r.recorded_at FROM test_results r
         JOIN test_cases t ON t.id = r.test_case_id WHERE r.run_id = $1 AND t.project_id = $2 AND t.number = $3`,
        [run.id, project.id, parseRef('case', ref).number],
      ),
      this.db.query(
        `SELECT actor, changes, at FROM history WHERE entity_type = 'test_run' AND entity_id = $1
           AND action = 'result_recorded' AND changes->>'case' = $2 ORDER BY at DESC, id DESC LIMIT 50`,
        [run.id, ref],
      ),
      this.db.query(
        `SELECT tr.number, tr.name, r.status, coalesce(r.recorded_at, tr.created_at) AS at FROM test_results r
         JOIN test_runs tr ON tr.id = r.run_id JOIN test_cases t ON t.id = r.test_case_id
         WHERE t.project_id = $1 AND t.number = $2 AND r.run_id <> $3 AND r.status <> 'untested'
         ORDER BY at DESC LIMIT 10`,
        [project.id, parseRef('case', ref).number, run.id],
      ),
    ]);
    if (!result[0]) throw new NotFoundException(`${ref} is not in ${runRef.toUpperCase()}`);
    return {
      run: formatRef('run', project.key, run.number),
      case: testCase,
      result: result[0],
      rows: await resultRows(this.db, result[0].id),
      results: history.map((h) => ({
        status: h.changes.status, row: h.changes.row ?? null, message: h.changes.message ?? null, durationMs: h.changes.durationMs ?? null, by: h.actor, at: h.at,
      })),
      otherRuns: other.map((o) => ({ run: formatRef('run', project.key, o.number), name: o.name, status: o.status, at: o.at })),
    };
  }

  /**
   * Files a bug from a failed result in one call: title, steps and failure
   * message are prefilled, and the bug is linked to the story the case covers.
   */
  async fileDefect(ctx: RequestContext, runRef: string, caseRef: string, dto: FileDefectDto) {
    const { project, run } = await this.resolveRun(this.db, ctx, runRef);
    const { testCase } = await this.resolveCase(this.db, ctx, caseRef);
    const { rows: result } = await this.db.query(
      'SELECT id, status, message FROM test_results WHERE run_id = $1 AND test_case_id = $2',
      [run.id, testCase.id],
    );
    if (result[0]?.status !== 'failed') throw new BadRequestException(`${caseRef} has not failed in ${runRef}`);

    // The story the case is mapped to, else the one whose criterion it covers.
    const { rows: story } = await this.db.query(
      `SELECT number, release_id FROM (
         SELECT w.number, w.release_id, 0 AS pick FROM case_items ci JOIN work_items w ON w.id = ci.work_item_id
         WHERE ci.test_case_id = $1 AND w.type <> 'epic'
         UNION ALL
         SELECT w.number, w.release_id, 1 FROM criterion_coverage cc
         JOIN acceptance_criteria c ON c.id = cc.criterion_id
         JOIN work_items w ON w.id = c.work_item_id
         WHERE cc.test_case_id = $1
       ) x ORDER BY pick, number LIMIT 1`,
      [testCase.id],
    );
    const steps = (testCase.steps as { action: string; expected?: string }[])
      .map((s, i) => `${i + 1}. ${s.action}${s.expected ? ` (expected: ${s.expected})` : ''}`)
      .join('\n');
    const description = [
      `Found by ${formatRef('case', project.key, testCase.number)} in ${runRef.toUpperCase()}.`,
      testCase.preconditions && `Preconditions: ${testCase.preconditions}`,
      steps && `Steps:\n${steps}`,
      result[0].message && `Failure: ${result[0].message}`,
    ].filter(Boolean).join('\n\n');

    const bug = await this.items.create(ctx, project.key, {
      type: 'bug',
      title: dto.title ?? `Fails: ${testCase.title}`,
      description,
      severity: dto.severity ?? 'major',
      status: 'todo',
      parentRef: story[0] ? formatRef('item', project.key, story[0].number) : undefined,
      releaseId: run.release_id ?? story[0]?.release_id ?? undefined,
    });
    await this.db.query('UPDATE work_items SET found_in_result_id = $1 WHERE id = $2', [result[0].id, bug.id]);
    return { ...bug, found_in_result_id: result[0].id };
  }

  // ---- TestRail parity: plans, run edits, bulk changes, result statuses, case tabs, reports ----

  /** "Add Test Plan": a plan and the runs in it, each run with its own scope. All or nothing. */
  async createPlan(ctx: RequestContext, key: string, dto: CreatePlanDto) {
    const { ref, plan } = await this.db.tx((tx) => insertPlan(tx, ctx, key, dto));
    const made: string[] = [];
    try {
      for (const entry of dto.runs ?? []) {
        const run = await this.createRun(ctx, key, { ...entry, releaseId: entry.releaseId ?? dto.releaseId }, { planId: plan.id });
        made.push(run.ref);
      }
    } catch (err) {
      // A plan whose runs couldn't all start is taken back, so a fix and a retry don't leave half a plan.
      await this.db.tx(async (tx) => {
        await tx.query('DELETE FROM test_runs WHERE plan_id = $1', [plan.id]);
        await tx.query('DELETE FROM run_plans WHERE id = $1', [plan.id]);
      });
      throw err;
    }
    return getPlan(this.db, ctx, ref);
  }

  plans(ctx: RequestContext, key: string) {
    return listPlans(this.db, ctx, key);
  }

  getPlan(ctx: RequestContext, ref: string) {
    return getPlan(this.db, ctx, ref);
  }

  updatePlan(ctx: RequestContext, ref: string, dto: UpdatePlanDto) {
    return this.db.tx((tx) => updatePlan(tx, ctx, ref, dto));
  }

  async addPlanRun(ctx: RequestContext, ref: string, dto: CreateRunDto) {
    const { project, plan } = await resolvePlan(this.db, ctx, ref);
    if (plan.closed_by) throw new ConflictException(`${ref.toUpperCase()} is closed`);
    await this.createRun(ctx, project.key, { ...dto, releaseId: dto.releaseId ?? plan.release_id ?? undefined }, { planId: plan.id });
    return getPlan(this.db, ctx, ref);
  }

  async closePlan(ctx: RequestContext, ref: string) {
    await this.db.tx((tx) => closePlan(tx, ctx, ref));
    return getPlan(this.db, ctx, ref);
  }

  async runListWithPlans(ctx: RequestContext, key: string) {
    return { ...(await runList(this.db, ctx, key)), plans: await listPlans(this.db, ctx, key) };
  }

  async updateRun(ctx: RequestContext, ref: string, dto: UpdateRunDto) {
    await this.db.tx((tx) => updateRun(tx, ctx, ref, dto));
    return this.getRun(ctx, ref);
  }

  /** "Rerun": a new run with the same tests (or only those not passed), milestone, plan and assignees. */
  async rerun(ctx: RequestContext, ref: string, dto: RerunDto) {
    const { project, run, cases } = await rerunCases(this.db, ctx, ref, dto.only);
    if (!cases.length) throw new BadRequestException('no tests in this run match, so there is nothing to rerun');
    const next = await this.createRun(
      ctx, project.key,
      { name: dto.name ?? `${run.name} (rerun)`, caseRefs: cases.map((c) => c.ref), releaseId: run.release_id ?? undefined,
        sprintId: run.sprint_id ?? undefined, description: run.description ?? undefined },
      { planId: run.plan_id ?? undefined, rerunOf: run.id },
    );
    // Each test goes back to whoever had it.
    await this.db.tx(async (tx) => {
      const { run: made } = await resolveRun(tx, ctx, next.ref);
      for (const c of cases.filter((x) => x.assignedTo)) {
        await tx.query(
          `UPDATE test_results SET assigned_to = $3 WHERE run_id = $1
           AND test_case_id = (SELECT id FROM test_cases WHERE project_id = $2 AND number = $4)`,
          [made.id, project.id, c.assignedTo, parseRef('case', c.ref).number],
        );
      }
    });
    return this.getRun(ctx, next.ref);
  }

  async removeTests(ctx: RequestContext, ref: string, caseRefs: string[]) {
    await this.db.tx((tx) => removeTests(tx, ctx, ref, caseRefs));
    return this.getRun(ctx, ref);
  }

  async addTests(ctx: RequestContext, ref: string, dto: CaseRefsDto) {
    await this.db.tx(async (tx) => {
      const assignee = dto.assignTo ? (await memberOf(tx, ctx, dto.assignTo)).id : null;
      await addTests(tx, ctx, ref, dto.caseRefs, assignee);
    });
    return this.getRun(ctx, ref);
  }

  /** "Add Results" for many tests at once: the same status and comment on each. */
  async bulkResult(ctx: RequestContext, ref: string, dto: BulkResultDto) {
    if (!dto.caseRefs.length) throw new BadRequestException('pick at least one test');
    for (const caseRef of dto.caseRefs) {
      await this.recordResult(ctx, ref, { caseRef, status: dto.status, customStatusId: dto.customStatusId, message: dto.message });
    }
    return this.getRun(ctx, ref);
  }

  resultStatuses(ctx: RequestContext, key: string) {
    return resultStatuses(this.db, ctx, key);
  }

  addResultStatus(ctx: RequestContext, key: string, dto: ResultStatusDto) {
    return addResultStatus(this.db, ctx, key, dto);
  }

  updateResultStatus(ctx: RequestContext, key: string, id: string, dto: UpdateResultStatusDto) {
    return updateResultStatus(this.db, ctx, key, id, dto);
  }

  async bulkCases(ctx: RequestContext, key: string, dto: BulkCasesDto) {
    return this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      return bulkCases(tx, ctx, key, dto, await caseRules(tx, project.id));
    });
  }

  async deleteCase(ctx: RequestContext, ref: string) {
    await this.db.tx(async (tx) => {
      const { project, testCase } = await this.resolveCase(tx, ctx, ref);
      await deleteCase(tx, ctx, project, testCase);
    });
    return this.getCase(ctx, ref);
  }

  async undeleteCase(ctx: RequestContext, ref: string) {
    await this.db.tx(async (tx) => {
      const { project, testCase } = await this.resolveCase(tx, ctx, ref);
      await undeleteCase(tx, ctx, project, testCase);
    });
    return this.getCase(ctx, ref);
  }

  async caseResults(ctx: RequestContext, ref: string) {
    const { project, testCase } = await this.resolveCase(this.db, ctx, ref);
    return caseResults(this.db, ctx, project, testCase);
  }

  async caseHistory(ctx: RequestContext, ref: string) {
    const { project, testCase } = await this.resolveCase(this.db, ctx, ref);
    return caseHistory(this.db, project, testCase);
  }

  // ---- shared steps ----

  sharedSteps(ctx: RequestContext, key: string) {
    return listShared(this.db, ctx, key);
  }

  sharedStepsUses(ctx: RequestContext, key: string, id: string) {
    return casesUsing(this.db, ctx, key, id);
  }

  saveSharedSteps(ctx: RequestContext, key: string, dto: SharedStepsDto, id?: string) {
    return this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      return saveShared(tx, ctx, key, dto, await caseRules(tx, project.id), id);
    });
  }

  deleteSharedSteps(ctx: RequestContext, key: string, id: string) {
    return this.db.tx((tx) => deleteShared(tx, ctx, key, id));
  }

  comparison(ctx: RequestContext, key: string, runs?: string[]) {
    return comparison(this.db, ctx, key, runs);
  }

  distribution(ctx: RequestContext, key: string) {
    return distribution(this.db, ctx, key);
  }

  activity(ctx: RequestContext, key: string, days?: number) {
    return activity(this.db, ctx, key, days);
  }

  casesCsv(ctx: RequestContext, key: string) {
    return casesCsv(this.db, ctx, key);
  }

  runCsv(ctx: RequestContext, ref: string) {
    return runCsv(this.db, ctx, ref);
  }
}
