import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { BrowserService } from './browser.service.js';
import { choose, nameAgain } from './rerun.js';

/** Runs tests of an automated run again the way they ran: same address, environment and sign-in, or the same tests in the code. */
@Injectable()
export class RerunService {
  constructor(
    private readonly db: DbService,
    private readonly browser: BrowserService,
  ) {}

  async start(ctx: RequestContext, ref: string, caseRefs?: string[]): Promise<{ run: string; tests: number }> {
    const { key, number } = parseRef('run', ref);
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows: runs } = await this.db.query(
      `SELECT r.id, r.name, r.source, r.base_url, r.environment_id, r.heal, f.number AS first_number
       FROM test_runs r LEFT JOIN test_cases f ON f.id = r.first_case_id WHERE r.project_id = $1 AND r.number = $2`, [project.id, number]);
    const run = runs[0];
    if (!run) throw new NotFoundException(`${ref} not found`);
    if (run.source !== 'browser') throw new BadRequestException(`${ref} was not run by a runner, so a runner can't run it again`);
    const { rows } = await this.db.query(
      `SELECT c.number, r.test_case_id, r.status, c.deleted_at IS NOT NULL AS deleted, j.code_project_id,
              j.code IS NOT NULL AS code, coalesce(jsonb_path_exists(j.plan, '$[*].rewritten'), false) AS rewritten,
              (SELECT max(n.number) FROM browser_jobs w JOIN test_runs n ON n.id = w.run_id
               WHERE n.rerun_of = $1 AND w.test_case_id = r.test_case_id AND w.status <> 'done') AS waiting
       FROM test_results r JOIN test_cases c ON c.id = r.test_case_id
       LEFT JOIN browser_jobs j ON j.run_id = r.run_id AND j.test_case_id = r.test_case_id
       WHERE r.run_id = $1 ORDER BY c.number`, [run.id]);
    const caseRef = (n: number) => formatRef('case', project.key, n);
    const chosen = choose(rows.map((r) => ({
      ref: caseRef(r.number), status: r.status, deleted: r.deleted, waitingIn: r.waiting ? formatRef('run', project.key, r.waiting) : null,
    })), caseRefs);
    if ('error' in chosen) throw new ConflictException(chosen.error);
    const again = rows.filter((r) => chosen.refs.includes(caseRef(r.number)));
    const name = nameAgain(run.name);

    if (again.some((r) => r.code)) {
      const gone = again.find((r) => !r.code_project_id);
      if (gone) throw new ConflictException(`the git project of ${caseRef(gone.number)} was taken out of this project, so it can't run again`);
      return { run: await this.sameCode(ctx, project, run.id, name, again.map((r) => r.test_case_id)), tests: again.length };
    }

    // A model reads steps again only when it did so the time before.
    const started = await this.browser.start(
      ctx, project.key, { name, baseUrl: run.base_url, environmentId: run.environment_id ?? undefined, heal: run.heal, caseRefs: chosen.refs },
      false, again.some((r) => r.rewritten), { firstCaseRef: run.first_number ? caseRef(run.first_number) : undefined, rerunOf: run.id });
    return { run: started.run!, tests: again.length };
  }

  /** The same tests of someone's own code. Their runner looks each up in the code as it is now. */
  private sameCode(ctx: RequestContext, project: { id: string; key: string }, from: string, name: string, caseIds: string[]) {
    return this.db.tx(async (tx) => {
      const { rows: counter } = await tx.query('UPDATE projects SET next_run_number = next_run_number + 1 WHERE id = $1 RETURNING next_run_number - 1 AS n', [project.id]);
      const { rows } = await tx.query(
        `INSERT INTO test_runs (project_id, number, name, source, created_by, rerun_of) VALUES ($1, $2, $3, 'browser', $4, $5) RETURNING id, number`,
        [project.id, counter[0].n, name, ctx.actor, from]);
      await tx.query('INSERT INTO test_results (run_id, test_case_id) SELECT $1, unnest($2::uuid[])', [rows[0].id, caseIds]);
      await tx.query(
        `INSERT INTO browser_jobs (workspace_id, run_id, test_case_id, plan, code_project_id, code)
         SELECT $1, $2, test_case_id, '[]', code_project_id, code FROM browser_jobs WHERE run_id = $3 AND test_case_id = ANY($4) ORDER BY created_at`,
        [ctx.workspaceId, rows[0].id, from, caseIds]);
      const ref = formatRef('run', project.key, rows[0].number);
      await recordHistory(tx, { projectId: project.id, entityType: 'test_run', entityId: rows[0].id, actor: ctx.actor, action: 'created', changes: { name, queued: caseIds.length } });
      return ref;
    });
  }
}
