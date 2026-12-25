import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import type { Queryable } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import type { CaseRules } from './authoring.js';
import { cleanData, overall, rowName, type Cells, type DataTable } from './case-data.js';
import { detach, expandShared, setProblem, setsIn, type CaseStep, type PlainStep } from './shared-steps.js';

/** What saves a team writing the same thing twice: steps shared between cases, and cases that repeat for each row of data. */

const MAX_STEPS = 200;

type Project = { id: string; key: string };

// ---- shared steps ----

/** Steps as they are saved on a case: every shared set written out as it reads now. */
export async function withShared(db: Queryable, projectId: string, steps: CaseStep[]): Promise<CaseStep[]> {
  const ids = setsIn(steps);
  if (!ids.length) return steps.map(({ part: _, ...s }) => s);
  // Locked, so a set changed at this moment can't leave this case with its old steps.
  const { rows } = await db.query('SELECT id, steps FROM shared_steps WHERE project_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR SHARE', [projectId, ids]);
  if (rows.length < ids.length) throw new BadRequestException('those shared steps are not in this project any more; add the steps again');
  const out = expandShared(steps, new Map(rows.map((r) => [r.id as string, r.steps as PlainStep[]])));
  if (out.length > MAX_STEPS) throw new BadRequestException(`a test case takes up to ${MAX_STEPS} steps`);
  return out;
}

const USES = `t.project_id = s.project_id AND t.steps @> jsonb_build_array(jsonb_build_object('shared', s.id))`;

export async function listShared(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows } = await db.query(
    `SELECT s.id, s.title, s.steps, s.created_by, s.updated_by, s.updated_at,
       (SELECT count(*)::int FROM test_cases t WHERE ${USES} AND t.deleted_at IS NULL) AS cases
     FROM shared_steps s WHERE s.project_id = $1 ORDER BY lower(s.title)`,
    [project.id],
  );
  return rows;
}

async function sharedOf(db: Queryable, project: Project, id: string) {
  const { rows } = await db.query('SELECT * FROM shared_steps WHERE id = $1 AND project_id = $2 FOR UPDATE', [id, project.id]);
  if (!rows[0]) throw new NotFoundException('shared steps not found');
  return rows[0] as { id: string; title: string; steps: PlainStep[] };
}

export async function casesUsing(db: Queryable, ctx: RequestContext, key: string, id: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows } = await db.query(
    `SELECT t.number, t.title, t.status FROM shared_steps s JOIN test_cases t ON ${USES}
     WHERE s.id = $1 AND s.project_id = $2 AND t.deleted_at IS NULL ORDER BY t.number`,
    [id, project.id],
  );
  return rows.map((r) => ({ ref: formatRef('case', project.key, r.number), title: r.title, status: r.status }));
}

/** Rewrites the steps of every case that uses a set. Deleted cases too, so a restored one isn't out of date. */
async function rewrite(
  db: Queryable, ctx: RequestContext, project: Project, id: string, change: (steps: CaseStep[]) => CaseStep[],
  note: Record<string, unknown>, redraft: boolean,
) {
  const { rows } = await db.query(
    `SELECT t.id, t.number, t.steps, t.status FROM shared_steps s JOIN test_cases t ON ${USES}
     WHERE s.id = $1 ORDER BY t.id FOR UPDATE OF t`,
    [id],
  );
  let drafts = 0;
  for (const c of rows) {
    const steps = change(c.steps);
    if (steps.length > MAX_STEPS) {
      throw new BadRequestException(`${formatRef('case', project.key, c.number)} would have ${steps.length} steps; a test case takes up to ${MAX_STEPS}`);
    }
    // What the case says has changed, so under review it needs approving again, as when it is edited by hand.
    const draft = redraft && (c.status === 'approved' || c.status === 'review');
    if (draft) drafts++;
    await db.query(
      `UPDATE test_cases SET steps = $2, updated_at = now(), status = CASE WHEN $3 THEN 'draft' ELSE status END,
         reviewed_by = CASE WHEN $3 THEN NULL ELSE reviewed_by END, reviewed_at = CASE WHEN $3 THEN NULL ELSE reviewed_at END
       WHERE id = $1`,
      [c.id, JSON.stringify(steps), draft],
    );
    await recordHistory(db, {
      projectId: project.id, entityType: 'test_case', entityId: c.id, actor: ctx.actor, action: 'updated',
      changes: { steps: steps.length, ...note, ...(draft ? { status: 'draft' } : {}) },
    });
  }
  return { cases: rows.length, drafts };
}

