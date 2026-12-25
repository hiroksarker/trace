import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { PERMISSION_INFO, type Permission } from '../access/permissions.js';
import { AiService } from '../ai/ai.service.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { TestingService } from '../testing/testing.service.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import {
  AREAS, cleanDocs, cleanTests, cleanWork, DocsSchema, pagesFor, planPrompt, planSystem, TestsSchema, WorkSchema, type Draft, type Known, type PlanContext,
} from './draft.js';
import type { PlanDraftDto } from './plan.dto.js';
import { may, PlanService, type PlanCaller } from './plan.service.js';
import { assess, type Area } from './pmbok.js';
import { RECORD_PREFIX, type Details, type RecordKind } from './records.js';

/** What accepting each kind of draft takes, the same as making it by hand. */
const ACCEPT_NEEDS: Record<Draft['kind'], Permission> = { record: 'edit_items', item: 'create_items', page: 'edit_items', case: 'manage_tests' };
/** Drafts that may wait at once, so asking again and again can't bury the ones worth reading. */
const MAX_PENDING = 100;

type DraftRow = Draft & { id: string; area: Area; status: string; model: string; created_by: string; created_at: string; result: string | null };

/** AI drafts for the plan, in three areas: work, docs and tests. The model proposes; a person accepts. */
@Injectable()
export class PlanDraftsService {
  constructor(
    private readonly db: DbService,
    private readonly ai: AiService,
    private readonly plan: PlanService,
    private readonly items: WorkItemsService,
    private readonly testing: TestingService,
  ) {}

  private async context(project: ProjectRow, dto: PlanDraftDto): Promise<{ context: PlanContext; known: Known }> {
    const [facts, tailoring, page, roles, epics, stories, records, tests, retros, waiting] = await Promise.all([
      this.plan.facts(project), this.plan.tailoring(project), this.plan.pageFacts(project), this.plan.roles(project),
      this.db.query(`SELECT number, title, description, status FROM work_items WHERE project_id = $1 AND type = 'epic' ORDER BY status = 'done', updated_at DESC LIMIT 40`, [project.id]),
      this.db.query(
        `SELECT w.number, w.title, w.status, ARRAY(SELECT ac.text FROM acceptance_criteria ac WHERE ac.work_item_id = w.id ORDER BY ac.position LIMIT 8) AS criteria,
           (SELECT count(*)::int FROM (SELECT test_case_id FROM case_items WHERE work_item_id = w.id
             UNION SELECT cc.test_case_id FROM criterion_coverage cc JOIN acceptance_criteria ac ON ac.id = cc.criterion_id WHERE ac.work_item_id = w.id) t) AS tests
         FROM work_items w WHERE w.project_id = $1 AND w.type IN ('story', 'task') AND w.status <> 'done' AND w.description NOT LIKE 'From %-% in Registers.%'
         ORDER BY w.type = 'story' DESC, w.rank NULLS LAST, w.updated_at DESC LIMIT 60`, [project.id]),
      this.db.query(`SELECT kind, number, title, status, details->>'response' AS response FROM plan_records WHERE project_id = $1 ORDER BY kind, number DESC LIMIT 150`, [project.id]),
      this.db.query('SELECT title FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100', [project.id]),
      this.db.query(`SELECT retro->>'improve' AS improve FROM sprints WHERE project_id = $1 AND retro->>'improve' <> '' ORDER BY completed_at DESC NULLS LAST LIMIT 5`, [project.id]),
      this.db.query(`SELECT payload->>'title' AS title FROM plan_drafts WHERE project_id = $1 AND status = 'pending'`, [project.id]),
    ]);
    const ref = (n: number) => formatRef('item', project.key, n);
    const label = (r: { kind: RecordKind; number: number }) => `${RECORD_PREFIX[r.kind]}-${r.number}`;
    const gaps = assess(facts, tailoring).filter((p) => (dto.processes?.length ? dto.processes.includes(p.id) : p.next.length > 0));
    return {
      context: {
        key: project.key, name: project.name, today: page.today, goal: page.goal,
        epics: epics.rows.map((e) => ({ ...e, ref: ref(e.number) })), stories: stories.rows.map((s) => ({ ...s, ref: ref(s.number) })),
        releases: page.releases, records: records.rows.map((r) => ({ ...r, label: label(r), response: r.response ?? undefined })), roles, retros: retros.rows,
        tests: tests.rows.map((t) => t.title), gaps: gaps.map((g) => ({ id: g.id, name: g.name, next: g.next })), pages: pagesFor(dto.processes, facts.docs),
        notes: dto.notes?.trim() ?? '',
      },
      known: {
        titles: [...epics.rows, ...stories.rows, ...records.rows, ...tests.rows, ...waiting.rows].map((r) => r.title as string),
        epics: epics.rows.map((e) => ref(e.number)), items: [...epics.rows, ...stories.rows].map((i) => ref(i.number)),
        risks: (records.rows as { kind: RecordKind; number: number; status: string }[]).filter((r) => r.kind === 'risk' && r.status === 'open').map(label),
      },
    };
  }

