import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { formatRef, parseRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { BrowserService } from './browser.service.js';
import { buildMap, type Move } from './run-map.js';
import type { BrowserAction } from './steps.js';

/** Pages of one run that get a picture; the others show on the map without one. */
const MOST_PAGES = 60;
const API = new Set<BrowserAction['do']>(['request', 'header', 'status', 'json', 'body', 'notBody', 'faster', 'save']);

export interface ReportedMove {
  seq: number;
  step: number;
  kind: Move['kind'];
  page: string;
  target?: string;
  box?: number[];
}

/** Which pages the tests of a browser run went to and what they did there, also while they run. */
@Injectable()
export class RunMapService {
  constructor(
    private readonly db: DbService,
    private readonly browser: BrowserService,
  ) {}

  async addMoves(ctx: RequestContext, job: string, moves: ReportedMove[]) {
    const { result_id } = await this.browser.runningJob(ctx, job);
    const rows = moves.map((m) => ({ seq: m.seq, step: m.step, kind: m.kind, path: m.page, target: m.target ?? null, box: m.box ?? null }));
    await this.db.query(
      `INSERT INTO result_moves (result_id, seq, step, kind, path, target, box)
       SELECT $1, m.* FROM jsonb_to_recordset($2::jsonb) AS m(seq int, step int, kind text, path text, target text, box real[])
       ON CONFLICT DO NOTHING`,
      [result_id, JSON.stringify(rows)],
    );
    return { kept: rows.length };
  }

  async addPage(ctx: RequestContext, job: string, path: string | undefined, data: Buffer) {
    const { run_id } = await this.browser.runningJob(ctx, job);
    if (!path || path.length > 300) throw new BadRequestException('give the path of the page, up to 300 characters');
    if (!Buffer.isBuffer(data) || data[0] !== 0xff || data[1] !== 0xd8) throw new BadRequestException('send the picture as a JPEG');
    await this.db.query(
      `INSERT INTO run_pages (run_id, path, data) SELECT $1, $2, $3
       WHERE (SELECT count(*) FROM run_pages WHERE run_id = $1) < $4 ON CONFLICT DO NOTHING`,
      [run_id, path, data, MOST_PAGES],
    );
    return { ok: true };
  }

  /** What a running test shows right now. Only the newest picture is kept. */
  async addScreen(ctx: RequestContext, job: string, data: Buffer) {
    const { result_id } = await this.browser.runningJob(ctx, job);
    if (!Buffer.isBuffer(data) || data[0] !== 0xff || data[1] !== 0xd8) throw new BadRequestException('send the picture as a JPEG');
    await this.db.query(
      `INSERT INTO live_screens AS l (result_id, data) VALUES ($1, $2)
       ON CONFLICT (result_id) DO UPDATE SET data = excluded.data, seq = l.seq + 1, at = now()`, [result_id, data]);
    return { ok: true };
  }

  async screen(ctx: RequestContext, id: string) {
    const { rows } = await this.db.query<{ data: Buffer }>(
      `SELECT l.data FROM live_screens l JOIN test_results t ON t.id = l.result_id JOIN test_runs r ON r.id = t.run_id JOIN projects p ON p.id = r.project_id
       WHERE l.result_id = $1 AND p.workspace_id = $2 AND 'browse' = ANY(project_permissions(p.id, $3))`, [id, ctx.workspaceId, ctx.userId]);
    if (!rows[0]) throw new NotFoundException('this test is not running');
    return rows[0].data;
  }

  async page(ctx: RequestContext, id: string) {
    const { rows } = await this.db.query<{ data: Buffer }>(
      `SELECT g.data FROM run_pages g JOIN test_runs r ON r.id = g.run_id JOIN projects p ON p.id = r.project_id
       WHERE g.id = $1 AND p.workspace_id = $2 AND 'browse' = ANY(project_permissions(p.id, $3))`,
      [id, ctx.workspaceId, ctx.userId],
    );
    if (!rows[0]) throw new NotFoundException('picture not found');
    return rows[0].data;
  }

  async ofRun(ctx: RequestContext, ref: string) {
    const { key, number } = parseRef('run', ref);
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows: runs } = await this.db.query(
      `SELECT r.id, r.number, r.completed_at IS NOT NULL AS finished,
              (extract(epoch FROM coalesce(r.completed_at, now()) - (SELECT min(j.claimed_at) FROM browser_jobs j WHERE j.run_id = r.id)) * 1000)::float8 AS took
       FROM test_runs r WHERE r.project_id = $1 AND r.number = $2`, [project.id, number]);
    if (!runs[0]) throw new NotFoundException(`${ref} not found`);
    const run = runs[0];
    const [{ rows: tests }, { rows: moves }, { rows: pictures }] = await Promise.all([
      this.db.query(
        `SELECT r.id, r.status, c.number, c.title, c.feature, j.status AS job, j.plan, j.code->>'tool' AS tool, l.seq AS live,
                EXISTS (SELECT 1 FROM result_videos v WHERE v.result_id = r.id) AS filmed,
                coalesce(r.duration_ms, CASE WHEN j.status = 'running' THEN (extract(epoch FROM now() - j.claimed_at) * 1000)::int END) AS took,
                (SELECT s.id FROM result_shots s WHERE s.result_id = r.id ORDER BY s.created_at DESC LIMIT 1) AS shot
         FROM test_results r JOIN test_cases c ON c.id = r.test_case_id
         LEFT JOIN browser_jobs j ON j.run_id = r.run_id AND j.test_case_id = r.test_case_id
         LEFT JOIN live_screens l ON l.result_id = r.id
         WHERE r.run_id = $1 ORDER BY c.feature, c.number`, [run.id]),
      this.db.query(
        `SELECT m.result_id, m.step, m.kind, m.path, m.target, m.box FROM result_moves m JOIN test_results r ON r.id = m.result_id
         WHERE r.run_id = $1 ORDER BY m.result_id, m.seq`, [run.id]),
      this.db.query<{ id: string; path: string }>('SELECT id, path FROM run_pages WHERE run_id = $1', [run.id]),
    ]);
    const did = new Map<string, Move[]>();
    for (const { result_id, ...m } of moves) did.set(result_id, [...(did.get(result_id) ?? []), m as Move]);
    const map = buildMap(
      tests.map((t) => {
        const plan = (t.plan ?? []) as { index: number; action: string; expected: string; actions: BrowserAction[] }[];
        const running = t.job === 'running';
        return {
          caseRef: formatRef('case', project.key, t.number), title: t.title, feature: t.feature ?? '',
          status: t.job === 'queued' ? 'waiting' : t.job === 'running' ? 'running' : t.status,
          steps: plan.length, tool: t.tool as string | null, web: t.tool ? t.tool === 'playwright' : plan.some((s) => s.actions.some((a) => !API.has(a.do))), shot: t.shot,
          id: t.id, live: running ? (t.live as number | null) : null, filmed: t.filmed, tookMs: t.took,
          // The words of its steps, for who watches it; a finished test has them in its result.
          doing: running ? plan.map((s) => ({ step: s.index, text: s.action || s.expected })) : null,
          moves: did.get(t.id) ?? [],
        };
      }),
      new Map(pictures.map((p) => [p.path, p.id])),
    );
    return { run: formatRef('run', project.key, run.number), finished: run.finished as boolean, tookMs: Math.max(0, Math.round(run.took ?? 0)), ...map };
  }
}