/** Adds a shared set, or changes one and every case that uses it. */
export async function saveShared(
  db: Queryable, ctx: RequestContext, key: string, dto: { title: string; steps: CaseStep[] }, rules: CaseRules, id?: string,
) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const title = dto.title.trim();
  const steps: PlainStep[] = dto.steps.map((s) => ({
    action: s.action.trim(), expected: s.expected?.trim() ?? '', ...(s.data?.trim() ? { data: s.data.trim() } : {}),
  }));
  const problem = setProblem(title, steps);
  if (problem) throw new BadRequestException(`These shared steps can't be saved yet: ${problem}.`);
  const old = id ? await sharedOf(db, project, id) : null;
  try {
    const { rows } = old
      ? await db.query('UPDATE shared_steps SET title = $2, steps = $3, updated_by = $4, updated_at = now() WHERE id = $1 RETURNING *', [
          old.id, title, JSON.stringify(steps), ctx.actor,
        ])
      : await db.query('INSERT INTO shared_steps (project_id, title, steps, created_by, updated_by) VALUES ($1, $2, $3, $4, $4) RETURNING *', [
          project.id, title, JSON.stringify(steps), ctx.actor,
        ]);
    const same = (a: PlainStep[], b: PlainStep[]) =>
      JSON.stringify(a.map((s) => [s.action, s.expected ?? '', s.data ?? ''])) === JSON.stringify(b.map((s) => [s.action, s.expected ?? '', s.data ?? '']));
    const updated = old && !same(old.steps, steps)
      ? await rewrite(db, ctx, project, old.id, (s) => expandShared(s, new Map([[old.id, steps]])), { shared: title }, rules.requireReview)
      : { cases: 0, drafts: 0 };
    return { ...rows[0], updated };
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new ConflictException(`there are already shared steps named "${title}"`);
    throw err;
  }
}

/** Removes a set. The cases that used it keep the steps, now their own; what they say hasn't changed, so approvals stay. */
export async function deleteShared(db: Queryable, ctx: RequestContext, key: string, id: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const set = await sharedOf(db, project, id);
  const { cases } = await rewrite(db, ctx, project, id, (s) => detach(s, id), { sharedRemoved: set.title }, false);
  await db.query('DELETE FROM shared_steps WHERE id = $1', [id]);
  return { id, cases };
}

// ---- test data ----

/** A case's test data ready to save, as JSON; null for none. */
export function dataOf(table: DataTable | null | undefined): string | null {
  try {
    const data = cleanData(table);
    return data && JSON.stringify(data);
  } catch (e) {
    throw new BadRequestException((e as Error).message);
  }
}

/** Gives each untested test in a run that has none yet a row for every row of its case's data. */
export async function addRows(db: Queryable, runId: string) {
  await db.query(
    `INSERT INTO test_result_rows (result_id, position, cells)
     SELECT r.id, d.n - 1, (SELECT jsonb_agg(jsonb_build_array(c.name, d.row -> (c.i - 1)::int) ORDER BY c.i)
                            FROM jsonb_array_elements(t.data_table -> 'columns') WITH ORDINALITY c(name, i))
     FROM test_results r JOIN test_cases t ON t.id = r.test_case_id
       CROSS JOIN LATERAL jsonb_array_elements(t.data_table -> 'rows') WITH ORDINALITY d(row, n)
     WHERE r.run_id = $1 AND r.status = 'untested' AND t.data_table IS NOT NULL
     ON CONFLICT DO NOTHING`,
    [runId],
  );
}

export async function resultRows(db: Queryable, resultId: string) {
  const { rows } = await db.query(
    'SELECT position, cells, status, message, recorded_by, recorded_at FROM test_result_rows WHERE result_id = $1 ORDER BY position', [resultId],
  );
  return rows as { position: number; cells: Cells; status: string; message: string | null; recorded_by: string | null; recorded_at: string | null }[];
}

/** The same status on every row, when someone gives the whole test one result. */
export async function setRows(db: Queryable, resultId: string, status: string, actor: string) {
  await db.query('UPDATE test_result_rows SET status = $2, message = NULL, recorded_by = $3, recorded_at = now() WHERE result_id = $1', [resultId, status, actor]);
}

export async function recordRow(
  db: Queryable, ctx: RequestContext, project: Project, runId: string, testCase: { id: string; number: number }, position: number,
  dto: { status: string; message?: string },
) {
  const caseRef = formatRef('case', project.key, testCase.number);
  // Locked, so two testers on two rows both count.
  const { rows: found } = await db.query(
    `SELECT r.id, t.closed_by FROM test_results r JOIN test_runs t ON t.id = r.run_id WHERE r.run_id = $1 AND r.test_case_id = $2 FOR UPDATE OF r`,
    [runId, testCase.id],
  );
  if (!found[0]) throw new NotFoundException(`${caseRef} is not in this run`);
  if (found[0].closed_by) throw new ConflictException(`this run was closed by ${found[0].closed_by}; its results can't change`);
  const resultId = found[0].id as string;
  const { rowCount } = await db.query(
    'UPDATE test_result_rows SET status = $3, message = $4, recorded_by = $5, recorded_at = now() WHERE result_id = $1 AND position = $2',
    [resultId, position, dto.status, dto.message?.trim() || null, ctx.actor],
  );
  if (!rowCount) throw new NotFoundException(`${caseRef} has no row ${position} of test data in this run`);
  const rows = await resultRows(db, resultId);
  const { status, message } = overall(rows);
  await db.query(
    `UPDATE test_results SET status = $2, message = $3, custom_status_id = NULL, recorded_by = $4, recorded_at = now() WHERE id = $1`,
    [resultId, status, message, ctx.actor],
  );
  await recordHistory(db, {
    projectId: project.id, entityType: 'test_run', entityId: runId, actor: ctx.actor, action: 'result_recorded',
    changes: { case: caseRef, status: dto.status, message: dto.message?.trim() || null, row: rowName(rows.find((r) => r.position === position)!.cells) },
  });
  return { resultId, status, message };
}