  /** Asks for drafts, one request per area at the same time. An area that fails doesn't lose the others. */
  async draft(ctx: PlanCaller, key: string, dto: PlanDraftDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows: waiting } = await this.db.query(`SELECT count(*)::int AS n FROM plan_drafts WHERE project_id = $1 AND status = 'pending'`, [project.id]);
    if (waiting[0].n >= MAX_PENDING) throw new ConflictException(`${waiting[0].n} drafts are waiting; accept or dismiss some before asking for more`);
    const { context, known } = await this.context(project, dto);
    const areas = (dto.areas?.length ? AREAS.filter((a) => dto.areas!.includes(a)) : [...AREAS]).filter((a) => a !== 'docs' || context.pages.length > 0);
    if (!areas.length) throw new BadRequestException('every plan page is written already; pick work or tests, or one page to write again');

    const ask = async (area: Area) => {
      const common = { feature: `plan_${area}`, projectId: project.id, system: planSystem(area), prompt: planPrompt(area, context), task: `draft the ${area}` };
      if (area === 'work') {
        const r = await this.ai.ask(ctx, { ...common, schema: WorkSchema });
        return { ...cleanWork(r.output, known), model: r.model, callId: r.callId };
      }
      if (area === 'docs') {
        const r = await this.ai.ask(ctx, { ...common, schema: DocsSchema });
        return { ...cleanDocs(r.output, context.pages), model: r.model, callId: r.callId };
      }
      const r = await this.ai.ask(ctx, { ...common, schema: TestsSchema });
      return { ...cleanTests(r.output, known), model: r.model, callId: r.callId };
    };
    const answers = await Promise.allSettled(areas.map(ask));
    const failed = answers.flatMap((a, n) => (a.status === 'rejected' ? [{ area: areas[n], reason: a.reason as unknown }] : []));
    for (const f of failed) if (!(f.reason instanceof HttpException)) throw f.reason;
    if (failed.length === areas.length) throw failed[0].reason;

