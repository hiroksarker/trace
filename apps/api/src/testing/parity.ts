import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Queryable } from '../db/db.service.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { projectByKey } from '../projects/projects.service.js';
import { cellsOf, rowName, type DataTable } from './case-data.js';
import { cleanFeature } from './features.js';
import { OPEN, runRows, sum } from './manage.js';
import { addRows } from './repeat.js';

/**
 * The parts of TestRail that the rest of Test Management didn't have yet: test plans,
 * a project's own result statuses, deleted cases, bulk changes to cases and tests,
 * a case's results, defects and history, and TestRail's case and result reports.
 */

type Project = { id: string; key: string };

export const BASE_STATUSES = ['passed', 'failed', 'blocked', 'retest', 'skipped'] as const;

async function caseRows(db: Queryable, project: Project, refs: string[]) {
  if (!refs.length) throw new BadRequestException('pick at least one test case');
  const numbers = refs.map((r) => {
    const { key, number } = parseRef('case', r);
    if (key !== project.key) throw new BadRequestException(`${r} is in another project`);
    return number;
  });
  const { rows } = await db.query('SELECT * FROM test_cases WHERE project_id = $1 AND number = ANY($2::int[]) ORDER BY number', [
    project.id, numbers,
  ]);
  const found = new Set(rows.map((r) => r.number as number));
  const missing = numbers.filter((n) => !found.has(n));
  if (missing.length) throw new NotFoundException(`${missing.map((n) => formatRef('case', project.key, n)).join(', ')} not found`);
  return rows;
}

export async function resolvePlan(db: Queryable, ctx: RequestContext, ref: string) {
  const { key, number } = parseRef('plan', ref);
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows } = await db.query('SELECT * FROM run_plans WHERE project_id = $1 AND number = $2', [project.id, number]);
  if (!rows[0]) throw new NotFoundException(`${ref.toUpperCase()} not found`);
  return { project, plan: rows[0] };
}

export async function resolveRun(db: Queryable, ctx: RequestContext, ref: string) {
  const { key, number } = parseRef('run', ref);
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows } = await db.query('SELECT * FROM test_runs WHERE project_id = $1 AND number = $2', [project.id, number]);
  if (!rows[0]) throw new NotFoundException(`${ref.toUpperCase()} not found`);
  return { project, run: rows[0] };
}

async function checkMilestone(db: Queryable, projectId: string, releaseId: string | null | undefined) {
  if (!releaseId) return;
  const { rows } = await db.query('SELECT 1 FROM releases WHERE id = $1 AND project_id = $2', [releaseId, projectId]);
  if (!rows[0]) throw new BadRequestException('that milestone is not in this project');
}

// ---- test plans ----

