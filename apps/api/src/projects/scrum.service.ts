import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import type { RequestContext } from '../common/context.js';
import { formatRef, parseRef } from '../common/refs.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import { projectByKey, type ProjectRow } from './projects.service.js';
import type { CreateProductGoalDto, SprintRetroDto, UpdateProductGoalDto } from './projects.dto.js';
import { RETRO_LABEL, retroActions, type ProductGoalRow } from './scrum.js';
import type { SprintReport } from './sprints.js';

const GOAL_COLUMNS = `id, statement, measure, state, note, created_by, created_at, closed_at`;

/**
 * The Scrum events and commitments Jira leaves out: the Product Goal the backlog works toward,
 * the Sprint Review's verdict on the Sprint Goal, and the Sprint Retrospective's improvements,
 * which become work items in the next sprint so they actually happen.
 */
@Injectable()
export class ScrumService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
    private readonly items: WorkItemsService,
  ) {}

  private publish(ctx: RequestContext, project: ProjectRow, type: string, ref: string, entityId: string, data: Record<string, unknown>) {
    this.events.publish({ type, workspaceId: ctx.workspaceId, projectKey: project.key, ref, entityId, actor: ctx.actor, data });
  }

  /** The active Product Goal and the ones before it, newest first. */
  async productGoals(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT ${GOAL_COLUMNS},
         (SELECT count(*)::int FROM sprints s WHERE s.product_goal_id = g.id) AS sprints
       FROM product_goals g WHERE project_id = $1 ORDER BY state = 'active' DESC, created_at DESC LIMIT 50`,
      [project.id],
    );
    return { active: rows.find((g) => g.state === 'active') ?? null, history: rows.filter((g) => g.state !== 'active') };
  }

  /** Sets the Product Goal. There is one at a time: the current one is achieved or abandoned first. */
  async createProductGoal(ctx: RequestContext, key: string, dto: CreateProductGoalDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const statement = dto.statement.trim();
    if (!statement) throw new BadRequestException('Write the Product Goal in a sentence');
    const goal = await this.db.tx(async (tx) => {
      await tx.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [project.id]);
      const { rows: current } = await tx.query(`SELECT statement FROM product_goals WHERE project_id = $1 AND state = 'active'`, [project.id]);
      if (current[0]) {
        throw new ConflictException(`"${current[0].statement}" is still the Product Goal; mark it achieved or abandoned before setting the next one`);
      }
      const { rows } = await tx.query(
        `INSERT INTO product_goals (project_id, statement, measure, created_by) VALUES ($1, $2, $3, $4) RETURNING ${GOAL_COLUMNS}`,
        [project.id, statement, dto.measure?.trim() ?? '', ctx.actor],
      );
      return rows[0] as ProductGoalRow;
    });
    this.publish(ctx, project, 'product_goal.set', project.key, goal.id, { statement: goal.statement });
    return goal;
  }

  /** Rewords the active Product Goal, or closes it as achieved or abandoned with a note. */
  async updateProductGoal(ctx: RequestContext, key: string, id: string, dto: UpdateProductGoalDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows: found } = await this.db.query(`SELECT ${GOAL_COLUMNS} FROM product_goals WHERE id = $1 AND project_id = $2`, [id, project.id]);
    const goal = found[0] as ProductGoalRow | undefined;
    if (!goal) throw new NotFoundException('Product Goal not found');
    if (goal.state !== 'active') throw new BadRequestException(`That Product Goal was ${goal.state}; set a new one instead`);
    if (dto.statement !== undefined && !dto.statement.trim()) throw new BadRequestException('Write the Product Goal in a sentence');
    const { rows } = await this.db.query(
      `UPDATE product_goals SET statement = COALESCE($2, statement), measure = COALESCE($3, measure),
         state = COALESCE($4, state), note = COALESCE($5, note), closed_at = CASE WHEN $4::text IS NULL THEN closed_at ELSE now() END
       WHERE id = $1 RETURNING ${GOAL_COLUMNS}`,
      [id, dto.statement?.trim() || null, dto.measure?.trim() ?? null, dto.state ?? null, dto.note?.trim() ?? null],
    );
    const after = rows[0] as ProductGoalRow;
    this.publish(ctx, project, dto.state ? `product_goal.${dto.state}` : 'product_goal.updated', project.key, id, { statement: after.statement });
    return after;
  }

  /**
   * The Sprint Retrospective: what went well, what to improve, and improvements the team commits to.
   * Each improvement becomes a task labelled retro-action, in the next sprint (or the backlog), so it
   * is planned and tracked like any other work. Saving again adds only the new improvements.
   */
  async retro(ctx: RequestContext, key: string, id: string, dto: SprintRetroDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query('SELECT id, name, state, retro FROM sprints WHERE id = $1 AND project_id = $2', [id, project.id]);
    const sprint = rows[0];
    if (!sprint) throw new NotFoundException('sprint not found');
    if (sprint.state !== 'closed') throw new BadRequestException(`${sprint.name} is still running; hold the retrospective once it is complete`);

    let target: { id: string; name: string } | null = null;
    if ((dto.actionsTo ?? 'next') === 'next') {
      const { rows: next } = await this.db.query(
        `SELECT id, name FROM sprints WHERE project_id = $1 AND state IS DISTINCT FROM 'closed'
         ORDER BY (state = 'active') DESC NULLS LAST, starts_on NULLS LAST, created_at LIMIT 1`,
        [project.id],
      );
      target = next[0] ?? null;
    }
    const before = (sprint.retro ?? {}) as { actions?: string[] };
    const created: { ref: string; title: string }[] = [];
    for (const title of retroActions(dto.actions ?? '')) {
      const item = await this.items.create(ctx, project.key, {
        type: 'task',
        title,
        description: `Improvement from the ${sprint.name} retrospective.`,
        labels: [RETRO_LABEL],
        ...(target ? { sprintId: target.id } : {}),
      } as Parameters<WorkItemsService['create']>[2]);
      created.push({ ref: (item as { ref: string }).ref, title });
    }
    const retro = {
      wentWell: dto.wentWell?.trim() ?? '',
      improve: dto.improve?.trim() ?? '',
      actions: [...(before.actions ?? []), ...created.map((c) => c.ref)],
      at: new Date().toISOString(),
      by: ctx.actor,
    };
    await this.db.query('UPDATE sprints SET retro = $2 WHERE id = $1', [id, JSON.stringify(retro)]);
    this.publish(ctx, project, 'sprint.retro', sprint.name, id, { sprint: sprint.name, actions: created.length });
    return { retro, created, movedTo: target?.name ?? null };
  }

  /**
   * Completed sprints, newest first, with their goal, the review's verdict, the points done and the
   * retrospective's improvements with where each one is now: the team's record of inspect and adapt.
   */
  async history(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT s.id, s.name, s.goal, s.goal_outcome, s.review_notes, s.retro, s.report,
         to_char(s.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(s.ends_on, 'YYYY-MM-DD') AS ends_on, s.completed_at,
         g.statement AS product_goal
       FROM sprints s LEFT JOIN product_goals g ON g.id = s.product_goal_id
       WHERE s.project_id = $1 AND s.state = 'closed' ORDER BY s.completed_at DESC NULLS LAST LIMIT 12`,
      [project.id],
    );
    const refs = rows.flatMap((r) => (r.retro?.actions ?? []) as string[]);
    const numbers = refs.map((r) => parseRef('item', r)).filter((r) => r.key === project.key).map((r) => r.number);
    const { rows: found } = numbers.length
      ? await this.db.query(
        `SELECT w.number, w.title, w.status, (SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id) AS state
         FROM work_items w WHERE w.project_id = $1 AND w.number = ANY($2::int[])`,
        [project.id, numbers],
      )
      : { rows: [] as { number: number; title: string; status: string; state: string | null }[] };
    const byRef = new Map(found.map((f) => [formatRef('item', project.key, f.number), f]));
    return rows.map(({ report, retro, ...s }) => {
      const r = report as SprintReport | null;
      return {
        ...s,
        committedPoints: r?.committedPoints ?? null,
        completedPoints: r?.completedPoints ?? null,
        completedItems: r?.completed.length ?? null,
        carriedItems: r?.carried.length ?? null,
        retro: retro
          ? {
            wentWell: retro.wentWell ?? '',
            improve: retro.improve ?? '',
            at: retro.at ?? null,
            actions: ((retro.actions ?? []) as string[]).map((ref) => {
              const item = byRef.get(ref);
              return { ref, title: item?.title ?? null, status: item?.status ?? null, state: item?.state ?? null };
            }),
          }
          : null,
      };
    });
  }
}