    await this.db.tx(async (tx) => {
      let count = 0;
      for (const [n, a] of answers.entries()) {
        if (a.status !== 'fulfilled') continue;
        for (const d of a.value.drafts) {
          // The clock's time, not the transaction's, so they list in the order the model gave.
          await tx.query('INSERT INTO plan_drafts (project_id, area, kind, payload, model, created_by, call_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())', [project.id, areas[n], d.kind, JSON.stringify(d.payload), a.value.model, ctx.actor, a.value.callId]);
          count++;
        }
      }
      await recordHistory(tx, { projectId: project.id, entityType: 'project_plan', entityId: project.id, actor: ctx.actor, action: 'ai_drafted', changes: { areas, drafts: count } });
    });
    return {
      ...(await this.list(ctx, key)),
      questions: answers.flatMap((a) => (a.status === 'fulfilled' ? a.value.questions : [])),
      failed: failed.map((f) => ({ area: f.area, message: (f.reason as HttpException).message })),
    };
  }

  async list(ctx: PlanCaller, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT id, area, kind, payload, status, model, created_by, created_at, result FROM plan_drafts WHERE project_id = $1 AND status = 'pending' ORDER BY created_at, id`, [project.id]);
    return { drafts: (rows as DraftRow[]).map((d) => ({ ...d, canAccept: may(ctx, ACCEPT_NEEDS[d.kind]) })) };
  }

  private async load(ctx: PlanCaller, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query('SELECT * FROM plan_drafts WHERE id = $1 AND project_id = $2', [id, project.id]);
    if (!rows[0]) throw new NotFoundException('that draft was not found');
    return { project, draft: rows[0] as DraftRow };
  }

  /** Moves a waiting draft on; false when someone was faster. */
  private async settle(id: string, status: 'accepted' | 'rejected', actor: string) {
    const { rowCount } = await this.db.query(`UPDATE plan_drafts SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1 AND status = 'pending'`, [id, status, actor]);
    return rowCount === 1;
  }

  /** Makes the real thing from a draft: a register entry, a work item, a page or a test case. */
  async accept(ctx: PlanCaller, key: string, id: string, title?: string) {
    if (ctx.actor.startsWith('agent:')) throw new ForbiddenException('only a person can accept a draft, not an agent');
    const { project, draft } = await this.load(ctx, key, id);
    const needs = ACCEPT_NEEDS[draft.kind];
    if (!may(ctx, needs)) throw new ForbiddenException(`you need the "${PERMISSION_INFO[needs].label}" permission in ${project.key}`);
    if (!(await this.settle(id, 'accepted', ctx.actor))) throw new ConflictException('someone already decided this draft');
    let result: string;
    try {
      result = await this.make(ctx, project, draft, title?.trim() || undefined);
    } catch (err) {
      // Put it back, so the person can try again.
      await this.db.query(`UPDATE plan_drafts SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE id = $1`, [id]);
      throw err;
    }
    const was = (draft.payload as { title?: string }).title;
    const edited = !!title?.trim() && was !== undefined && title.trim() !== was.trim();
    await this.db.query('UPDATE plan_drafts SET result = $2, edited = $3 WHERE id = $1', [id, result, edited]);
    return { id, kind: draft.kind, result };
  }

  private async make(ctx: PlanCaller, project: ProjectRow, d: DraftRow, title?: string): Promise<string> {
    if (d.kind === 'record') {
      const r = await this.plan.createRecord(ctx, project.key, { kind: d.payload.record, title: title ?? d.payload.title, description: d.payload.description, details: d.payload.details as Details });
      return r.label;
    }
    if (d.kind === 'item') {
      const item = await this.items.create(ctx, project.key, {
        type: d.payload.type, title: title ?? d.payload.title, description: d.payload.description, labels: ['ai-drafted'],
        ...(d.payload.criteria.length ? { criteria: d.payload.criteria } : {}), ...(d.payload.parent ? { parentRef: d.payload.parent } : {}),
      });
      return (item as { ref: string }).ref;
    }
    if (d.kind === 'page') return (await this.plan.setPage(ctx, project.key, { kind: d.payload.page }, d.payload.markdown)).ref;
    const p = d.payload;
    // A test for a risk also belongs to the work that answers it, so the register can show how that work tests.
    const linked = p.risk
      ? (await this.db.query(
        `SELECT w.number FROM plan_records r JOIN plan_record_items i ON i.record_id = r.id JOIN work_items w ON w.id = i.work_item_id
         WHERE r.project_id = $1 AND r.kind = 'risk' AND r.number = $2`, [project.id, Number(p.risk.split('-').pop())])).rows.map((r) => formatRef('item', project.key, r.number))
      : [];
    const made = await this.testing.createCase(ctx, project.key, {
      title: title ?? p.title, preconditions: p.preconditions, steps: p.steps, priority: p.priority, tags: ['ai-drafted'],
      ...(p.risk ? { objective: `Guards against ${p.risk}` } : {}), itemRefs: [...new Set([...(p.item ? [p.item] : []), ...linked])],
    });
    // And a risk nobody has linked yet takes the story its test is about.
    if (p.risk && p.item && !linked.length) {
      await this.db.query(
        `INSERT INTO plan_record_items (record_id, work_item_id) SELECT r.id, w.id FROM plan_records r JOIN work_items w ON w.project_id = r.project_id AND w.number = $3
         WHERE r.project_id = $1 AND r.kind = 'risk' AND r.number = $2 ON CONFLICT DO NOTHING`, [project.id, Number(p.risk.split('-').pop()), Number(p.item.split('-').pop())]);
    }
    return made.ref;
  }

  async reject(ctx: PlanCaller, key: string, id: string) {
    await this.load(ctx, key, id);
    if (!(await this.settle(id, 'rejected', ctx.actor))) throw new ConflictException('someone already decided this draft');
    return { id, rejected: true };
  }
}