export async function insertPlan(
  db: Queryable, ctx: RequestContext, key: string, dto: { name: string; description?: string; releaseId?: string },
) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  await checkMilestone(db, project.id, dto.releaseId);
  const { rows: counter } = await db.query(
    'UPDATE projects SET next_plan_number = next_plan_number + 1 WHERE id = $1 RETURNING next_plan_number - 1 AS n',
    [project.id],
  );
  const { rows } = await db.query(
    `INSERT INTO run_plans (project_id, number, name, description, release_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [project.id, counter[0].n, dto.name, dto.description ?? null, dto.releaseId ?? null, ctx.actor],
  );
  await recordHistory(db, {
    projectId: project.id, entityType: 'test_plan', entityId: rows[0].id, actor: ctx.actor, action: 'created', changes: { name: dto.name },
  });
  return { project, plan: rows[0], ref: formatRef('plan', project.key, rows[0].number) };
}

/** Every plan in a project with its runs' combined progress, newest first. */
export async function listPlans(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows } = await db.query(
    `SELECT tp.*, rel.name AS milestone FROM run_plans tp LEFT JOIN releases rel ON rel.id = tp.release_id
     WHERE tp.project_id = $1 ORDER BY tp.created_at DESC, tp.number DESC LIMIT 200`,
    [project.id],
  );
  const runs = await runRows(db, project.id, project.key, 'AND tr.plan_id IS NOT NULL', [], 2000);
  return rows.map((p) => presentPlan(project, p, runs.filter((r) => r.plan === formatRef('plan', project.key, p.number))));
}

function presentPlan(project: Project, p: any, runs: Awaited<ReturnType<typeof runRows>>) {
  return {
    ref: formatRef('plan', project.key, p.number), name: p.name, description: p.description, milestone: p.milestone ?? null,
    release_id: p.release_id, created_by: p.created_by, created_at: p.created_at,
    // A plan is open until it is closed or every run in it is.
    open: !p.closed_by && (runs.length === 0 || runs.some((r) => r.open)),
    closed_by: p.closed_by, closed_at: p.closed_at,
    ...sum(runs), runs,
  };
}

export async function getPlan(db: Queryable, ctx: RequestContext, ref: string) {
  const { project, plan } = await resolvePlan(db, ctx, ref);
  const { rows: rel } = plan.release_id ? await db.query('SELECT name FROM releases WHERE id = $1', [plan.release_id]) : { rows: [] };
  const runs = await runRows(db, project.id, project.key, 'AND tr.plan_id = $2', [plan.id], 500);
  return presentPlan(project, { ...plan, milestone: rel[0]?.name }, runs.reverse());
}

export async function updatePlan(
  db: Queryable, ctx: RequestContext, ref: string, dto: { name?: string; description?: string | null; releaseId?: string | null },
) {
  const { project, plan } = await resolvePlan(db, ctx, ref);
  if (plan.closed_by) throw new ConflictException(`${ref.toUpperCase()} is closed`);
  if (dto.releaseId !== undefined) await checkMilestone(db, project.id, dto.releaseId);
  await db.query(
    `UPDATE run_plans SET name = coalesce($2, name), description = CASE WHEN $3 THEN $4 ELSE description END,
       release_id = CASE WHEN $5 THEN $6::uuid ELSE release_id END WHERE id = $1`,
    [plan.id, dto.name ?? null, dto.description !== undefined, dto.description ?? null, dto.releaseId !== undefined, dto.releaseId ?? null],
  );
  // The plan's open runs follow its milestone.
  if (dto.releaseId !== undefined) {
    await db.query(`UPDATE test_runs tr SET release_id = $2 WHERE plan_id = $1 AND ${OPEN}`, [plan.id, dto.releaseId]);
  }
  await recordHistory(db, { projectId: project.id, entityType: 'test_plan', entityId: plan.id, actor: ctx.actor, action: 'updated', changes: dto });
  return getPlan(db, ctx, ref);
}

/** Closes a plan and every open run in it, as TestRail does: their results can no longer change. */
export async function closePlan(db: Queryable, ctx: RequestContext, ref: string) {
  const { project, plan } = await resolvePlan(db, ctx, ref);
  if (plan.closed_by) throw new ConflictException(`${ref.toUpperCase()} is already closed`);
  const { rows } = await db.query(
    `UPDATE test_runs tr SET closed_by = $2, completed_at = coalesce(completed_at, now())
     WHERE plan_id = $1 AND closed_by IS NULL RETURNING id`,
    [plan.id, ctx.actor],
  );
  for (const r of rows) {
    await recordHistory(db, { projectId: project.id, entityType: 'test_run', entityId: r.id, actor: ctx.actor, action: 'closed', changes: { plan: ref.toUpperCase() } });
  }
  await db.query('UPDATE run_plans SET closed_by = $2, closed_at = now() WHERE id = $1', [plan.id, ctx.actor]);
  await recordHistory(db, { projectId: project.id, entityType: 'test_plan', entityId: plan.id, actor: ctx.actor, action: 'closed', changes: { runs: rows.length } });
}

// ---- runs: edit, remove and add tests ----

export async function updateRun(
  db: Queryable, ctx: RequestContext, ref: string, dto: { name?: string; description?: string | null; releaseId?: string | null },
) {
  const { project, run } = await resolveRun(db, ctx, ref);
  if (run.closed_by) throw new ConflictException(`${ref.toUpperCase()} is closed`);
  if (dto.releaseId !== undefined) await checkMilestone(db, project.id, dto.releaseId);
  await db.query(
    `UPDATE test_runs SET name = coalesce($2, name), description = CASE WHEN $3 THEN $4 ELSE description END,
       release_id = CASE WHEN $5 THEN $6::uuid ELSE release_id END WHERE id = $1`,
    [run.id, dto.name ?? null, dto.description !== undefined, dto.description ?? null, dto.releaseId !== undefined, dto.releaseId ?? null],
  );
  await recordHistory(db, { projectId: project.id, entityType: 'test_run', entityId: run.id, actor: ctx.actor, action: 'updated', changes: dto });
}

/** Takes tests out of an open run. Their results here go with them, as in TestRail. */
export async function removeTests(db: Queryable, ctx: RequestContext, ref: string, caseRefs: string[]) {
  const { project, run } = await resolveRun(db, ctx, ref);
  if (run.closed_by) throw new ConflictException(`${ref.toUpperCase()} is closed`);
  if (run.source !== 'manual') throw new BadRequestException('only tests in a manual run can be removed');
  const cases = await caseRows(db, project, caseRefs);
  const { rowCount } = await db.query('DELETE FROM test_results WHERE run_id = $1 AND test_case_id = ANY($2)', [run.id, cases.map((c) => c.id)]);
  await recordHistory(db, {
    projectId: project.id, entityType: 'test_run', entityId: run.id, actor: ctx.actor, action: 'tests_removed',
    changes: { cases: cases.map((c) => formatRef('case', project.key, c.number)), removed: rowCount ?? 0 },
  });
}

/** Adds cases to an open run as untested tests. Deleted and deprecated cases are left out. */
export async function addTests(db: Queryable, ctx: RequestContext, ref: string, caseRefs: string[], assignTo?: string | null) {
  const { project, run } = await resolveRun(db, ctx, ref);
  if (run.closed_by) throw new ConflictException(`${ref.toUpperCase()} is closed`);
  if (run.source !== 'manual') throw new BadRequestException('tests can be added to a manual run only');
  const cases = await caseRows(db, project, caseRefs);
  const bad = cases.filter((c) => c.deleted_at || c.status === 'deprecated');
  if (bad.length) {
    throw new BadRequestException(`${bad.map((c) => formatRef('case', project.key, c.number)).join(', ')} can't go into a run (deleted or deprecated)`);
  }
  let added = 0;
  for (const c of cases) {
    const { rowCount } = await db.query(
      'INSERT INTO test_results (run_id, test_case_id, assigned_to) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [run.id, c.id, assignTo ?? null],
    );
    added += rowCount ?? 0;
  }
  await addRows(db, run.id);
  await recordHistory(db, {
    projectId: project.id, entityType: 'test_run', entityId: run.id, actor: ctx.actor, action: 'tests_added',
    changes: { cases: cases.map((c) => formatRef('case', project.key, c.number)), added },
  });
}

