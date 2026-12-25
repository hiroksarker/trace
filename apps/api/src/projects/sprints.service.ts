import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService, type Queryable } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { SprintReportsService } from '../sprint-reports/sprint-reports.service.js';
import { projectByKey, type ProjectRow } from './projects.service.js';
import type { CompleteSprintDto, RankItemDto, StartSprintDto, UpdateSprintDto } from './projects.dto.js';
import { nextSprintName, PLACE, rankBetween, sprintReport, type ScopeItem } from './sprints.js';

const RANK = PLACE;

const SPRINT_COLUMNS = `id, name, goal, state, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
  started_at, completed_at, report, goal_outcome, review_notes, product_goal_id,
  COALESCE(state = 'active', state IS NULL AND current_date BETWEEN starts_on AND ends_on, false) AS active`;

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Whether item `w` counts as complete for its sprint: done, or in one of the project's
 * sprint-complete statuses (such as "UAT Complete", where work waits for a release window).
 * The COALESCE makes the subquery an array expression: `ANY((SELECT arr ...))` alone is read as
 * "any row of the subquery" and fails with "uuid = uuid[]", which broke starting and completing sprints.
 */
const SPRINT_DONE = (w: string) =>
  `(${w}.status = 'done' OR ${w}.state_id = ANY(COALESCE((SELECT pr.sprint_done_states FROM projects pr WHERE pr.id = ${w}.project_id), '{}'::uuid[])))`;

/**
 * Jira's sprint loop: rank the backlog, start a sprint with a goal, complete it and carry
 * its unfinished work on. Points and reports count standard items, not subtasks, as Jira does.
 */
