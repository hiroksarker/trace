import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { Perm, ProjectFrom } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { diff, recordHistory } from '../common/history.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { UpdateReleaseDto } from '../projects/projects.dto.js';
import { projectByKey } from '../projects/projects.service.js';
import { computeReadiness } from './readiness.js';
import { releaseOrder, toRow, type ReleaseRow } from './list.js';
import { CATEGORY } from './page.js';

const RELEASE_ROW = `
  SELECT r.id, r.name, r.status, r.archived, r.description,
         to_char(r.start_date, 'YYYY-MM-DD') AS start_date, to_char(r.target_date, 'YYYY-MM-DD') AS release_date,
         r.target_date < current_date AS past, r.position, r.created_at,
         u.id AS driver_id, u.name AS driver_name, u.email AS driver_email,
         r.driver_name AS driver_name_jira,
         count(w.id) FILTER (WHERE ${CATEGORY('w', 's')} = 'todo')::int AS todo,
         count(w.id) FILTER (WHERE ${CATEGORY('w', 's')} = 'in_progress')::int AS in_progress,
         count(w.id) FILTER (WHERE ${CATEGORY('w', 's')} = 'done')::int AS done,
         count(w.id)::int AS total
  FROM releases r
  LEFT JOIN users u ON u.id = r.driver_id
  LEFT JOIN work_items w ON w.release_id = r.id
  LEFT JOIN workflow_states s ON s.id = w.state_id`;

@Injectable()
export class ReleasesService {
  constructor(private readonly db: DbService) {}

