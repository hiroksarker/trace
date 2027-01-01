import { Injectable } from '@nestjs/common';
import { browsable } from '../access/access.guard.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { JiraService } from '../import/jira.service.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import { AiService } from './ai.service.js';
import type { DesignRequestDto } from './ai.dto.js';
import { loadFeedback } from './feedback.js';
import {
  buildDesignPrompt,
  checkDesign,
  cleanDesign,
  DESIGN_SYSTEM_PROMPT,
  pageLinks,
  type RequirementSource,
  type SkippedSource,
  TestDesignSchema,
} from './requirements.js';

/** Links between items that describe the requirement; a bug found in the ticket does not. */
const REQUIREMENT_LINKS = ['relates', 'blocks', 'clones', 'duplicates'];
const MAX_LINKED = 10;

const presentDesign = (itemRef: string, row: any) =>
  row && {
    id: row.id,
    item: itemRef,
    model: row.model,
    createdBy: row.created_by,
    createdAt: row.created_at,
    sources: row.sources,
    analysis: row.analysis,
    gate: row.gate,
  };

const presentDraft = (itemRef: string, row: any) => ({
  id: row.id,
  item: itemRef,
  status: row.status,
  model: row.model,
  designId: row.design_id,
  createdAt: row.created_at,
  decidedBy: row.decided_by,
  resultId: row.result_id,
  ...row.payload,
});

/**
 * The "Generate from requirements" page: reads everything a ticket's requirement lives in,
 * asks the model for an analysis and cases in the qa_agent way, checks them with the gate,
 * and queues the cases as drafts a person accepts one by one.
 */
@Injectable()
export class TestDesignService {
  constructor(
    private readonly db: DbService,
    private readonly items: WorkItemsService,
    private readonly ai: AiService,
    private readonly jira: JiraService,
  ) {}

  /** Everything the requirement is read from, without asking the model: shown before generating. */
  async sources(ctx: RequestContext, ref: string, dto: DesignRequestDto) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const itemRef = formatRef('item', project.key, item.number);
    const [{ rows: criteria }, { rows: parent }, { rows: linked }, { rows: ext }] = await Promise.all([
      this.db.query('SELECT id, text FROM acceptance_criteria WHERE work_item_id = $1 ORDER BY position', [item.id]),
      this.db.query(
        `SELECT p.key, w.number, w.type, w.title, w.description FROM work_items w JOIN projects p ON p.id = w.project_id
         WHERE w.id = $1 AND ${browsable(ctx.userId)}`,
        [item.parent_id],
      ),
      this.db.query(
        `SELECT DISTINCT ON (w.id) p.key, w.number, w.type, w.title, w.description, l.link_type
         FROM work_item_links l
         JOIN work_items w ON w.id = CASE WHEN l.source_id = $1 THEN l.target_id ELSE l.source_id END
         JOIN projects p ON p.id = w.project_id
         WHERE (l.source_id = $1 OR l.target_id = $1) AND l.link_type = ANY($2) AND p.workspace_id = $3 AND ${browsable(ctx.userId)}
         ORDER BY w.id LIMIT ${MAX_LINKED}`,
        [item.id, REQUIREMENT_LINKS, ctx.workspaceId],
      ),
      this.db.query(
        `SELECT external_key FROM external_refs WHERE entity_id = $1 AND source = 'jira' AND entity_type = 'work_item' LIMIT 1`,
        [item.id],
      ),
    ]);

    const sources: RequirementSource[] = [
      {
        kind: 'ticket',
        label: `${itemRef} ${item.title}`,
        ref: itemRef,
        text: item.description || '',
      },
    ];
    if (parent[0]) {
      const p = parent[0];
      const r = formatRef('item', p.key, p.number);
      sources.push({ kind: 'parent', label: `${r} ${p.title} (${p.type})`, ref: r, text: p.description || '' });
    }
    for (const l of linked) {
      const r = formatRef('item', l.key, l.number);
      sources.push({ kind: 'linked_item', label: `${r} ${l.title} (${l.link_type.replace('_', ' ')})`, ref: r, text: l.description || '' });
    }

    const jiraKey = ext[0]?.external_key ?? null;
    const urls = [...new Set([...pageLinks(item.description || ''), ...(dto.pages ?? []).map((u) => u.trim()).filter(Boolean)])];
    const skipped: SkippedSource[] = [];
    if (urls.length || jiraKey) {
      const read = await this.jira.requirementPages(ctx.workspaceId, jiraKey, urls).catch((err: Error) => {
        skipped.push({ label: 'Wiki pages', reason: err.message });
        return { pages: [], skipped: [] };
      });
      for (const p of read.pages) sources.push({ kind: 'page', label: p.title, ref: p.url, text: p.text });
      skipped.push(...read.skipped);
    }
    if (dto.notes?.trim()) sources.push({ kind: 'notes', label: 'Notes added here', text: dto.notes.trim() });

