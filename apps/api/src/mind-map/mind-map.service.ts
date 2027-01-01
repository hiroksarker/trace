import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';

@Injectable()
export class MindMapService {
  constructor(private readonly db: DbService) {}

  /** What each case's newest result was, in the same order of time as a ticket's tests. */
  async latest(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query<{ number: number; status: string }>(
      `SELECT DISTINCT ON (t.id) t.number, r.status
       FROM test_cases t
       JOIN test_results r ON r.test_case_id = t.id AND r.status <> 'untested'
       JOIN test_runs tr ON tr.id = r.run_id
       WHERE t.project_id = $1 AND t.deleted_at IS NULL
       ORDER BY t.id, coalesce(r.recorded_at, tr.created_at) DESC, tr.number DESC`,
      [project.id],
    );
    return rows.map((r) => ({ ref: formatRef('case', project.key, r.number), status: r.status }));
  }
}