/** The cases a rerun should hold: every test, or those whose status here is one of `only`. */
export async function rerunCases(db: Queryable, ctx: RequestContext, ref: string, only?: string[]) {
  const { project, run } = await resolveRun(db, ctx, ref);
  const { rows } = await db.query(
    `SELECT t.number, r.status, r.assigned_to FROM test_results r JOIN test_cases t ON t.id = r.test_case_id
     WHERE r.run_id = $1 AND t.deleted_at IS NULL AND t.status <> 'deprecated' ORDER BY t.feature, t.number`,
    [run.id],
  );
  const picked = rows.filter((r) => !only?.length || only.includes(r.status));
  return {
    project, run,
    cases: picked.map((r) => ({ ref: formatRef('case', project.key, r.number), assignedTo: r.assigned_to as string | null })),
  };
}

// ---- the project's own result statuses ----

export async function resultStatuses(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows } = await db.query(
    `SELECT s.id, s.name, s.color, s.counts_as, s.position, s.active,
       (SELECT count(*)::int FROM test_results r WHERE r.custom_status_id = s.id) AS used
     FROM result_statuses s WHERE s.project_id = $1 ORDER BY s.position, s.created_at`,
    [project.id],
  );
  return rows;
}

/** TestRail's extra statuses that teams add most, offered as a one-click start. */
export const SUGGESTED_STATUSES = [
  { name: 'Flaky', color: '#8b5cf6', counts_as: 'retest' },
  { name: 'Expected failure', color: '#e0912f', counts_as: 'passed' },
  { name: 'Passed with errors', color: '#e8a557', counts_as: 'passed' },
  { name: 'N/A', color: '#8d939b', counts_as: 'skipped' },
  { name: 'Incomplete', color: '#c061cb', counts_as: 'retest' },
] as const;

export async function addResultStatus(
  db: Queryable, ctx: RequestContext, key: string, dto: { name: string; color?: string; countsAs: string },
) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const builtIn = ['passed', 'failed', 'blocked', 'retest', 'skipped', 'untested'];
  if (builtIn.includes(dto.name.trim().toLowerCase())) throw new BadRequestException(`"${dto.name}" is already a built-in status`);
  try {
    const { rows } = await db.query(
      `INSERT INTO result_statuses (project_id, name, color, counts_as, position)
       VALUES ($1, $2, $3, $4, (SELECT coalesce(max(position), 0) + 1 FROM result_statuses WHERE project_id = $1)) RETURNING *`,
      [project.id, dto.name.trim(), dto.color ?? '#8a6bd1', dto.countsAs],
    );
    await recordHistory(db, { projectId: project.id, entityType: 'project', entityId: project.id, actor: ctx.actor, action: 'result_status_added', changes: { name: dto.name } });
    return rows[0];
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new ConflictException(`there is already a status called "${dto.name}"`);
    throw err;
  }
}

