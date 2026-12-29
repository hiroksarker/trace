import { BadRequestException, NotFoundException } from '@nestjs/common';
import { parseRef } from '../common/refs.js';
import type { Queryable } from '../db/db.service.js';
import { stepsForEveryRow } from '../testing/case-data.js';
import type { Variable } from './environments.js';
import { type CaseStep, nameThem, type Plan, planCase, variablesNeeded } from './steps.js';

/** A case a runner follows before the real work, such as signing in. With test data, only its first row counts. */
export async function firstSteps(
  db: Queryable, project: { id: string; key: string }, ref: string, environment: { variables: Variable[] } | null,
): Promise<{ id: string; steps: CaseStep[]; plan: Plan['steps'] }> {
  const { key, number } = parseRef('case', ref);
  const { rows } = await db.query('SELECT id, steps, data_table FROM test_cases WHERE project_id = $1 AND number = $2 AND deleted_at IS NULL', [project.id, number]);
  if (key !== project.key || !rows[0]) throw new NotFoundException(`${ref} not found`);
  const steps = stepsForEveryRow(rows[0].steps, rows[0].data_table && { ...rows[0].data_table, rows: rows[0].data_table.rows.slice(0, 1) }) as CaseStep[];
  const plan = planCase(steps);
  if (!steps.length || plan.problems.length) {
    throw new BadRequestException(`a runner can't follow ${ref}: ${plan.problems[0] ? `step ${plan.problems[0].index}: ${plan.problems[0].reason}` : 'it has no steps'}`);
  }
  const missing = variablesNeeded(plan.steps).filter((v) => !environment?.variables.some((x) => x.name === v));
  if (missing.length) throw new BadRequestException(`${ref} uses ${nameThem(missing)}, which the environment doesn't have`);
  return { id: rows[0].id, steps, plan: plan.steps };
}