  /** Every release of a project, in the order Jira's Releases page shows them. */
  async list(ctx: RequestContext, key: string): Promise<ReleaseRow[]> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(`${RELEASE_ROW} WHERE r.project_id = $1 GROUP BY r.id, u.id`, [project.id]);
    return rows
      .map((r) => {
        const row = toRow(r);
        return { row, status: row.status, position: r.position as number | null, created: new Date(r.created_at).getTime() };
      })
      .sort(releaseOrder)
      .map((r) => r.row);
  }

  async one(projectId: string, id: string): Promise<ReleaseRow> {
    const { rows } = await this.db.query(`${RELEASE_ROW} WHERE r.project_id = $1 AND r.id = $2 GROUP BY r.id, u.id`, [projectId, id]);
    if (!rows[0]) throw new NotFoundException(`release ${id} not found`);
    return toRow(rows[0]);
  }

  /** Edits a release, or releases, unreleases, archives or restores it. */
  async update(ctx: RequestContext, key: string, id: string, dto: UpdateReleaseDto): Promise<ReleaseRow> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.one(project.id, id);
    if (dto.driverId) {
      const { rows } = await this.db.query('SELECT 1 FROM users WHERE id = $1 AND workspace_id = $2', [dto.driverId, ctx.workspaceId]);
      if (!rows[0]) throw new NotFoundException(`member ${dto.driverId} not found`);
    }
    if (dto.moveUnfinishedTo) {
      if (dto.released !== true) throw new BadRequestException('moveUnfinishedTo goes with released: true');
      if (dto.moveUnfinishedTo === id) throw new BadRequestException('unfinished items must move to another release');
    }
    try {
      await this.db.tx(async (tx) => {
        const { rows } = await tx.query(
          `SELECT name, to_char(target_date, 'YYYY-MM-DD') AS target_date, to_char(start_date, 'YYYY-MM-DD') AS start_date, description, driver_id,
                  archived, stage, section_title, section_body, status, to_char(current_date, 'YYYY-MM-DD') AS today
           FROM releases WHERE id = $1 FOR UPDATE`, [id],
        );
        const { today, ...before } = rows[0];
        // Releasing stamps today as the release date when it has none, as Jira does.
        const stamp = dto.released === true && dto.targetDate === undefined && !before.target_date ? today : undefined;
        const changes = diff(before, {
          name: dto.name?.trim(), target_date: dto.targetDate === undefined ? stamp : (dto.targetDate?.slice(0, 10) ?? null),
          start_date: dto.startDate === undefined ? undefined : (dto.startDate?.slice(0, 10) ?? null),
          description: dto.description?.trim(), driver_id: dto.driverId, archived: dto.archived, stage: dto.stage,
          section_title: dto.sectionTitle?.trim(), section_body: dto.sectionBody?.trim(),
          status: dto.released === undefined ? undefined : dto.released ? 'released' : 'planned',
        });
        const keys = Object.keys(changes);
        if (!keys.length) return;
        const sets = keys.map((k, i) => `${k} = $${i + 2}`);
        if (changes.status) sets.push(`released_at = ${dto.released ? 'now()' : 'NULL'}`);
        // Picking a driver here, or nobody, replaces the name Jira gave.
        if (dto.driverId !== undefined) sets.push('driver_name = NULL');
        await tx.query(`UPDATE releases SET ${sets.join(', ')} WHERE id = $1`, [id, ...keys.map((k) => changes[k].to)]);
        const history = (action: string, c: Record<string, unknown>) =>
          recordHistory(tx, { projectId: project.id, entityType: 'release', entityId: id, actor: ctx.actor, action, changes: c });
        if (changes.status?.to === 'released') {
          const { status: _, ...rest } = changes;
          if (Object.keys(rest).length) await history('updated', rest);
          const moved = dto.moveUnfinishedTo ? await this.moveUnfinished(tx, ctx, project.id, id, dto.moveUnfinishedTo) : null;
          await history('released', moved?.count ? { moved: moved.count, movedTo: moved.name } : {});
        } else await history('updated', changes);
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictException(`release ${dto.name} already exists`);
      throw err;
    }
    return this.one(project.id, id);
  }

  /** Moves what isn't done to another release of the project, each with its own history. */
  private async moveUnfinished(tx: Queryable, ctx: RequestContext, projectId: string, from: string, to: string) {
    const { rows: target } = await tx.query('SELECT name FROM releases WHERE id = $1 AND project_id = $2', [to, projectId]);
    if (!target[0]) throw new NotFoundException(`release ${to} not found`);
    const { rowCount } = await tx.query(
      `WITH moved AS (
         UPDATE work_items w SET release_id = $2, updated_at = now()
         WHERE w.release_id = $1 AND w.id IN (
           SELECT i.id FROM work_items i LEFT JOIN workflow_states s ON s.id = i.state_id WHERE i.release_id = $1 AND ${CATEGORY('i', 's')} <> 'done')
         RETURNING w.id)
       INSERT INTO history (project_id, entity_type, entity_id, actor, action, changes)
       SELECT $3, 'work_item', id, $4, 'updated', jsonb_build_object('release_id', jsonb_build_object('from', $1::text, 'to', $2::text)) FROM moved`,
      [from, to, projectId, ctx.actor],
    );
    return { count: rowCount ?? 0, name: target[0].name as string };
  }

  async readiness(ctx: RequestContext, releaseId: string) {
    const { rows: rel } = await this.db.query(
      `SELECT r.id, r.name, r.status, r.target_date, p.key AS project_key FROM releases r
       JOIN projects p ON p.id = r.project_id WHERE r.id = $1 AND p.workspace_id = $2`,
      [releaseId, ctx.workspaceId],
    );
    if (!rel[0]) throw new NotFoundException(`release ${releaseId} not found`);

    const { rows } = await this.db.query(
      `WITH criteria AS (
         SELECT c.id FROM acceptance_criteria c JOIN work_items w ON w.id = c.work_item_id
         WHERE w.release_id = $1 AND w.type = 'story'
       ),
       cases AS (
         SELECT DISTINCT cc.test_case_id AS id FROM criterion_coverage cc JOIN criteria c ON c.id = cc.criterion_id
       ),
       latest AS (
         SELECT DISTINCT ON (r.test_case_id) r.test_case_id, r.status
         FROM test_results r JOIN test_runs run ON run.id = r.run_id
         WHERE run.release_id = $1 AND r.status <> 'untested' AND r.test_case_id IN (SELECT id FROM cases)
         ORDER BY r.test_case_id, r.recorded_at DESC
       )
       SELECT
         (SELECT count(*) FROM criteria)::int AS criteria_total,
         (SELECT count(DISTINCT cc.criterion_id) FROM criterion_coverage cc JOIN criteria c ON c.id = cc.criterion_id)::int AS criteria_covered,
         (SELECT count(*) FROM cases)::int AS cases_total,
         (SELECT count(*) FROM latest WHERE status = 'passed')::int AS cases_passed,
         (SELECT count(*) FROM latest WHERE status = 'failed')::int AS cases_failed,
         (SELECT count(*) FROM work_items WHERE release_id = $1 AND type = 'bug' AND status <> 'done' AND severity = 'critical')::int AS critical,
         (SELECT count(*) FROM work_items WHERE release_id = $1 AND type = 'bug' AND status <> 'done' AND severity = 'major')::int AS major,
         (SELECT count(*) FROM work_items WHERE release_id = $1 AND type = 'bug' AND status <> 'done' AND severity = 'minor')::int AS minor`,
      [releaseId],
    );
    const c = rows[0];
    const inputs = {
      criteriaTotal: c.criteria_total, criteriaCovered: c.criteria_covered, casesTotal: c.cases_total,
      casesPassed: c.cases_passed, casesFailed: c.cases_failed,
      openBugs: { critical: c.critical, major: c.major, minor: c.minor },
    };
    return { release: rel[0], ...computeReadiness(inputs), inputs };
  }
}

@Controller()
export class ReleasesController {
  constructor(private readonly releases: ReleasesService) {}

  @Get('projects/:key/releases')
  list(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.releases.list(ctx, key);
  }

  @Perm('manage_releases')
  @Patch('projects/:key/releases/:id')
  update(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateReleaseDto) {
    return this.releases.update(ctx, key, id, dto);
  }

  @ProjectFrom('release')
  @Get('releases/:id/readiness')
  readiness(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.releases.readiness(ctx, id);
  }
}