export async function updateResultStatus(
  db: Queryable, ctx: RequestContext, key: string, id: string,
  dto: { name?: string; color?: string; countsAs?: string; active?: boolean },
) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows: st } = await db.query('SELECT * FROM result_statuses WHERE id = $1 AND project_id = $2', [id, project.id]);
  if (!st[0]) throw new NotFoundException('result status not found');
  // Results already recorded keep counting as what they counted as; changing that would rewrite history.
  if (dto.countsAs && dto.countsAs !== st[0].counts_as) {
    const { rows: used } = await db.query('SELECT 1 FROM test_results WHERE custom_status_id = $1 LIMIT 1', [id]);
    if (used[0]) throw new BadRequestException(`"${st[0].name}" is already used in results, so what it counts as can't change; add a new status instead`);
  }
  const { rows } = await db.query(
    `UPDATE result_statuses SET name = coalesce($2, name), color = coalesce($3, color), counts_as = coalesce($4, counts_as),
       active = coalesce($5, active) WHERE id = $1 RETURNING *`,
    [id, dto.name?.trim() ?? null, dto.color ?? null, dto.countsAs ?? null, dto.active ?? null],
  );
  return rows[0];
}

// ---- deleted cases ----

/**
 * Deletes a case the TestRail way: it disappears from the repository, new runs, coverage and
 * reports, but its results stay in past runs and it can be restored. Its untested tests leave
 * open runs, and its links and automation key are kept aside until it comes back.
 */
export async function deleteCase(db: Queryable, ctx: RequestContext, project: Project, c: any) {
  if (c.deleted_at) throw new BadRequestException(`${formatRef('case', project.key, c.number)} is already deleted`);
  const { rows: items } = await db.query('DELETE FROM case_items WHERE test_case_id = $1 RETURNING work_item_id, mapped_by', [c.id]);
  const { rows: criteria } = await db.query('DELETE FROM criterion_coverage WHERE test_case_id = $1 RETURNING criterion_id', [c.id]);
  const { rowCount: left } = await db.query(
    `DELETE FROM test_results r USING test_runs tr
     WHERE r.run_id = tr.id AND r.test_case_id = $1 AND r.status = 'untested' AND tr.closed_by IS NULL`,
    [c.id],
  );
  await db.query(
    `UPDATE test_cases SET deleted_at = now(), deleted_by = $2, automation_key = NULL, updated_at = now(),
       deleted_links = $3 WHERE id = $1`,
    [c.id, ctx.actor, { items, criteria: criteria.map((r) => r.criterion_id), automation_key: c.automation_key }],
  );
  await recordHistory(db, {
    projectId: project.id, entityType: 'test_case', entityId: c.id, actor: ctx.actor, action: 'deleted',
    changes: { links: items.length + criteria.length, leftOpenRuns: left ?? 0 },
  });
}

export async function undeleteCase(db: Queryable, ctx: RequestContext, project: Project, c: any) {
  if (!c.deleted_at) throw new BadRequestException(`${formatRef('case', project.key, c.number)} is not deleted`);
  const links = c.deleted_links ?? {};
  for (const i of links.items ?? []) {
    await db.query(
      `INSERT INTO case_items (test_case_id, work_item_id, mapped_by)
       SELECT $1, id, $3 FROM work_items WHERE id = $2 ON CONFLICT DO NOTHING`,
      [c.id, i.work_item_id, i.mapped_by ?? ctx.actor],
    );
  }
  for (const id of links.criteria ?? []) {
    await db.query(
      `INSERT INTO criterion_coverage (criterion_id, test_case_id) SELECT id, $2 FROM acceptance_criteria WHERE id = $1 ON CONFLICT DO NOTHING`,
      [id, c.id],
    );
  }
  // The automation key comes back unless another case has taken it meanwhile.
  let key = links.automation_key ?? null;
  if (key) {
    const { rows } = await db.query('SELECT 1 FROM test_cases WHERE project_id = $1 AND automation_key = $2', [project.id, key]);
    if (rows[0]) key = null;
  }
  await db.query(
    'UPDATE test_cases SET deleted_at = NULL, deleted_by = NULL, deleted_links = NULL, automation_key = coalesce($2, automation_key), updated_at = now() WHERE id = $1',
    [c.id, key],
  );
  await recordHistory(db, { projectId: project.id, entityType: 'test_case', entityId: c.id, actor: ctx.actor, action: 'undeleted', changes: {} });
}

// ---- bulk changes to cases ----

export type BulkCaseAction = 'move' | 'copy' | 'update' | 'delete' | 'undelete';

/**
 * TestRail's case toolbar for many cases at once: move or copy them to a section,
 * change their type or priority, delete them or bring deleted ones back.
 * Copies are new cases (with new ids) in the target section, mapped to the same tickets.
 */
