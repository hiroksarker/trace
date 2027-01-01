import { Injectable, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { formatRef, parseRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { type Evidence, fixPrompt, whyItFailed } from './failures.js';

interface Past {
  test_case_id: string;
  status: 'passed' | 'failed';
  number: number;
}

/** Reads a finished or running browser run: what failed, why, and what is different from the time before. */
@Injectable()
export class FailuresService {
  constructor(private readonly db: DbService) {}

  async ofRun(ctx: RequestContext, ref: string) {
    const { key, number } = parseRef('run', ref);
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows: runs } = await this.db.query(
      'SELECT id, number, name, base_url, created_at FROM test_runs WHERE project_id = $1 AND number = $2', [project.id, number]);
    if (!runs[0]) throw new NotFoundException(`${ref} not found`);
    const run = runs[0];
    const { rows: results } = await this.db.query(
      `SELECT r.id, r.test_case_id, r.status, r.message, r.evidence, c.number, c.title, v.result_id IS NOT NULL AS video
       FROM test_results r JOIN test_cases c ON c.id = r.test_case_id LEFT JOIN result_videos v ON v.result_id = r.id
       WHERE r.run_id = $1 ORDER BY c.number`, [run.id]);
    // The last ten times each test ran in a browser against the same app, newest first.
    const { rows: past } = await this.db.query<Past>(
      `SELECT test_case_id, status, number FROM (
         SELECT r.test_case_id, r.status, tr.number,
           row_number() OVER (PARTITION BY r.test_case_id ORDER BY tr.created_at DESC, tr.number DESC) AS n
         FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
         WHERE r.test_case_id = ANY($1) AND tr.source = 'browser' AND tr.base_url IS NOT DISTINCT FROM $2
           AND (tr.created_at, tr.number) < ($3::timestamptz, $4::int) AND r.status IN ('passed', 'failed')
       ) x WHERE n <= 10 ORDER BY test_case_id, n`,
      [results.map((r) => r.test_case_id), run.base_url, run.created_at, run.number]);
    const before = new Map<string, Past[]>();
    for (const p of past) before.set(p.test_case_id, [...(before.get(p.test_case_id) ?? []), p]);
    // Where each test ran again from this run, the newest time.
    const { rows: later } = await this.db.query<{ test_case_id: string; status: string; number: number }>(
      `SELECT DISTINCT ON (r.test_case_id) r.test_case_id, r.status, tr.number FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
       WHERE tr.rerun_of = $1 AND tr.source = 'browser' ORDER BY r.test_case_id, tr.number DESC`, [run.id]);
    const again = new Map(later.map((l) => [l.test_case_id, { run: formatRef('run', project.key, l.number), status: l.status }]));
    const caseRef = (n: number) => formatRef('case', project.key, n);

    const failed = results.filter((r) => r.status === 'failed').map((r) => {
      const history = before.get(r.test_case_id) ?? [];
      const evidence = (r.evidence ?? []) as Evidence[];
      const passed = history.find((h) => h.status === 'passed');
      const fact = {
        caseRef: caseRef(r.number), title: r.title as string, message: r.message as string | null, evidence,
        lastPassed: passed ? formatRef('run', project.key, passed.number) : null,
        ...whyItFailed({ resultId: r.id, caseRef: caseRef(r.number), title: r.title, message: r.message, storyRef: null, history: history.map((h) => h.status) }, evidence),
      };
      // How many times in a row, this one included.
      const streak = history.findIndex((h) => h.status === 'passed');
      return { fact, again: again.get(r.test_case_id) ?? null, change: !history.length ? 'first' as const : history[0].status === 'passed' ? 'new' as const : 'still' as const, times: (streak < 0 ? history.length : streak) + 1 };
    });
    const head = { ref: formatRef('run', project.key, run.number), name: run.name as string, baseUrl: run.base_url as string | null };
    return {
      run: head.ref,
      failures: failed.map(({ fact: { evidence: _, message: __, ...f }, ...rest }, i) => ({ ...f, ...rest, prompt: fixPrompt(head, [failed[i].fact]) })),
      /** Passes now, and failed the time before. */
      fixed: results.filter((r) => r.status === 'passed' && before.get(r.test_case_id)?.[0].status === 'failed').map((r) => ({ caseRef: caseRef(r.number), title: r.title as string })),
      videos: Object.fromEntries(results.filter((r) => r.video).map((r) => [caseRef(r.number), r.id as string])),
      prompt: failed.length ? fixPrompt(head, failed.map((f) => f.fact)) : null,
    };
  }
}