@Injectable()
export class SprintsService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
    private readonly reports: SprintReportsService,
  ) {}

  private async sprint(db: Queryable, project: ProjectRow, id: string) {
    const { rows } = await db.query(`SELECT ${SPRINT_COLUMNS} FROM sprints WHERE id = $1 AND project_id = $2`, [id, project.id]);
    if (!rows[0]) throw new NotFoundException('sprint not found');
    return rows[0];
  }

  /** The sprint's standard items now, with their points and whether they are done. */
  private async scope(db: Queryable, project: ProjectRow, sprintId: string) {
    const { rows } = await db.query(
      `SELECT w.number, w.title, w.story_points::float AS points, ${SPRINT_DONE('w')} AS done
       FROM work_items w LEFT JOIN item_types t ON t.id = w.item_type_id
       WHERE w.sprint_id = $1 AND NOT COALESCE(t.subtask, false) ORDER BY ${RANK}`,
      [sprintId],
    );
    return rows.map((r) => ({ ref: formatRef('item', project.key, r.number), title: r.title, points: r.points, done: r.done }));
  }

  private publish(ctx: RequestContext, project: ProjectRow, type: string, sprint: { id: string; name: string }, data: Record<string, unknown> = {}) {
    this.events.publish({
      type, workspaceId: ctx.workspaceId, projectKey: project.key, ref: sprint.name, entityId: sprint.id, actor: ctx.actor,
      data: { sprint: sprint.name, ...data },
    });
  }

  async update(ctx: RequestContext, key: string, id: string, dto: UpdateSprintDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const sprint = await this.sprint(this.db, project, id);
    const starts = dto.startsOn === undefined ? sprint.starts_on : dto.startsOn?.slice(0, 10) ?? null;
    const ends = dto.endsOn === undefined ? sprint.ends_on : dto.endsOn?.slice(0, 10) ?? null;
    if (starts && ends && starts > ends) throw new BadRequestException(`The sprint starts on ${starts}, after its end ${ends}`);
    await this.db.query(
      'UPDATE sprints SET name = COALESCE($2, name), goal = COALESCE($3, goal), starts_on = $4, ends_on = $5 WHERE id = $1',
      [id, dto.name?.trim() || null, dto.goal?.trim() ?? null, starts, ends],
    );
    const after = await this.sprint(this.db, project, id);
    this.publish(ctx, project, 'sprint.updated', after);
    return after;
  }

  /** Starts a sprint: one at a time, with a goal and dates, keeping what it holds as its commitment. */
  async start(ctx: RequestContext, key: string, id: string, dto: StartSprintDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const started = await this.db.tx(async (tx) => {
      await tx.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [project.id]);
      const sprint = await this.sprint(tx, project, id);
      if (sprint.state === 'closed') throw new BadRequestException(`${sprint.name} is already complete`);
      if (sprint.state === 'active') throw new BadRequestException(`${sprint.name} has already started`);
      const { rows: running } = await tx.query(
        `SELECT name FROM sprints WHERE project_id = $1 AND id <> $2
           AND COALESCE(state = 'active', state IS NULL AND current_date BETWEEN starts_on AND ends_on, false)`,
        [project.id, id],
      );
      if (running[0]) throw new ConflictException(`${running[0].name} is still running; complete it before starting ${sprint.name}`);
      const scope = await this.scope(tx, project, id);
      if (!scope.length) throw new BadRequestException(`${sprint.name} has no work items yet; plan some from the backlog first`);
      // It starts today unless told otherwise, and keeps the length it was planned with (two weeks if none).
      const planned = sprint.starts_on && sprint.ends_on ? Math.round((Date.parse(sprint.ends_on) - Date.parse(sprint.starts_on)) / 86_400_000) : 14;
      const starts = dto.startsOn?.slice(0, 10) ?? today();
      const ends = dto.endsOn?.slice(0, 10) ?? addDays(starts, planned > 0 ? planned : 14);
      if (starts > ends) throw new BadRequestException(`The sprint starts on ${starts}, after its end ${ends}`);
      const commitment: ScopeItem[] = scope.map(({ ref, title, points }) => ({ ref, title, points }));
      await tx.query(
        `UPDATE sprints SET state = 'active', goal = COALESCE($2, goal), starts_on = $3, ends_on = $4,
           started_at = now(), start_scope = $5,
           product_goal_id = (SELECT g.id FROM product_goals g WHERE g.project_id = $6 AND g.state = 'active')
         WHERE id = $1`,
        [id, dto.goal?.trim() ?? null, starts, ends, JSON.stringify(commitment), project.id],
      );
      return this.sprint(tx, project, id);
    });
    this.publish(ctx, project, 'sprint.started', started, { goal: started.goal });
    return started;
  }

  /**
   * Completes the active sprint. Done items (and those in a sprint-complete status) stay in it; everything else, and the subtasks of
   * anything moving, goes to the backlog, a new sprint or a future one. Its report is kept.
   */
  async complete(ctx: RequestContext, key: string, id: string, dto: CompleteSprintDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const result = await this.db.tx(async (tx) => {
      await tx.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [project.id]);
      const sprint = await this.sprint(tx, project, id);
      if (sprint.state === 'closed') throw new BadRequestException(`${sprint.name} is already complete`);
      if (!sprint.active) throw new BadRequestException(`${sprint.name} hasn't started, so it can't be completed`);
      const { rows: kept } = await tx.query('SELECT start_scope FROM sprints WHERE id = $1', [id]);
      const report = sprintReport(kept[0].start_scope, await this.scope(tx, project, id));

      let target: { id: string; name: string } | null = null;
      if (dto.moveTo === 'new') {
        const { rows: names } = await tx.query('SELECT name FROM sprints WHERE project_id = $1', [project.id]);
        const { rows } = await tx.query(
          `INSERT INTO sprints (project_id, name, state, starts_on, ends_on) VALUES ($1, $2, 'future', $3, $4) RETURNING id, name`,
          [project.id, nextSprintName(project.key, names.map((n) => n.name)), sprint.ends_on ?? today(), addDays(sprint.ends_on ?? today(), 14)],
        );
        target = rows[0];
      } else if (dto.moveTo !== 'backlog') {
        const { rows } = await tx.query(
          `SELECT id, name, state FROM sprints WHERE project_id = $1 AND id::text = $2`, [project.id, dto.moveTo],
        );
        if (!rows[0] || rows[0].id === id) throw new BadRequestException('Pick "backlog", "new" or another sprint of this project');
        if (rows[0].state === 'closed') throw new BadRequestException(`${rows[0].name} is complete; pick a sprint that hasn't started`);
        target = rows[0];
      }

      const { rows: moved } = await tx.query(
        `UPDATE work_items w SET sprint_id = $2, updated_at = now()
         WHERE w.sprint_id = $1 AND (NOT ${SPRINT_DONE('w')}
           OR w.parent_id IN (SELECT o.id FROM work_items o WHERE o.sprint_id = $1 AND NOT ${SPRINT_DONE('o')}))
         RETURNING w.id, w.number`,
        [id, target?.id ?? null],
      );
      for (const m of moved) {
        await recordHistory(tx, {
          projectId: project.id, entityType: 'work_item', entityId: m.id, actor: ctx.actor, action: 'updated',
          changes: { sprint: { from: sprint.name, to: target?.name ?? null } },
        });
      }
      // The Sprint Review's verdict on the Sprint Goal, and what stakeholders said, are kept with the report.
      await tx.query(
        `UPDATE sprints SET state = 'closed', completed_at = now(), report = $2, goal_outcome = $3, review_notes = COALESCE($4, review_notes)
         WHERE id = $1`,
        [id, JSON.stringify(report), dto.goalOutcome ?? null, dto.reviewNotes?.trim() ?? null],
      );
      return { sprint: await this.sprint(tx, project, id), movedTo: target, moved: moved.length, report };
    });
    // Each team's report, as it stood when the sprint closed.
    await this.reports.keepClosed(ctx, key, [id]);
    this.publish(ctx, project, 'sprint.completed', result.sprint, {
      goal: result.sprint.goal, goalOutcome: result.sprint.goal_outcome,
      completedPoints: result.report.completedPoints, carried: result.report.carried.length, movedTo: result.movedTo?.name ?? 'backlog',
    });
    return result;
  }

  /** A sprint's report: kept when it completed, worked out live while it runs. */
  async report(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const sprint = await this.sprint(this.db, project, id);
    if (sprint.report) return { sprint, report: sprint.report };
    const { rows } = await this.db.query('SELECT start_scope FROM sprints WHERE id = $1', [id]);
    return { sprint, report: sprintReport(rows[0].start_scope, await this.scope(this.db, project, id)) };
  }

  /** Moves one item in the backlog order, and into another sprint or the backlog when asked. */
  async rank(ctx: RequestContext, key: string, dto: RankItemDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const find = async (db: Queryable, ref: string) => {
      const { key: k, number } = parseRef('item', ref);
      if (k !== project.key) throw new BadRequestException(`${ref} is not in ${project.key}`);
      const { rows } = await db.query(
        `SELECT w.id, w.number, w.sprint_id, ${RANK} AS place FROM work_items w WHERE w.project_id = $1 AND w.number = $2`,
        [project.id, number],
      );
      if (!rows[0]) throw new NotFoundException(`${ref} not found`);
      return rows[0];
    };
    return this.db.tx(async (tx) => {
      const item = await find(tx, dto.ref);
      const above = dto.after ? await find(tx, dto.after) : null;
      const below = dto.before ? await find(tx, dto.before) : null;
      if (above && below && above.place >= below.place) throw new BadRequestException(`${dto.after} is not above ${dto.before}`);
      const place = above || below ? rankBetween(above?.place, below?.place) : item.place;
      let sprintChange: { from: string | null; to: string | null } | null = null;
      if (dto.sprintId !== undefined && dto.sprintId !== item.sprint_id) {
        const name = async (sid: string | null) => {
          if (!sid) return null;
          const { rows } = await tx.query('SELECT name, state FROM sprints WHERE id = $1 AND project_id = $2', [sid, project.id]);
          if (!rows[0]) throw new BadRequestException('that sprint is not in this project');
          return rows[0];
        };
        const to = await name(dto.sprintId);
        if (to?.state === 'closed') throw new BadRequestException(`${to.name} is complete; plan work into a sprint that hasn't finished`);
        sprintChange = { from: (await name(item.sprint_id))?.name ?? null, to: to?.name ?? null };
      }
      await tx.query(
        `UPDATE work_items SET rank = $2, sprint_id = CASE WHEN $3 THEN $4::uuid ELSE sprint_id END,
           updated_at = CASE WHEN $3 THEN now() ELSE updated_at END WHERE id = $1`,
        [item.id, place, !!sprintChange, dto.sprintId ?? null],
      );
      // Subtasks travel with their parent into and out of sprints, as in Jira.
      if (sprintChange) {
        await tx.query('UPDATE work_items SET sprint_id = $2, updated_at = now() WHERE parent_id = $1 AND status <> \'done\'', [item.id, dto.sprintId ?? null]);
        await recordHistory(tx, {
          projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor, action: 'updated',
          changes: { sprint: sprintChange },
        });
      }
      return { id: item.id as string, ref: formatRef('item', project.key, item.number), rank: place, sprintId: sprintChange ? dto.sprintId ?? null : item.sprint_id };
    }).then((r) => {
      this.events.publish({
        type: 'work_item.ranked', workspaceId: ctx.workspaceId, projectKey: project.key, ref: r.ref, entityId: r.id, actor: ctx.actor,
        data: { sprintId: r.sprintId },
      });
      return r;
    });
  }
}