export async function bulkCases(
  db: Queryable, ctx: RequestContext, key: string,
  dto: { caseRefs: string[]; action: BulkCaseAction; feature?: string; type?: string; priority?: string },
  rules: { requireReview: boolean },
) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const cases = await caseRows(db, project, dto.caseRefs);
  const created: string[] = [];
  if (dto.action === 'move' || dto.action === 'copy') {
    if (dto.feature === undefined) throw new BadRequestException(`${dto.action} needs the section to ${dto.action} to`);
  }
  if (dto.action === 'update' && !dto.type && !dto.priority) throw new BadRequestException('say what to change: type or priority');
  const live = cases.filter((c) => !c.deleted_at);
  if (dto.action !== 'undelete' && live.length < cases.length) {
    throw new BadRequestException('deleted cases can only be restored; restore them first');
  }
  for (const c of cases) {
    const ref = formatRef('case', project.key, c.number);
    if (dto.action === 'move') {
      const feature = cleanFeature(dto.feature);
      await db.query('UPDATE test_cases SET feature = $2, updated_at = now() WHERE id = $1', [c.id, feature]);
      await recordHistory(db, { projectId: project.id, entityType: 'test_case', entityId: c.id, actor: ctx.actor, action: 'updated', changes: { feature } });
    } else if (dto.action === 'update') {
      await db.query(
        'UPDATE test_cases SET case_type = coalesce($2, case_type), priority = coalesce($3, priority), updated_at = now() WHERE id = $1',
        [c.id, dto.type ?? null, dto.priority ?? null],
      );
      await recordHistory(db, {
        projectId: project.id, entityType: 'test_case', entityId: c.id, actor: ctx.actor, action: 'updated',
        changes: { ...(dto.type ? { case_type: dto.type } : {}), ...(dto.priority ? { priority: dto.priority } : {}) },
      });
    } else if (dto.action === 'delete') {
      await deleteCase(db, ctx, project, c);
    } else if (dto.action === 'undelete') {
      await undeleteCase(db, ctx, project, c);
    } else if (dto.action === 'copy') {
      const { rows: counter } = await db.query(
        'UPDATE projects SET next_case_number = next_case_number + 1 WHERE id = $1 RETURNING next_case_number - 1 AS n',
        [project.id],
      );
      // A copy is a new case: no automation key (that belongs to one case), and under review it starts as a draft.
      const { rows } = await db.query(
        `INSERT INTO test_cases (project_id, number, title, preconditions, steps, tags, feature, template, case_type, priority,
           estimate_minutes, objective, steps_text, expected_text, status, created_by, data_table)
         SELECT project_id, $2, title, preconditions, steps, tags, $3, template, case_type, priority,
           estimate_minutes, objective, steps_text, expected_text, $4, $5, data_table
         FROM test_cases WHERE id = $1 RETURNING id, number`,
        [c.id, counter[0].n, cleanFeature(dto.feature), rules.requireReview ? 'draft' : 'approved', ctx.actor],
      );
      await db.query(
        `INSERT INTO case_items (test_case_id, work_item_id, mapped_by) SELECT $2, work_item_id, $3 FROM case_items WHERE test_case_id = $1`,
        [c.id, rows[0].id, ctx.actor],
      );
      const copy = formatRef('case', project.key, rows[0].number);
      created.push(copy);
      await recordHistory(db, { projectId: project.id, entityType: 'test_case', entityId: rows[0].id, actor: ctx.actor, action: 'created', changes: { copiedFrom: ref } });
    }
  }
  return { action: dto.action, cases: cases.length, created };
}

// ---- one case: its tests and results, defects and history ----

/** Every run a case has been in, with its status there, and the bugs it found: TestRail's "Tests & Results" and "Defects". */
export async function caseResults(db: Queryable, ctx: RequestContext, project: Project, c: any) {
  const { rows } = await db.query(
    `SELECT tr.number AS run_number, tr.name AS run_name, tr.source, tr.closed_by IS NOT NULL AS closed, rel.name AS milestone,
       r.status, s.name AS custom_name, s.color AS custom_color, r.message, r.recorded_by, r.recorded_at, r.duration_ms,
       u.name AS assignee, tp.number AS plan_number
     FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
     LEFT JOIN releases rel ON rel.id = tr.release_id LEFT JOIN users u ON u.id = r.assigned_to
     LEFT JOIN result_statuses s ON s.id = r.custom_status_id LEFT JOIN run_plans tp ON tp.id = tr.plan_id
     WHERE r.test_case_id = $1 ORDER BY coalesce(r.recorded_at, tr.created_at) DESC, tr.number DESC LIMIT 200`,
    [c.id],
  );
  const { rows: bugs } = await db.query(
    `SELECT w.number, w.title, w.status, w.severity, w.created_at, tr.number AS run_number
     FROM work_items w JOIN test_results r ON r.id = w.found_in_result_id JOIN test_runs tr ON tr.id = r.run_id
     WHERE r.test_case_id = $1 ORDER BY w.number DESC`,
    [c.id],
  );
  return {
    tests: rows.map((r) => ({
      run: formatRef('run', project.key, r.run_number), runName: r.run_name, source: r.source, closed: r.closed, milestone: r.milestone,
      plan: r.plan_number ? formatRef('plan', project.key, r.plan_number) : null,
      status: r.status, custom: r.custom_name ? { name: r.custom_name, color: r.custom_color } : null,
      message: r.message, by: r.status === 'untested' ? null : r.recorded_by, at: r.status === 'untested' ? null : r.recorded_at,
      durationMs: r.duration_ms, assignee: r.assignee,
    })),
    defects: bugs.map((b) => ({
      ref: formatRef('item', project.key, b.number), title: b.title, status: b.status, severity: b.severity, at: b.created_at,
      run: formatRef('run', project.key, b.run_number),
    })),
  };
}