    return {
      item: itemRef,
      title: item.title,
      type: item.type,
      criteria: criteria.map((c) => c.text as string),
      criterionIds: criteria.map((c) => c.id as string),
      jiraKey,
      sources,
      skipped,
      project,
      workItem: item,
    };
  }

  /** The preview a person sees before generating: what will be read, and what can't be. */
  async preview(ctx: RequestContext, ref: string, dto: DesignRequestDto) {
    const s = await this.sources(ctx, ref, dto);
    return {
      item: s.item,
      title: s.title,
      type: s.type,
      criteria: s.criteria,
      jiraKey: s.jiraKey,
      sources: s.sources.map((x) => ({ ...x, chars: x.text.length, text: x.text.slice(0, 1200) })),
      skipped: s.skipped,
    };
  }

  /** Reads the requirement, asks the model for a design, gates it and queues its cases. */
  async generate(ctx: RequestContext, ref: string, dto: DesignRequestDto) {
    const s = await this.sources(ctx, ref, dto);
    const surfaces = (dto.surfaces ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 6);
    if (!surfaces.length) surfaces.push('Web');
    const { rows: existing } = await this.db.query(
      `SELECT DISTINCT t.title FROM test_cases t
       JOIN criterion_coverage cc ON cc.test_case_id = t.id
       JOIN acceptance_criteria c ON c.id = cc.criterion_id
       WHERE c.work_item_id = $1 AND t.deleted_at IS NULL
       UNION
       SELECT payload->>'title' FROM ai_drafts WHERE work_item_id = $1 AND status = 'pending'`,
      [s.workItem.id],
    );
    const result = await this.ai.ask(ctx, {
      feature: 'design_tests',
      projectId: s.project.id,
      schema: TestDesignSchema,
      system: DESIGN_SYSTEM_PROMPT,
      prompt: buildDesignPrompt({
        ref: s.item, type: s.type, title: s.title, criteria: s.criteria, sources: s.sources, surfaces,
        existingTests: existing.map((e) => e.title),
        feedback: await loadFeedback(this.db, s.project.id),
      }),
      task: "design tests from this ticket's requirements",
    });
    const design = cleanDesign(result.output, s.criteria, surfaces);
    const gate = checkDesign(design);
    const sourceList = s.sources.map((x) => ({ kind: x.kind, label: x.label, ref: x.ref ?? null, chars: x.text.length }));

    const { row, drafts } = await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO test_designs (project_id, work_item_id, sources, analysis, gate, model, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          s.project.id, s.workItem.id, JSON.stringify({ read: sourceList, skipped: s.skipped, surfaces }),
          design.analysis, gate, result.model, ctx.actor,
        ],
      );
      const drafts = [];
      for (const [i, c] of design.cases.entries()) {
        const ticketAcs = c.traces_to
          .filter((id) => /^AC-\d+$/.test(id))
          .map((id) => Number(id.slice(3)))
          .filter((n) => n <= s.criteria.length);
        const payload = {
          title: c.title,
          preconditions: c.preconditions,
          steps: c.steps,
          kind: c.kind,
          priority: c.priority,
          criteria: ticketAcs,
          criterionIds: ticketAcs.map((n) => s.criterionIds[n - 1]),
          tracesTo: c.traces_to,
          oracle: c.oracle,
          motivatingRisk: c.motivating_risk,
          findings: gate.findings.filter((f) => f.case === i).map((f) => ({ level: f.level, rule: f.rule, message: f.message })),
        };
        const { rows: inserted } = await tx.query(
          // clock_timestamp, not now(): drafts of one design keep the order the gate sorted them in.
          `INSERT INTO ai_drafts (project_id, work_item_id, kind, payload, model, created_by, design_id, call_id, created_at)
           VALUES ($1, $2, 'test_case', $3, $4, $5, $6, $7, clock_timestamp()) RETURNING *`,
          [s.project.id, s.workItem.id, payload, result.model, ctx.actor, rows[0].id, result.callId],
        );
        drafts.push(inserted[0]);
      }
      await recordHistory(tx, {
        projectId: s.project.id, entityType: 'work_item', entityId: s.workItem.id, actor: ctx.actor,
        action: 'ai_tests_designed',
        changes: { model: result.model, drafts: drafts.length, verdict: gate.verdict, sources: sourceList.length },
      });
      return { row: rows[0], drafts };
    });

    return { design: presentDesign(s.item, row), drafts: drafts.map((d) => presentDraft(s.item, d)) };
  }

  /** The latest design for a ticket and the cases still waiting from it. */
  async latest(ctx: RequestContext, ref: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const itemRef = formatRef('item', project.key, item.number);
    const { rows } = await this.db.query(
      'SELECT * FROM test_designs WHERE work_item_id = $1 ORDER BY created_at DESC LIMIT 1',
      [item.id],
    );
    if (!rows[0]) return { design: null, drafts: [] };
    const { rows: drafts } = await this.db.query(
      `SELECT d.*, p.key || '-TC-' || t.number AS case_ref FROM ai_drafts d
       LEFT JOIN test_cases t ON t.id = d.result_id LEFT JOIN projects p ON p.id = t.project_id
       WHERE d.design_id = $1 ORDER BY d.created_at, d.id`,
      [rows[0].id],
    );
    return {
      design: presentDesign(itemRef, rows[0]),
      drafts: drafts.map((d) => ({ ...presentDraft(itemRef, d), caseRef: d.case_ref ?? null })),
    };
  }

  /** Tickets in a project with their latest design, for the page's list. */
  async recent(ctx: RequestContext, key: string) {
    const { rows } = await this.db.query(
      `SELECT DISTINCT ON (d.work_item_id) p.key, w.number, w.title, w.type, d.created_at, d.created_by, d.gate->>'verdict' AS verdict,
         (SELECT count(*) FROM ai_drafts a WHERE a.design_id = d.id AND a.status = 'pending')::int AS pending,
         (SELECT count(*) FROM ai_drafts a WHERE a.design_id = d.id AND a.status = 'accepted')::int AS accepted
       FROM test_designs d JOIN work_items w ON w.id = d.work_item_id JOIN projects p ON p.id = d.project_id
       WHERE p.key = $1 AND p.workspace_id = $2
       ORDER BY d.work_item_id, d.created_at DESC`,
      [key.toUpperCase(), ctx.workspaceId],
    );
    return rows
      .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
      .slice(0, 30)
      .map((r) => ({
        item: formatRef('item', r.key, r.number), title: r.title, type: r.type, at: r.created_at, by: r.created_by,
        verdict: r.verdict, pending: r.pending, accepted: r.accepted,
      }));
  }
}
