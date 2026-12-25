import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Permission } from '../access/permissions.js';
import type { RequestContext } from '../common/context.js';
import { diff, recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { DocsService } from '../docs/docs.service.js';
import { EventsService } from '../events/events.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import { PAGE_INFO, planPage, type PageFacts } from './pages.js';
import type { BudgetDto, CostDto, CreateRecordDto, DecideChangeDto, PlanPageDto, TailorDto, UpdateRecordDto } from './plan.dto.js';
import { assess, DOMAINS, FOCUS_AREAS, processById, tally, type DocKind, type Facts, type Tailoring } from './pmbok.js';
import { engagementGap, mergeDetails, RECORD_PREFIX, RECORD_STATUSES, riskScore, statusProblem, type Details, type RecordKind } from './records.js';
import { drift, earnedValue, type Snapshot } from './value.js';

/** The caller, with what their project role allows. */
export interface PlanCaller extends RequestContext {
  permissions: Permission[];
}

export const may = (ctx: PlanCaller, p: Permission) => ctx.permissions.includes(p);

/** Work that counts toward progress: not epics, and not subtasks, which count through their parent. */
const COUNTED = `w.type <> 'epic' AND NOT COALESCE((SELECT t.subtask FROM item_types t WHERE t.id = w.item_type_id), false)`;
const day = (column: string) => `to_char(${column}, 'YYYY-MM-DD')`;
/** Any test on an item: mapped to it, or covering one of its criteria. */
const TESTS_OF = (item: string) => `(SELECT ci.test_case_id FROM case_items ci WHERE ci.work_item_id = ${item}
  UNION SELECT cc.test_case_id FROM criterion_coverage cc JOIN acceptance_criteria ac ON ac.id = cc.criterion_id WHERE ac.work_item_id = ${item})`;

interface RecordRow {
  id: string;
  kind: RecordKind;
  number: number;
  title: string;
  description: string;
  status: string;
  owner_id: string | null;
  review_on: string | null;
  details: Details;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * The project plan: what the PMBOK Guide asks for beside tickets, pages and tests, and how the project stands
 * against it. Rules decide what is done from the project's own data; people decide everything else.
 */
@Injectable()
export class PlanService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
    private readonly items: WorkItemsService,
    private readonly docs: DocsService,
  ) {}

  /** Tells open pages to reload. It names no entry, because not everyone who listens may read the registers. */
  private changed(ctx: RequestContext, project: ProjectRow, type: string, id: string) {
    this.events.publish({ type, workspaceId: ctx.workspaceId, projectKey: project.key, ref: project.key, entityId: id, actor: ctx.actor, data: {} });
  }

  // ---- the overview ----

  /** Counts everything the rules in pmbok.ts look at. */
  async facts(project: ProjectRow): Promise<Facts> {
    const [items, criteria, plan, team, tests, docs, records, money] = await Promise.all([
      this.db.query(
        `SELECT count(*)::int AS items,
           count(*) FILTER (WHERE w.type = 'epic')::int AS epics,
           count(*) FILTER (WHERE w.type = 'epic' AND w.status <> 'done')::int AS open_epics,
           count(*) FILTER (WHERE w.type = 'epic' AND w.status <> 'done' AND (w.due_date IS NOT NULL OR w.release_id IS NOT NULL
             OR EXISTS (SELECT 1 FROM work_items c JOIN sprints s ON s.id = c.sprint_id WHERE c.parent_id = w.id AND s.ends_on IS NOT NULL)))::int AS epics_dated,
           count(*) FILTER (WHERE w.type = 'story')::int AS stories,
           count(*) FILTER (WHERE w.type = 'story' AND EXISTS (SELECT 1 FROM acceptance_criteria ac WHERE ac.work_item_id = w.id))::int AS with_criteria,
           count(*) FILTER (WHERE w.type <> 'epic' AND w.parent_id IS NOT NULL)::int AS nested,
           count(*) FILTER (WHERE w.type <> 'epic' AND (w.story_points IS NOT NULL OR w.estimate_minutes IS NOT NULL))::int AS sized,
           count(*) FILTER (WHERE w.status <> 'done' AND w.assignee_id IS NOT NULL)::int AS assigned,
           count(*) FILTER (WHERE w.status = 'done')::int AS done
         FROM work_items w WHERE w.project_id = $1`, [project.id]),
      this.db.query(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM criterion_coverage cc WHERE cc.criterion_id = ac.id))::int AS tested
         FROM acceptance_criteria ac JOIN work_items w ON w.id = ac.work_item_id WHERE w.project_id = $1`, [project.id]),
      this.db.query(
        `SELECT
           (SELECT count(*)::int FROM product_goals WHERE project_id = $1 AND state <> 'abandoned') AS goals,
           (SELECT count(*)::int FROM releases WHERE project_id = $1 AND NOT archived) AS releases,
           (SELECT count(*)::int FROM releases WHERE project_id = $1 AND NOT archived AND target_date IS NOT NULL) AS dated,
           (SELECT count(*)::int FROM releases WHERE project_id = $1 AND status = 'released') AS released,
           (SELECT count(*)::int FROM releases WHERE project_id = $1 AND NOT archived AND status <> 'released' AND target_date < current_date) AS late,
           (SELECT count(*)::int FROM release_approvers a JOIN releases r ON r.id = a.release_id WHERE r.project_id = $1 AND a.status = 'approved') AS approvals,
           (SELECT count(*)::int FROM test_plans t JOIN releases r ON r.id = t.release_id WHERE r.project_id = $1 AND t.signed_off_at IS NOT NULL) AS signoffs,
           (SELECT count(*)::int FROM sprints WHERE project_id = $1) AS sprints,
           (SELECT count(*)::int FROM sprints WHERE project_id = $1 AND COALESCE(state = 'active', current_date BETWEEN starts_on AND ends_on, false)) AS running,
           (SELECT count(*)::int FROM sprints WHERE project_id = $1 AND (goal_outcome IS NOT NULL OR review_notes <> '')) AS reviewed,
           (SELECT count(*)::int FROM sprints WHERE project_id = $1 AND retro IS NOT NULL) AS retros,
           (SELECT count(*)::int FROM plan_baselines WHERE project_id = $1) AS baselines`, [project.id]),
      this.db.query(
        `SELECT p.person_wip_limit AS wip,
           (SELECT count(*)::int FROM users u WHERE u.workspace_id = p.workspace_id AND u.deactivated_at IS NULL AND 'browse' = ANY(project_permissions(p.id, u.id))) AS people,
           (SELECT count(*)::int FROM (SELECT 1 FROM work_items w WHERE w.project_id = p.id AND w.status IN ('in_progress', 'in_review') AND w.assignee_id IS NOT NULL
              AND NOT COALESCE((SELECT side FROM workflow_states s WHERE s.id = w.state_id), false)
              GROUP BY w.assignee_id HAVING count(*) > p.person_wip_limit) x) AS over,
           EXISTS (SELECT 1 FROM item_comments c JOIN work_items w ON w.id = c.work_item_id WHERE w.project_id = p.id AND c.deleted_at IS NULL) AS talks,
           EXISTS (SELECT 1 FROM item_worklogs l JOIN work_items w ON w.id = l.work_item_id WHERE w.project_id = p.id) AS logs
         FROM projects p WHERE p.id = $1`, [project.id]),
      this.db.query(
        `SELECT (SELECT count(*)::int FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL) AS cases,
           (SELECT count(*)::int FROM test_runs WHERE project_id = $1) AS runs,
           (SELECT count(*)::int FROM test_runs WHERE project_id = $1 AND created_at > now() - interval '30 days') AS recent`, [project.id]),
      this.db.query(
        `SELECT (SELECT count(*)::int FROM doc_pages WHERE project_id = $1) AS pages,
           (SELECT COALESCE(json_object_agg(x.kind, d.title), '{}') FROM plan_docs x JOIN doc_pages d ON d.id = x.page_id WHERE x.project_id = $1) AS plan`, [project.id]),
      this.db.query(
        `SELECT r.kind, r.status, r.owner_id, r.review_on < current_date AS overdue, r.review_on IS NOT NULL AS has_review, r.details,
           EXISTS (SELECT 1 FROM plan_record_items i WHERE i.record_id = r.id) AS worked
         FROM plan_records r WHERE r.project_id = $1`, [project.id]),
      this.db.query(
        `SELECT EXISTS (SELECT 1 FROM plan_budgets WHERE project_id = $1) AS set,
           COALESCE((SELECT hourly_rate > 0 FROM plan_budgets WHERE project_id = $1), false) AS rate,
           (SELECT count(*)::int FROM plan_costs WHERE project_id = $1 AND kind = 'planned') AS planned,
           (SELECT count(*)::int FROM plan_costs WHERE project_id = $1 AND kind = 'actual') AS actual`, [project.id]),
    ]);
    const [i, c, p, t, q, d] = [items, criteria, plan, team, tests, docs].map((r) => r.rows[0]);
    const all = records.rows as { kind: RecordKind; status: string; owner_id: string | null; overdue: boolean | null; has_review: boolean; details: Details; worked: boolean }[];
    const kind = (k: RecordKind) => all.filter((r) => r.kind === k);
    const count = <T>(rows: T[], ok: (r: T) => unknown) => rows.filter(ok).length;
    const risks = kind('risk');
    const open = risks.filter((r) => r.status === 'open');
    const people = kind('stakeholder').filter((r) => r.status === 'active');
    return {
      goal: p.goals > 0, epics: i.epics, epicsDated: i.open_epics ? i.epics_dated + (i.epics - i.open_epics) : i.epics,
      stories: i.stories, storiesWithCriteria: i.with_criteria, items: i.items, nested: i.nested, sized: i.sized, assigned: i.assigned, done: i.done,
      criteria: c.total, criteriaTested: c.tested, worklogs: t.logs ? 1 : 0,
      people: t.people, overloaded: t.over, wipLimit: t.wip !== null,
      releases: p.releases, releasesDated: p.dated, releasesReleased: p.released, releasesLate: p.late, approvals: p.approvals, signoffs: p.signoffs,
      sprints: p.sprints, sprintsRunning: p.running, sprintsReviewed: p.reviewed, retros: p.retros,
      cases: q.cases, runs: q.runs, recentRuns: q.recent, pages: d.pages, comments: t.talks ? 1 : 0, docs: d.plan,
      risks: {
        total: risks.length, open: open.length, analysed: count(risks, (r) => riskScore(r.details)),
        planned: count(open, (r) => (r.details.response || r.details.strategy === 'accept') && r.owner_id),
        worked: count(risks, (r) => r.worked), overdue: count(open, (r) => r.overdue), reviewed: count(open, (r) => r.has_review && !r.overdue),
      },
      changes: { total: kind('change').length, waiting: count(kind('change'), (r) => r.status === 'proposed') },
      stakeholders: {
        total: people.length, planned: count(people, (r) => r.details.approach), owned: count(people, (r) => r.owner_id),
        gap: count(people, (r) => engagementGap(r.details)), overdue: count(people, (r) => r.overdue),
      },
      suppliers: kind('supplier').length, lessons: { total: kind('lesson').length, applied: count(kind('lesson'), (r) => r.status === 'applied') },
      decisions: kind('decision').length, budget: money.rows[0], baselines: p.baselines,
    };
  }

  async tailoring(project: ProjectRow): Promise<Tailoring[]> {
    const { rows } = await this.db.query('SELECT process, choice, reason, set_by, set_at FROM plan_tailoring WHERE project_id = $1', [project.id]);
    return rows as Tailoring[];
  }

  /** The guide's processes and where this project stands on each. */
  async overview(ctx: PlanCaller, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [facts, tailoring, pages, baseline] = await Promise.all([
      this.facts(project), this.tailoring(project), this.pages(project), this.baseline(ctx, project),
    ]);
    const processes = assess(facts, tailoring);
    // Stakeholders are for people who work on the project, so a reader gets the state without the counts.
    const shown = may(ctx, 'edit_items') ? processes : processes.map((p) => (p.register === 'stakeholder' ? { ...p, have: [], next: [] } : p));
    return {
      total: tally(processes),
      domains: DOMAINS.map((d) => ({ ...d, ...tally(processes.filter((p) => p.domain === d.id)) })),
      focusAreas: FOCUS_AREAS.map((name) => ({ name, ...tally(processes.filter((p) => p.focus === name)) })),
      processes: shown, pages, baseline,
    };
  }

  /** Leaves a process out, says it is done elsewhere, or takes that back. */
  async tailor(ctx: PlanCaller, key: string, process: string, dto: TailorDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (!processById(process)) throw new NotFoundException(`there is no process "${process}"`);
    await this.db.tx(async (tx) => {
      if (dto.choice === 'needed') await tx.query('DELETE FROM plan_tailoring WHERE project_id = $1 AND process = $2', [project.id, process]);
      else {
        const reason = dto.reason?.trim();
        if (!reason) throw new BadRequestException(dto.choice === 'elsewhere' ? 'say where it is done' : 'say why it is not needed');
        await tx.query(
          `INSERT INTO plan_tailoring (project_id, process, choice, reason, set_by) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (project_id, process) DO UPDATE SET choice = $3, reason = $4, set_by = $5, set_at = now()`,
          [project.id, process, dto.choice, reason, ctx.actor],
        );
      }
      await recordHistory(tx, { projectId: project.id, entityType: 'project_plan', entityId: project.id, actor: ctx.actor, action: 'tailored', changes: { process, choice: dto.choice, reason: dto.reason ?? null } });
    });
    this.changed(ctx, project, 'plan.tailored', project.id);
    return this.overview(ctx, key);
  }

  // ---- registers ----

  /** Entries of one register or all of them, highest risk first and then newest. */
  async records(ctx: PlanCaller, key: string, kind?: RecordKind, id?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT r.id, r.kind, r.number, r.title, r.description, r.status, r.owner_id, u.name AS owner, ${day('r.review_on')} AS review_on,
         COALESCE(r.review_on < current_date, false) AS overdue, r.details, r.created_by, r.created_at, r.updated_at, r.decided_by, r.decided_at, r.decision_note,
         COALESCE((SELECT json_agg(json_build_object('number', w.number, 'title', w.title, 'type', w.type, 'status', w.status) ORDER BY w.number)
           FROM plan_record_items i JOIN work_items w ON w.id = i.work_item_id WHERE i.record_id = r.id), '[]') AS items,
         (SELECT json_build_object('total', count(*), 'passed', count(*) FILTER (WHERE x.latest = 'passed'), 'failed', count(*) FILTER (WHERE x.latest = 'failed'))
          FROM (SELECT DISTINCT tc.id, (SELECT tr.status FROM test_results tr WHERE tr.test_case_id = tc.id AND tr.status <> 'untested' ORDER BY tr.recorded_at DESC LIMIT 1) AS latest
            FROM plan_record_items i CROSS JOIN LATERAL ${TESTS_OF('i.work_item_id')} t(id) JOIN test_cases tc ON tc.id = t.id AND tc.deleted_at IS NULL
            WHERE i.record_id = r.id) x) AS tests
       FROM plan_records r LEFT JOIN users u ON u.id = r.owner_id
       WHERE r.project_id = $1 AND ($2::text IS NULL OR r.kind = $2) AND ($3::uuid IS NULL OR r.id = $3)
         -- How someone feels about the project isn't for everyone who can read it, and they may be a reader themselves.
         AND ($4 OR r.kind <> 'stakeholder')
       ORDER BY r.kind, r.number DESC`,
      [project.id, kind ?? null, id ?? null, may(ctx, 'edit_items')],
    );
    const money = may(ctx, 'manage_plan');
    return rows.map((r) => {
      const { costImpact, ...rest } = r.details as Details;
      const risk = r.kind === 'risk' ? riskScore(r.details) : null;
      return {
        ...r, label: `${RECORD_PREFIX[r.kind as RecordKind]}-${r.number}`,
        details: money ? r.details : rest,
        // Said, not shown: someone without the budget still learns that a change costs something.
        costHidden: !money && costImpact !== undefined,
        score: risk?.score ?? null, level: risk?.level ?? null,
        items: (r.items as { number: number }[]).map(({ number, ...i }) => ({ ref: formatRef('item', project.key, number), ...i })),
      };
    }).sort((a, b) => (a.kind === 'risk' && b.kind === 'risk' ? (b.score ?? -1) - (a.score ?? -1) : 0));
  }

  private async record(db: Queryable, ctx: PlanCaller, project: ProjectRow, id: string): Promise<RecordRow> {
    const { rows } = await db.query(
      `SELECT id, kind, number, title, description, status, owner_id, ${day('review_on')} AS review_on, details
       FROM plan_records WHERE id = $1 AND project_id = $2 FOR UPDATE`, [id, project.id],
    );
    if (!rows[0] || (rows[0].kind === 'stakeholder' && !may(ctx, 'edit_items'))) throw new NotFoundException('that register entry was not found');
    return rows[0] as RecordRow;
  }

  /** An owner has to be able to open the project. */
  private async owner(db: Queryable, project: ProjectRow, userId: string) {
    const { rows } = await db.query(
      `SELECT 1 FROM users WHERE id = $1 AND workspace_id = $2 AND deactivated_at IS NULL AND 'browse' = ANY(project_permissions($3, id))`,
      [userId, project.workspace_id, project.id],
    );
    if (!rows[0]) throw new BadRequestException('the owner must be someone who can open this project');
  }

  private async link(db: Queryable, ctx: RequestContext, project: ProjectRow, recordId: string, refs: string[]) {
    const ids: string[] = [];
    for (const ref of refs) {
      const { project: theirs, item } = await this.items.resolve(db, ctx, ref);
      if (theirs.id !== project.id) throw new BadRequestException(`${ref} is in another project`);
      ids.push(item.id);
    }
    await db.query('DELETE FROM plan_record_items WHERE record_id = $1 AND work_item_id <> ALL($2::uuid[])', [recordId, ids]);
    await db.query('INSERT INTO plan_record_items (record_id, work_item_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [recordId, ids]);
  }

  async createRecord(ctx: PlanCaller, key: string, dto: CreateRecordDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('give it a title');
    const details = mergeDetails(dto.kind, {}, dto.details);
    const id = await this.db.tx(async (tx) => {
      await tx.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [project.id]); // one number at a time
      if (dto.ownerId) await this.owner(tx, project, dto.ownerId);
      const { rows } = await tx.query(
        `INSERT INTO plan_records (project_id, kind, number, title, description, status, owner_id, review_on, details, created_by)
         VALUES ($1, $2, (SELECT COALESCE(max(number), 0) + 1 FROM plan_records WHERE project_id = $1 AND kind = $2), $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [project.id, dto.kind, title, dto.description?.trim() ?? '', RECORD_STATUSES[dto.kind][0], dto.ownerId ?? null, dto.reviewOn ?? null, JSON.stringify(details), ctx.actor],
      );
      if (dto.items?.length) await this.link(tx, ctx, project, rows[0].id, dto.items);
      await recordHistory(tx, { projectId: project.id, entityType: 'plan_record', entityId: rows[0].id, actor: ctx.actor, action: 'created', changes: { kind: dto.kind, title } });
      return rows[0].id as string;
    });
    this.changed(ctx, project, 'plan.record_created', id);
    return (await this.records(ctx, key, undefined, id))[0];
  }

  async updateRecord(ctx: PlanCaller, key: string, id: string, dto: UpdateRecordDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const before = await this.record(tx, ctx, project, id);
      // What was approved must stay what was approved.
      if (before.kind === 'change' && before.status !== 'proposed' && (dto.details || dto.title !== undefined || dto.description !== undefined)) {
        throw new ConflictException('this change request has an answer already; raise a new one instead of editing it');
      }
      if (dto.title !== undefined && !dto.title.trim()) throw new BadRequestException('give it a title');
      const problem = dto.status !== undefined ? statusProblem(before.kind, before.status, dto.status) : null;
      if (problem) throw new BadRequestException(problem);
      if (dto.ownerId) await this.owner(tx, project, dto.ownerId);
      if (dto.details && 'costImpact' in dto.details && before.details.costImpact !== undefined && !may(ctx, 'manage_plan')) {
        throw new ForbiddenException('only someone who manages the plan can change a cost that is already set');
      }
      const next = {
        title: dto.title?.trim(), description: dto.description?.trim(), status: dto.status, owner_id: dto.ownerId, review_on: dto.reviewOn,
        details: dto.details ? mergeDetails(before.kind, before.details, dto.details) : undefined,
      };
      const changes = diff(before as unknown as Record<string, unknown>, next);
      const columns = Object.keys(changes);
      if (columns.length) {
        await tx.query(
          `UPDATE plan_records SET ${columns.map((c, n) => `${c} = $${n + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
          [id, ...columns.map((c) => (c === 'details' ? JSON.stringify(next.details) : changes[c].to))],
        );
      }
      if (dto.items) await this.link(tx, ctx, project, id, dto.items);
      if (columns.length || dto.items) {
        await recordHistory(tx, { projectId: project.id, entityType: 'plan_record', entityId: id, actor: ctx.actor, action: 'updated', changes: { ...changes, ...(dto.items ? { items: dto.items } : {}) } });
      }
    });
    this.changed(ctx, project, 'plan.record_updated', id);
    return (await this.records(ctx, key, undefined, id))[0];
  }

  async removeRecord(ctx: PlanCaller, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const before = await this.record(tx, ctx, project, id);
      if (before.kind === 'change' && before.status !== 'proposed') throw new ConflictException('a change request that has an answer stays in the register');
      await tx.query('DELETE FROM plan_records WHERE id = $1', [id]);
      await recordHistory(tx, { projectId: project.id, entityType: 'plan_record', entityId: id, actor: ctx.actor, action: 'deleted', changes: { kind: before.kind, number: before.number, title: before.title } });
    });
    this.changed(ctx, project, 'plan.record_deleted', id);
    return { deleted: true };
  }

  /** A person's answer to a change request. An approved cost joins the budget. */
  async decide(ctx: PlanCaller, key: string, id: string, dto: DecideChangeDto) {
    if (ctx.actor.startsWith('agent:')) throw new ForbiddenException('only a person can decide a change request, not an agent');
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const note = dto.note.trim();
    if (!note) throw new BadRequestException('say why');
    await this.db.tx(async (tx) => {
      const before = await this.record(tx, ctx, project, id);
      if (before.kind !== 'change') throw new BadRequestException('only change requests are approved or rejected');
      if (before.status !== 'proposed') throw new ConflictException(`this change request is already ${before.status}`);
      const status = dto.approve ? 'approved' : 'rejected';
      await tx.query('UPDATE plan_records SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4, updated_at = now() WHERE id = $1', [id, status, ctx.actor, note]);
      await recordHistory(tx, { projectId: project.id, entityType: 'plan_record', entityId: id, actor: ctx.actor, action: status, changes: { note } });
    });
    this.changed(ctx, project, 'plan.change_decided', id);
    return (await this.records(ctx, key, undefined, id))[0];
  }

  /** Makes a task that carries out an entry, linked to it, so the answer to a risk is planned like other work. */
  async createWork(ctx: PlanCaller, key: string, id: string, title: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const record = await this.db.tx((tx) => this.record(tx, ctx, project, id));
    if (record.kind === 'change' && record.status !== 'approved') throw new BadRequestException('approve the change request before planning its work');
    const label = `${RECORD_PREFIX[record.kind]}-${record.number}`;
    // Everyone in the project reads tickets, so a stakeholder's entry isn't quoted on one.
    const text = record.kind === 'stakeholder' ? '' : `\n\n${String(record.details.response ?? record.details.recommendation ?? record.details.reason ?? record.description)}`;
    const item = (await this.items.create(ctx, project.key, {
      type: 'task', title: title.trim(), description: `From ${label} in Registers.${text}`.trim(), labels: [`from-${record.kind}`],
    })) as { ref: string };
    await this.db.tx(async (tx) => {
      const { item: made } = await this.items.resolve(tx, ctx, item.ref);
      await tx.query('INSERT INTO plan_record_items (record_id, work_item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, made.id]);
      await recordHistory(tx, { projectId: project.id, entityType: 'plan_record', entityId: id, actor: ctx.actor, action: 'work_created', changes: { item: item.ref } });
    });
    this.changed(ctx, project, 'plan.record_updated', id);
    return (await this.records(ctx, key, undefined, id))[0];
  }

  // ---- plan pages ----

  async pages(project: ProjectRow) {
    const { rows } = await this.db.query(
      `SELECT x.kind, d.number, d.title, d.status, d.updated_at FROM plan_docs x JOIN doc_pages d ON d.id = x.page_id WHERE x.project_id = $1`, [project.id],
    );
    return (Object.keys(PAGE_INFO) as DocKind[]).map((kind) => {
      const p = rows.find((r) => r.kind === kind);
      return { kind, name: PAGE_INFO[kind].title, about: PAGE_INFO[kind].about, page: p ? { ref: `${project.key}-DOC-${p.number}`, title: p.title, status: p.status, updatedAt: p.updated_at } : null };
    });
  }

  /** What the page templates are filled with. */
  async pageFacts(project: ProjectRow): Promise<PageFacts> {
    const [goal, epics, releases, roles, records, progress, facts, bugs] = await Promise.all([
      this.db.query(`SELECT statement, measure FROM product_goals WHERE project_id = $1 AND state = 'active'`, [project.id]),
      this.db.query(`SELECT number, title FROM work_items WHERE project_id = $1 AND type = 'epic' ORDER BY status = 'done', rank NULLS LAST, number LIMIT 40`, [project.id]),
      this.db.query(`SELECT name, ${day('target_date')} AS date, status = 'released' AS released FROM releases WHERE project_id = $1 AND NOT archived ORDER BY target_date NULLS LAST, created_at LIMIT 20`, [project.id]),
      this.roles(project),
      this.db.query(`SELECT kind, number, title, status, details FROM plan_records WHERE project_id = $1 AND kind IN ('risk', 'change', 'lesson') ORDER BY number`, [project.id]),
      this.progress(project),
      this.db.query(
        `SELECT (SELECT count(*)::int FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL) AS cases, count(ac.id)::int AS criteria,
           count(ac.id) FILTER (WHERE EXISTS (SELECT 1 FROM criterion_coverage cc WHERE cc.criterion_id = ac.id))::int AS tested
         FROM acceptance_criteria ac JOIN work_items w ON w.id = ac.work_item_id WHERE w.project_id = $1`, [project.id]),
      this.db.query(`SELECT count(*)::int AS open, count(*) FILTER (WHERE severity = 'critical')::int AS critical FROM work_items WHERE project_id = $1 AND type = 'bug' AND status <> 'done'`, [project.id]),
    ]);
    const of = (kind: RecordKind) => (records.rows as RecordRow[]).filter((r) => r.kind === kind);
    const changes = of('change');
    return {
      key: project.key, name: project.name, today: today(), goal: goal.rows[0] ?? null,
      epics: epics.rows.map((e) => ({ ref: formatRef('item', project.key, e.number), title: e.title })),
      releases: releases.rows, roles,
      risks: of('risk').filter((r) => r.status === 'open')
        .map((r) => ({ label: `R-${r.number}`, title: r.title, score: riskScore(r.details)?.score ?? null, response: String(r.details.response ?? '') }))
        .sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).slice(0, 5),
      changes: {
        waiting: changes.filter((c) => c.status === 'proposed').length, rejected: changes.filter((c) => c.status === 'rejected').length,
        approved: changes.filter((c) => c.status === 'approved' || c.status === 'done').length,
      },
      lessons: of('lesson').map((l) => ({ type: String(l.details.type ?? ''), title: l.title, recommendation: String(l.details.recommendation ?? '') })),
      progress,
      quality: { cases: facts.rows[0].cases, criteria: facts.rows[0].criteria, criteriaTested: facts.rows[0].tested, openBugs: bugs.rows[0].open, criticalBugs: bugs.rows[0].critical },
    };
  }

  /** How many people hold each project role; no names. */
  async roles(project: ProjectRow): Promise<{ role: string; people: number }[]> {
    const { rows } = await this.db.query(
      `SELECT a.role, count(*)::int AS people FROM users u CROSS JOIN LATERAL project_access($1, u.id) a
       WHERE u.workspace_id = $2 AND u.deactivated_at IS NULL AND 'browse' = ANY(a.permissions) GROUP BY a.role ORDER BY 2 DESC, 1`, [project.id, project.workspace_id],
    );
    return rows as { role: string; people: number }[];
  }

  /** Writes a plan page from the project's data, or uses one that is there. */
  async setPage(ctx: PlanCaller, key: string, dto: PlanPageDto, markdown?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const info = PAGE_INFO[dto.kind];
    const number = dto.page
      ?? (await this.docs.create(ctx, key, { title: info.title, emoji: info.emoji, body: markdown ?? planPage(dto.kind, await this.pageFacts(project)) })).number;
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO plan_docs (project_id, kind, page_id) SELECT $1, $2, id FROM doc_pages WHERE project_id = $1 AND number = $3
         ON CONFLICT (project_id, kind) DO UPDATE SET page_id = EXCLUDED.page_id RETURNING page_id`, [project.id, dto.kind, number],
      );
      if (!rows[0]) throw new NotFoundException(`${project.key}-DOC-${number} not found`);
      await recordHistory(tx, { projectId: project.id, entityType: 'project_plan', entityId: project.id, actor: ctx.actor, action: 'page_set', changes: { kind: dto.kind, page: number } });
    });
    this.changed(ctx, project, 'plan.page_set', project.id);
    return { kind: dto.kind, ref: `${project.key}-DOC-${number}`, title: info.title };
  }

  // ---- money and baselines ----

  async progress(project: ProjectRow) {
    const { rows } = await this.db.query(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE w.status = 'done')::int AS done, count(*) FILTER (WHERE w.story_points IS NOT NULL)::int AS sized,
         COALESCE(sum(w.story_points), 0)::float AS points, COALESCE(sum(w.story_points) FILTER (WHERE w.status = 'done'), 0)::float AS points_done
       FROM work_items w WHERE w.project_id = $1 AND ${COUNTED}`, [project.id],
    );
    const r = rows[0];
    // Points say more than counts, once most of the work has them.
    const byPoints = r.points > 0 && r.sized / r.total >= 0.8;
    return {
      total: r.total as number, done: r.done as number, points: r.points as number, pointsDone: r.points_done as number,
      by: byPoints ? ('points' as const) : ('items' as const), complete: byPoints ? r.points_done / r.points : r.total ? r.done / r.total : 0,
    };
  }

  private async sums(project: ProjectRow) {
    const { rows } = await this.db.query(
      `SELECT b.currency, b.hourly_rate::float AS rate, b.contingency::float AS contingency, ${day('b.starts_on')} AS starts_on, ${day('b.ends_on')} AS ends_on, b.updated_by, b.updated_at,
         (SELECT COALESCE(sum(amount), 0)::float FROM plan_costs WHERE project_id = $1 AND kind = 'planned') AS planned,
         (SELECT COALESCE(sum(amount), 0)::float FROM plan_costs WHERE project_id = $1 AND kind = 'actual') AS spent,
         (SELECT COALESCE(sum((details->>'costImpact')::numeric), 0)::float FROM plan_records WHERE project_id = $1 AND kind = 'change' AND status IN ('approved', 'done')) AS changes,
         (SELECT COALESCE(sum(l.minutes), 0)::float / 60 FROM item_worklogs l JOIN work_items w ON w.id = l.work_item_id WHERE w.project_id = $1) AS hours
       FROM (SELECT 1) one LEFT JOIN plan_budgets b ON b.project_id = $1`, [project.id],
    );
    const r = rows[0];
    const people = Math.round(r.hours * (r.rate ?? 0) * 100) / 100;
    return {
      settings: { currency: r.currency ?? 'USD', hourlyRate: r.rate ?? 0, contingency: r.contingency ?? 0, startsOn: r.starts_on ?? null, endsOn: r.ends_on ?? null, updatedBy: r.updated_by ?? null, updatedAt: r.updated_at ?? null },
      planned: r.planned as number, changes: r.changes as number, budget: Math.max(0, r.planned + r.changes), recorded: r.spent as number,
      hours: Math.round(r.hours * 10) / 10, people, actual: r.spent + people,
    };
  }

  async budget(ctx: PlanCaller, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [sums, progress, costs, estimate] = await Promise.all([
      this.sums(project), this.progress(project),
      this.db.query(`SELECT id, kind, category, title, amount::float AS amount, ${day('spent_on')} AS spent_on, created_by, created_at FROM plan_costs WHERE project_id = $1 ORDER BY kind, spent_on DESC NULLS LAST, created_at DESC`, [project.id]),
      this.db.query(`SELECT COALESCE(sum(estimate_minutes), 0)::float / 60 AS hours FROM work_items WHERE project_id = $1`, [project.id]),
    ]);
    const { settings, ...money } = sums;
    return {
      settings, ...money, estimatedHours: Math.round(estimate.rows[0].hours * 10) / 10, progress, costs: costs.rows,
      value: earnedValue({ budget: sums.budget, actual: sums.actual, complete: progress.complete, startsOn: settings.startsOn, endsOn: settings.endsOn, today: today() }),
    };
  }

  async setBudget(ctx: PlanCaller, key: string, dto: BudgetDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT currency, hourly_rate::float AS hourly_rate, contingency::float AS contingency, ${day('starts_on')} AS starts_on, ${day('ends_on')} AS ends_on FROM plan_budgets WHERE project_id = $1 FOR UPDATE`, [project.id]);
      const before = rows[0] ?? { currency: 'USD', hourly_rate: 0, contingency: 0, starts_on: null, ends_on: null };
      const changes = diff(before, { currency: dto.currency, hourly_rate: dto.hourlyRate, contingency: dto.contingency, starts_on: dto.startsOn, ends_on: dto.endsOn });
      const next = { ...before, ...Object.fromEntries(Object.entries(changes).map(([k, c]) => [k, c.to])) };
      if (next.starts_on && next.ends_on && next.ends_on <= next.starts_on) throw new BadRequestException('the project must end after it starts');
      await tx.query(
        `INSERT INTO plan_budgets (project_id, currency, hourly_rate, contingency, starts_on, ends_on, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (project_id) DO UPDATE SET currency = $2, hourly_rate = $3, contingency = $4, starts_on = $5, ends_on = $6, updated_by = $7, updated_at = now()`,
        [project.id, next.currency, next.hourly_rate, next.contingency, next.starts_on, next.ends_on, ctx.actor],
      );
      await recordHistory(tx, { projectId: project.id, entityType: 'project_plan', entityId: project.id, actor: ctx.actor, action: 'budget_set', changes });
    });
    this.changed(ctx, project, 'plan.budget', project.id);
    return this.budget(ctx, key);
  }

  async addCost(ctx: PlanCaller, key: string, dto: CostDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (!dto.title.trim()) throw new BadRequestException('say what the cost is for');
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        'INSERT INTO plan_costs (project_id, kind, category, title, amount, spent_on, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
        [project.id, dto.kind, dto.category, dto.title.trim(), dto.amount, dto.spentOn ?? (dto.kind === 'actual' ? today() : null), ctx.actor],
      );
      await recordHistory(tx, { projectId: project.id, entityType: 'plan_cost', entityId: rows[0].id, actor: ctx.actor, action: 'created', changes: { ...dto } });
    });
    this.changed(ctx, project, 'plan.budget', project.id);
    return this.budget(ctx, key);
  }

  async removeCost(ctx: PlanCaller, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query('DELETE FROM plan_costs WHERE id = $1 AND project_id = $2 RETURNING kind, category, title, amount::float AS amount', [id, project.id]);
      if (!rows[0]) throw new NotFoundException('that cost was not found');
      await recordHistory(tx, { projectId: project.id, entityType: 'plan_cost', entityId: id, actor: ctx.actor, action: 'deleted', changes: rows[0] });
    });
    this.changed(ctx, project, 'plan.budget', project.id);
    return this.budget(ctx, key);
  }

  private async snapshot(project: ProjectRow): Promise<Snapshot> {
    const [items, progress, releases, sums] = await Promise.all([
      this.db.query(`SELECT COALESCE(array_agg(w.number ORDER BY w.number), '{}') AS numbers FROM work_items w WHERE w.project_id = $1 AND ${COUNTED}`, [project.id]),
      this.progress(project),
      this.db.query(`SELECT id, name, ${day('target_date')} AS date FROM releases WHERE project_id = $1 AND NOT archived ORDER BY created_at`, [project.id]),
      this.sums(project),
    ]);
    return { items: items.rows[0].numbers, points: progress.points, releases: releases.rows, endsOn: sums.settings.endsOn, budget: sums.budget };
  }

  /** The newest baseline and what moved since. Money shows only to people who manage the plan. */
  private async baseline(ctx: PlanCaller, project: ProjectRow) {
    const { rows } = await this.db.query('SELECT number, note, snapshot, created_by, created_at FROM plan_baselines WHERE project_id = $1 ORDER BY number DESC LIMIT 1', [project.id]);
    if (!rows[0]) return null;
    const { snapshot, ...b } = rows[0] as { number: number; note: string; snapshot: Snapshot; created_by: string; created_at: string };
    const { added, removed, budget, ...moved } = drift(snapshot, await this.snapshot(project));
    // The newest twenty; the count says how many there are.
    const show = (numbers: number[]) => ({ count: numbers.length, refs: numbers.slice(-20).reverse().map((n) => formatRef('item', project.key, n)) });
    return { ...b, items: snapshot.items.length, points: snapshot.points, since: { ...moved, added: show(added), removed: show(removed), budget: may(ctx, 'manage_plan') ? budget : null } };
  }

  async saveBaseline(ctx: PlanCaller, key: string, note = '') {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const snapshot = await this.snapshot(project);
    if (!snapshot.items.length) throw new BadRequestException('there is no work to put in a baseline yet');
    await this.db.tx(async (tx) => {
      await tx.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [project.id]);
      const { rows } = await tx.query(
        `INSERT INTO plan_baselines (project_id, number, note, snapshot, created_by)
         VALUES ($1, (SELECT COALESCE(max(number), 0) + 1 FROM plan_baselines WHERE project_id = $1), $2, $3, $4) RETURNING id, number`,
        [project.id, note.trim(), JSON.stringify(snapshot), ctx.actor],
      );
      await recordHistory(tx, { projectId: project.id, entityType: 'plan_baseline', entityId: rows[0].id, actor: ctx.actor, action: 'created', changes: { number: rows[0].number, note } });
    });
    this.changed(ctx, project, 'plan.baseline', project.id);
    return this.overview(ctx, key);
  }
}