/** Everything that happened to a case: edits, review, mapping, deletion, and each result recorded for it. */
export async function caseHistory(db: Queryable, project: Project, c: any) {
  const ref = formatRef('case', project.key, c.number);
  const { rows } = await db.query(
    `SELECT h.id, h.action, h.actor, h.at, h.changes, NULL::int AS run_number FROM history h
     WHERE h.entity_type = 'test_case' AND h.entity_id = $1
     UNION ALL
     SELECT h.id, h.action, h.actor, h.at, h.changes, tr.number FROM history h JOIN test_runs tr ON tr.id = h.entity_id
     WHERE h.entity_type = 'test_run' AND h.project_id = $2 AND h.action = 'result_recorded' AND h.changes->>'case' = $3
     ORDER BY at DESC, id DESC LIMIT 200`,
    [c.id, project.id, ref],
  );
  return rows.map((h) => ({
    action: h.action, by: h.actor, at: h.at, changes: h.changes,
    run: h.run_number ? formatRef('run', project.key, h.run_number) : null,
  }));
}

// ---- reports: TestRail's Cases and Results templates ----

const LATEST = (alias: string) => `(SELECT r.status FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
  WHERE r.test_case_id = ${alias}.id AND r.status <> 'untested' ORDER BY r.recorded_at DESC, tr.number DESC LIMIT 1)`;

/**
 * Results > Comparison for Cases: each case down the side, the chosen runs across the top
 * (the last five by default), and its status in each, so a regression stands out.
 */
export async function comparison(db: Queryable, ctx: RequestContext, key: string, runRefs?: string[]) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  let runIds: { id: string; number: number; name: string; created_at: string; source: string }[];
  if (runRefs?.length) {
    const numbers = runRefs.map((r) => {
      const p = parseRef('run', r);
      if (p.key !== project.key) throw new BadRequestException(`${r} is in another project`);
      return p.number;
    });
    ({ rows: runIds } = await db.query(
      'SELECT id, number, name, created_at, source FROM test_runs WHERE project_id = $1 AND number = ANY($2::int[]) ORDER BY created_at, number',
      [project.id, numbers],
    ));
  } else {
    ({ rows: runIds } = await db.query(
      `SELECT * FROM (SELECT id, number, name, created_at, source FROM test_runs WHERE project_id = $1
       ORDER BY created_at DESC, number DESC LIMIT 5) x ORDER BY created_at, number`,
      [project.id],
    ));
  }
  if (runRefs && runRefs.length > 12) throw new BadRequestException('compare up to 12 runs at a time');
  const ids = runIds.map((r) => r.id);
  const { rows } = await db.query(
    `SELECT t.number, t.title, t.feature, r.run_id, r.status, s.name AS custom, s.color AS custom_color
     FROM test_results r JOIN test_cases t ON t.id = r.test_case_id LEFT JOIN result_statuses s ON s.id = r.custom_status_id
     WHERE r.run_id = ANY($1) ORDER BY t.feature, t.number`,
    [ids],
  );
  type Cell = { status: string; custom: { name: string; color: string } | null };
  const cases = new Map<number, { ref: string; title: string; feature: string; results: Record<string, Cell> }>();
  const runRef = new Map(runIds.map((r) => [r.id, formatRef('run', project.key, r.number)]));
  for (const r of rows) {
    const row = cases.get(r.number) ?? { ref: formatRef('case', project.key, r.number), title: r.title, feature: r.feature, results: {} as Record<string, Cell> };
    row.results[runRef.get(r.run_id)!] = { status: r.status, custom: r.custom ? { name: r.custom, color: r.custom_color } : null };
    cases.set(r.number, row);
  }
  const list = [...cases.values()].map((c) => {
    const seen = runIds.map((r) => c.results[runRef.get(r.id)!]?.status).filter((s) => s && s !== 'untested');
    // Changed: passed in one run and failed in a later one, or the other way.
    const last = seen[seen.length - 1];
    const before = seen.slice(0, -1);
    return {
      ...c,
      trend: !last ? 'untested' : last === 'failed' && before.includes('passed') ? 'regressed'
        : last === 'passed' && before.includes('failed') ? 'fixed' : new Set(seen).size > 1 ? 'changed' : 'same',
    };
  });
  return {
    runs: runIds.map((r) => ({ ref: runRef.get(r.id)!, name: r.name, created_at: r.created_at, source: r.source })),
    cases: list,
    totals: {
      regressed: list.filter((c) => c.trend === 'regressed').length,
      fixed: list.filter((c) => c.trend === 'fixed').length,
      changed: list.filter((c) => c.trend === 'changed').length,
    },
  };
}

