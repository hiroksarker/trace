import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import type { PickTestsDto } from './picks.dto.js';
import { rankTests, type Candidate, type Evidence } from './score.js';

/** Normalises a path from git or a CI tool: forward slashes, no leading ./ */
export const cleanPath = (p: string) => p.trim().replace(/\\/g, '/').replace(/^\.\//, '');

@Injectable()
export class PicksService {
  constructor(private readonly db: DbService) {}

  /** Stores the files a commit changed, so later picks can learn from it. */
  async recordCommit(workspaceId: string, sha: string, files: string[]) {
    const paths = [...new Set(files.map(cleanPath).filter(Boolean))].slice(0, 2000);
    if (!sha || !paths.length) return 0;
    const { rowCount } = await this.db.query(
      `INSERT INTO commit_files (workspace_id, sha, path)
       SELECT $1, $2, unnest($3::text[]) ON CONFLICT DO NOTHING`,
      [workspaceId, sha.toLowerCase(), paths],
    );
    return rowCount ?? 0;
  }

  /** Ranks the project's test cases for a change to `files`. */
  async pick(ctx: RequestContext, key: string, dto: PickTestsDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const files = [...new Set(dto.files.map(cleanPath).filter(Boolean))];
    if (dto.commit) await this.recordCommit(ctx.workspaceId, dto.commit, files);

    const { rows: caseRows } = await this.db.query(
      `SELECT t.id, t.number, t.title, t.automation_key,
         coalesce(json_agg(DISTINCT jsonb_build_object('number', w.number, 'title', w.title))
           FILTER (WHERE w.id IS NOT NULL), '[]') AS stories
       FROM test_cases t
       LEFT JOIN criterion_coverage cc ON cc.test_case_id = t.id
       LEFT JOIN acceptance_criteria c ON c.id = cc.criterion_id
       LEFT JOIN work_items w ON w.id = c.work_item_id
       WHERE t.project_id = $1 AND t.deleted_at IS NULL GROUP BY t.id ORDER BY t.number`,
      [project.id],
    );
    const cases: Candidate[] = caseRows.map((r) => ({
      id: r.id,
      ref: formatRef('case', project.key, r.number),
      title: r.title,
      automationKey: r.automation_key,
      stories: r.stories.map((s: { number: number; title: string }) => ({
        ref: formatRef('item', project.key, s.number),
        title: s.title,
      })),
    }));

    // Past commits (not this one) that touched a changed file.
    const thisCommit = dto.commit?.toLowerCase() ?? '';
    const [coChanged, failedAfter, recent] = await Promise.all([
      this.db.query(
        `SELECT cc.test_case_id, f.path, w.number, count(DISTINCT f.sha)::int AS commits
         FROM commit_files f
         JOIN item_links l ON l.kind = 'commit' AND lower(l.external_id) = f.sha
         JOIN work_items w ON w.id = l.work_item_id AND w.project_id = $2
         JOIN acceptance_criteria c ON c.work_item_id = w.id
         JOIN criterion_coverage cc ON cc.criterion_id = c.id
         WHERE f.workspace_id = $1 AND f.path = ANY($3) AND f.sha <> $4
         GROUP BY cc.test_case_id, f.path, w.number`,
        [ctx.workspaceId, project.id, files, thisCommit],
      ),
      this.db.query(
        `SELECT r.test_case_id, f.path, count(*)::int AS failures
         FROM commit_files f
         JOIN test_runs tr ON tr.project_id = $2 AND lower(tr.commit_sha) = f.sha
         JOIN test_results r ON r.run_id = tr.id AND r.status = 'failed'
         WHERE f.workspace_id = $1 AND f.path = ANY($3) AND f.sha <> $4
         GROUP BY r.test_case_id, f.path`,
        [ctx.workspaceId, project.id, files, thisCommit],
      ),
      this.db.query(
        `SELECT DISTINCT r.test_case_id FROM test_results r
         WHERE r.status = 'failed' AND r.run_id IN (
           SELECT id FROM test_runs WHERE project_id = $1 ORDER BY created_at DESC LIMIT 3)`,
        [project.id],
      ),
    ]);

    const evidence: Evidence = { coChanged: new Map(), failedAfter: new Map(), recentlyFailing: new Set() };
    for (const r of coChanged.rows) {
      const list = evidence.coChanged.get(r.test_case_id) ?? [];
      list.push({ file: r.path, story: formatRef('item', project.key, r.number), commits: r.commits });
      evidence.coChanged.set(r.test_case_id, list);
    }
    for (const r of failedAfter.rows) {
      const list = evidence.failedAfter.get(r.test_case_id) ?? [];
      list.push({ file: r.path, failures: r.failures });
      evidence.failedAfter.set(r.test_case_id, list);
    }
    for (const r of recent.rows) evidence.recentlyFailing.add(r.test_case_id);

    const { picks, unmatchedFiles } = rankTests(files, cases, evidence, dto.limit ?? 50);
    return { project: project.key, files: files.length, totalCases: cases.length, picks, unmatchedFiles };
  }
}
