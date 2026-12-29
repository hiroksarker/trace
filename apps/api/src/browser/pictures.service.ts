import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { BrowserService } from './browser.service.js';

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Reads "x,y,width,height;..." as a runner sends it; leaves out what isn't a box. */
export function readAreas(text: string): Area[] {
  return text.split(';').slice(0, 20).flatMap((part) => {
    const n = part.split(',').map(Number);
    if (n.length !== 4 || n.some((v) => !Number.isInteger(v) || v < 0 || v > 100_000) || !n[2] || !n[3]) return [];
    return [{ x: n[0], y: n[1], width: n[2], height: n[3] }];
  });
}

const ROW = `t.id, c.number, c.title, t.name, t.status, t.changed, t.areas, t.step, t.seen_at AS "seenAt",
  t.approved_hash AS "approvedVersion", t.approved_from AS "approvedFrom", t.approved_by AS "approvedBy", t.approved_at AS "approvedAt",
  t.latest_hash AS "latestVersion", t.latest_from AS "latestFrom", r.number AS run`;
const FROM = 'FROM test_pictures t JOIN test_cases c ON c.id = t.test_case_id LEFT JOIN test_runs r ON r.id = t.run_id';

/** How pages should look: the pictures people approved, and what runners saw instead. */
@Injectable()
export class PicturesService {
  constructor(
    private readonly db: DbService,
    private readonly browser: BrowserService,
  ) {}

  private view = (key: string, { number, run, ...p }: Record<string, unknown>) => ({
    ...p, caseRef: formatRef('case', key, number as number), runRef: run ? formatRef('run', key, run as number) : null,
  });

  private nameOf(name: string | undefined): string {
    const n = name?.trim();
    if (!n || n.length > 300) throw new BadRequestException('give the picture a name of up to 300 characters');
    return n;
  }

  // ---- for runners ----

  async approved(ctx: RequestContext, jobId: string, name: string | undefined): Promise<Buffer | null> {
    const job = await this.browser.runningJob(ctx, jobId);
    const { rows } = await this.db.query<{ approved: Buffer | null }>('SELECT approved FROM test_pictures WHERE test_case_id = $1 AND name = $2', [job.test_case_id, this.nameOf(name)]);
    return rows[0]?.approved ?? null;
  }

  /** The page still matches, so a difference that was waiting is over. */
  async same(ctx: RequestContext, jobId: string, step: number, name: string | undefined) {
    const job = await this.browser.runningJob(ctx, jobId);
    const { rows } = await this.db.query<{ id: string }>(
      `UPDATE test_pictures SET status = 'same', latest = NULL, latest_hash = NULL, latest_from = NULL, changed = 0, areas = '[]', run_id = $3, step = $4, seen_at = now()
       WHERE test_case_id = $1 AND name = $2 AND approved IS NOT NULL RETURNING id`, [job.test_case_id, this.nameOf(name), job.run_id, step]);
    if (!rows[0]) throw new NotFoundException('nobody has approved a picture with that name');
    return rows[0];
  }

  /** A page without an approved picture, or one that looks different from it. A picture a person already called a bug stays one. */
  async keep(ctx: RequestContext, jobId: string, step: number, data: Buffer, q: { name?: string; changed?: string; areas?: string; runner?: string }) {
    const job = await this.browser.runningJob(ctx, jobId);
    if (!Buffer.isBuffer(data) || !data.subarray(0, 8).equals(PNG)) throw new BadRequestException('send the picture as a PNG');
    const changed = Number(q.changed ?? 0);
    if (!(changed >= 0 && changed <= 1)) throw new BadRequestException('changed is a share from 0 to 1');
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 32);
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO test_pictures AS t (project_id, test_case_id, name, latest, latest_hash, latest_from, changed, areas, run_id, step)
       SELECT c.project_id, c.id, $2, $3, $4, $5, $6, $7, $8, $9 FROM test_cases c WHERE c.id = $1
       ON CONFLICT (test_case_id, name) DO UPDATE SET
         status = CASE WHEN t.approved IS NULL THEN 'new' WHEN t.status = 'bug' AND t.latest_hash = excluded.latest_hash THEN 'bug' ELSE 'changed' END,
         latest = excluded.latest, latest_hash = excluded.latest_hash, latest_from = excluded.latest_from, changed = excluded.changed, areas = excluded.areas,
         run_id = excluded.run_id, step = excluded.step, seen_at = now()
       RETURNING id`,
      [job.test_case_id, this.nameOf(q.name), data, hash, q.runner?.slice(0, 100) ?? null, changed, JSON.stringify(readAreas(q.areas ?? '')), job.run_id, step]);
    return rows[0];
  }

  // ---- for people ----

  async list(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT ${ROW} ${FROM} WHERE t.project_id = $1 AND c.deleted_at IS NULL
       ORDER BY array_position(ARRAY['changed', 'new', 'bug', 'same'], t.status), t.seen_at DESC LIMIT 500`, [project.id]);
    return rows.map((r) => this.view(project.key, r));
  }

  async one(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(`SELECT ${ROW} ${FROM} WHERE t.project_id = $1 AND t.id = $2`, [project.id, id]);
    if (!rows[0]) throw new NotFoundException('that picture is not in this project any more');
    return this.view(project.key, rows[0]);
  }

  async image(ctx: RequestContext, key: string, id: string, which: 'approved' | 'latest'): Promise<Buffer> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query<{ data: Buffer | null }>(`SELECT ${which === 'approved' ? 'approved' : 'latest'} AS data FROM test_pictures WHERE project_id = $1 AND id = $2`, [project.id, id]);
    if (!rows[0]?.data) throw new NotFoundException('there is no such picture');
    return rows[0].data;
  }

  /** The newest picture becomes the one to match, or stays wrong. `version` is the one the person looked at. */
  async decide(ctx: RequestContext, key: string, id: string, version: string, approve: boolean) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query<{ name: string; number: number }>(
        approve
          ? `UPDATE test_pictures t SET status = 'same', approved = latest, approved_hash = latest_hash, approved_from = latest_from, approved_by = $4, approved_at = now(),
               latest = NULL, latest_hash = NULL, latest_from = NULL, changed = 0, areas = '[]'
             FROM test_cases c WHERE t.project_id = $1 AND t.id = $2 AND t.latest_hash = $3 AND c.id = t.test_case_id RETURNING t.name, c.number`
          : `UPDATE test_pictures t SET status = 'bug' FROM test_cases c
             WHERE t.project_id = $1 AND t.id = $2 AND t.latest_hash = $3 AND t.approved IS NOT NULL AND $4::text IS NOT NULL AND c.id = t.test_case_id RETURNING t.name, c.number`,
        [project.id, id, version, ctx.actor]);
      if (!rows[0]) throw new ConflictException('a newer picture came in, or someone already decided; look again');
      await recordHistory(tx, {
        projectId: project.id, entityType: 'test_picture', entityId: id, actor: ctx.actor, action: approve ? 'approved' : 'marked_bug',
        changes: { case: formatRef('case', project.key, rows[0].number), name: rows[0].name },
      });
    });
    return this.one(ctx, key, id);
  }

  /** Forgets a picture; the next run brings a new one to approve. */
  async remove(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query<{ name: string }>('DELETE FROM test_pictures WHERE project_id = $1 AND id = $2 RETURNING name', [project.id, id]);
      if (!rows[0]) throw new NotFoundException('that picture is not in this project any more');
      await recordHistory(tx, { projectId: project.id, entityType: 'test_picture', entityId: id, actor: ctx.actor, action: 'removed', changes: { name: rows[0].name } });
    });
    return { deleted: id };
  }
}