/** Cases > Property Distribution and Results > Property Distribution: counts by each field. */
export async function distribution(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const count = async (sql: string) => (await db.query(sql, [project.id])).rows as { value: string; count: number }[];
  const live = 'FROM test_cases t WHERE t.project_id = $1 AND t.deleted_at IS NULL';
  const [type, priority, status, section, automated, latest, assignee, customs] = await Promise.all([
    count(`SELECT t.case_type AS value, count(*)::int AS count ${live} GROUP BY 1 ORDER BY 2 DESC`),
    count(`SELECT t.priority AS value, count(*)::int AS count ${live} GROUP BY 1 ORDER BY 2 DESC`),
    count(`SELECT t.status AS value, count(*)::int AS count ${live} GROUP BY 1 ORDER BY 2 DESC`),
    count(`SELECT coalesce(nullif(split_part(t.feature, ' > ', 1), ''), '(No section)') AS value, count(*)::int AS count ${live} GROUP BY 1 ORDER BY 2 DESC`),
    count(`SELECT CASE WHEN t.automation_key IS NOT NULL THEN 'Automated' ELSE 'Manual' END AS value, count(*)::int AS count ${live} GROUP BY 1 ORDER BY 2 DESC`),
    count(`SELECT coalesce(${LATEST('t')}, 'untested') AS value, count(*)::int AS count ${live} GROUP BY 1 ORDER BY 2 DESC`),
    count(
      `SELECT coalesce(u.name, 'Unassigned') AS value, count(*)::int AS count
       FROM test_results r JOIN test_runs tr ON tr.id = r.run_id LEFT JOIN users u ON u.id = r.assigned_to
       WHERE tr.project_id = $1 AND ${OPEN} GROUP BY 1 ORDER BY 2 DESC`,
    ),
    count(
      `SELECT s.name AS value, count(r.id)::int AS count FROM result_statuses s
       LEFT JOIN test_results r ON r.custom_status_id = s.id WHERE s.project_id = $1 GROUP BY s.id ORDER BY s.position`,
    ),
  ]);
  return { cases: { type, priority, status, section, automated, latest }, results: { assignee, custom: customs } };
}

/** Cases > Activity Summary: per day, cases created and changed and results recorded, and who did it. */
export async function activity(db: Queryable, ctx: RequestContext, key: string, days = 14) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const n = Math.min(Math.max(Math.round(days) || 14, 1), 90);
  const { rows: perDay } = await db.query(
    `SELECT to_char(d, 'YYYY-MM-DD') AS day,
       count(h.id) FILTER (WHERE h.entity_type = 'test_case' AND h.action = 'created')::int AS created,
       count(h.id) FILTER (WHERE h.entity_type = 'test_case' AND h.action <> 'created')::int AS changed,
       count(h.id) FILTER (WHERE h.entity_type = 'test_run' AND h.action = 'result_recorded')::int AS results,
       count(h.id) FILTER (WHERE h.entity_type = 'test_run' AND h.action = 'result_recorded' AND h.changes->>'status' = 'failed')::int AS failed
     FROM generate_series(current_date - ($2::int - 1), current_date, interval '1 day') d
     LEFT JOIN history h ON h.project_id = $1 AND h.at::date = d::date AND h.entity_type IN ('test_case', 'test_run')
     GROUP BY d ORDER BY d`,
    [project.id, n],
  );
  const { rows: people } = await db.query(
    `SELECT h.actor,
       count(*) FILTER (WHERE h.entity_type = 'test_case' AND h.action = 'created')::int AS created,
       count(*) FILTER (WHERE h.entity_type = 'test_case' AND h.action <> 'created')::int AS changed,
       count(*) FILTER (WHERE h.entity_type = 'test_run' AND h.action = 'result_recorded')::int AS results,
       count(*) FILTER (WHERE h.entity_type = 'test_run' AND h.action = 'result_recorded' AND h.changes->>'status' = 'passed')::int AS passed,
       count(*) FILTER (WHERE h.entity_type = 'test_run' AND h.action = 'result_recorded' AND h.changes->>'status' = 'failed')::int AS failed
     FROM history h WHERE h.project_id = $1 AND h.at >= current_date - ($2::int - 1) AND h.entity_type IN ('test_case', 'test_run')
     GROUP BY h.actor ORDER BY count(*) DESC LIMIT 50`,
    [project.id, n],
  );
  const { rows: cases } = await db.query(
    `SELECT t.number, t.title, h.action, h.actor, h.at FROM history h JOIN test_cases t ON t.id = h.entity_id
     WHERE h.project_id = $1 AND h.entity_type = 'test_case' AND h.at >= current_date - ($2::int - 1)
     ORDER BY h.at DESC, h.id DESC LIMIT 50`,
    [project.id, n],
  );
  return {
    days: n, perDay, people: people.filter((p) => p.created + p.changed + p.results > 0),
    cases: cases.map((c) => ({ ref: formatRef('case', project.key, c.number), title: c.title, action: c.action, by: c.actor, at: c.at })),
  };
}

// ---- CSV export ----

export const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v);
  // Spreadsheet apps run cells that start with = + - @ as formulas, so those get a leading quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const csv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

/** The repository as a CSV TestRail can import: section, title, type, priority, steps and expected results. */
export async function casesCsv(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows } = await db.query(
    `SELECT t.*, coalesce(array_agg(p.key || '-' || w.number ORDER BY w.number) FILTER (WHERE w.id IS NOT NULL), '{}') AS refs
     FROM test_cases t LEFT JOIN case_items ci ON ci.test_case_id = t.id LEFT JOIN work_items w ON w.id = ci.work_item_id
     LEFT JOIN projects p ON p.id = w.project_id
     WHERE t.project_id = $1 AND t.deleted_at IS NULL GROUP BY t.id ORDER BY t.feature, t.number`,
    [project.id],
  );
  const steps = (r: any) =>
    r.template === 'text' ? r.steps_text : (r.steps as { action: string }[]).map((s, i) => `${i + 1}. ${s.action}`).join('\n');
  const expected = (r: any) =>
    r.template === 'text' ? r.expected_text
      : (r.steps as { expected?: string }[]).map((s, i) => (s.expected ? `${i + 1}. ${s.expected}` : '')).filter(Boolean).join('\n');
  const dataRows = (t: DataTable | null) => (t ? t.rows.map((_, i) => rowName(cellsOf(t, i))).join('\n') : '');
  return csv([
    ['ID', 'Title', 'Section', 'Type', 'Priority', 'Status', 'Estimate (minutes)', 'References', 'Automation key', 'Preconditions', 'Steps', 'Expected Result', 'Test data'],
    ...rows.map((r) => [
      formatRef('case', project.key, r.number), r.title, r.feature, r.case_type, r.priority, r.status, r.estimate_minutes,
      (r.refs as string[]).join(', '), r.automation_key, r.preconditions, steps(r), expected(r), dataRows(r.data_table),
    ]),
  ]);
}

/** A run's tests and their results as CSV, as TestRail's run export. */
export async function runCsv(db: Queryable, ctx: RequestContext, ref: string) {
  const { project, run } = await resolveRun(db, ctx, ref);
  const { rows } = await db.query(
    `SELECT t.number, t.title, t.feature, r.status, s.name AS custom, u.name AS assignee, r.message, r.recorded_by, r.recorded_at, r.duration_ms,
       (SELECT string_agg(p.key || '-' || w.number, ', ') FROM work_items w JOIN projects p ON p.id = w.project_id WHERE w.found_in_result_id = r.id) AS defects
     FROM test_results r JOIN test_cases t ON t.id = r.test_case_id LEFT JOIN users u ON u.id = r.assigned_to
     LEFT JOIN result_statuses s ON s.id = r.custom_status_id WHERE r.run_id = $1 ORDER BY t.feature, t.number`,
    [run.id],
  );
  return csv([
    ['Run', 'Case', 'Title', 'Section', 'Status', 'Assigned to', 'Comment', 'Tested by', 'Tested on', 'Elapsed (s)', 'Defects'],
    ...rows.map((r) => [
      formatRef('run', project.key, run.number), formatRef('case', project.key, r.number), r.title, r.feature,
      r.custom ?? r.status, r.assignee, r.message, r.status === 'untested' ? '' : r.recorded_by,
      r.status === 'untested' ? '' : new Date(r.recorded_at).toISOString(), r.duration_ms ? Math.round(r.duration_ms / 1000) : '', r.defects,
    ]),
  ]);
}
