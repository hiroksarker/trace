import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { browsable } from '../access/access.guard.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { JiraService } from '../import/jira.service.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import { AiService } from './ai.service.js';
import type { DesignRequestDto, EditDesignDto } from './ai.dto.js';
import { loadFeedback } from './feedback.js';
import { ProjectFacts } from './project-facts.js';
import {
  type Analysis,
  buildDesignPrompt,
  checkDesign,
  cleanDesign,
  DESIGN_SYSTEM_PROMPT,
  pageLinks,
  type RequirementSource,
  type SkippedSource,
  TestDesignSchema,
} from './requirements.js';
import { applyEdit, caseOf, changesSince, difference, keepPeoplesWork, type ReadPage, type Snapshot } from './versions.js';

/** Links between items that describe the requirement; a bug found in the ticket does not. */
const REQUIREMENT_LINKS = ['relates', 'blocks', 'clones', 'duplicates'];
const MAX_LINKED = 10;

/** What `test_designs.sources` holds beside what was read. */
interface Stored {
  /** The ticket as it was, and the wiki pages as they were. */
  snapshot?: Snapshot;
  wiki?: ReadPage[];
  /** For a version a person made by editing: the version that was edited, and the design its drafts belong to. */
  editedFrom?: number;
  draftsFrom?: string;
}

/** A ticket's designs with their version: 1 is the first one made. */
const VERSIONS = `SELECT d.*, row_number() OVER (ORDER BY d.created_at, d.id)::int AS version FROM test_designs d WHERE d.work_item_id = $1`;

const presentDesign = (itemRef: string, row: any) => {
  const { snapshot: _, wiki: __, draftsFrom: ___, ...sources } = row.sources;
  return {
    id: row.id,
    version: row.version as number,
    item: itemRef,
    model: row.model,
    createdBy: row.created_by,
    createdAt: row.created_at,
    sources,
    analysis: row.analysis as Analysis,
    gate: row.gate,
  };
};

const presentDraft = (itemRef: string, row: any, known?: Set<string>) => ({
  id: row.id,
  item: itemRef,
  status: row.status,
  model: row.model,
  designId: row.design_id,
  createdAt: row.created_at,
  decidedBy: row.decided_by,
  resultId: row.result_id,
  ...row.payload,
  // A line a person took out of a later version is no longer there to trace to.
  ...(known ? { tracesTo: (row.payload.tracesTo ?? []).filter((id: string) => known.has(id)) } : {}),
  caseRef: row.case_ref ?? null,
});

const lineIds = (a: Analysis) => new Set([...a.acceptance_criteria, ...a.business_rules, ...a.must_never_happen].map((l) => l.id));

/**
 * The "Generate from requirements" page: reads everything a ticket's requirement lives in,
 * asks the model for an analysis and cases in the qa_agent way, checks them with the gate,
 * and queues the cases as drafts a person accepts one by one.
 * Each time makes a new version of the ticket's design, and so does a person's edit. Old versions stay.
 */
@Injectable()
export class TestDesignService {
  constructor(
    private readonly db: DbService,
    private readonly items: WorkItemsService,
    private readonly ai: AiService,
    private readonly jira: JiraService,
    private readonly facts: ProjectFacts,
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

    // Tickets chosen together with this one, so that what they share is seen.
    const others = [...new Set((dto.with ?? []).map((r) => r.toUpperCase()))].filter((r) => r !== itemRef && !sources.some((s) => s.ref === r));
    // The route checked that the person may open this project, and only this one.
    if (others.some((r) => !r.startsWith(`${project.key}-`))) throw new BadRequestException('tickets worked on together must be in the same project');
    for (const other of await Promise.all(others.map((r) => this.items.resolve(this.db, ctx, r)))) {
      const { rows } = await this.db.query<{ text: string }>('SELECT text FROM acceptance_criteria WHERE work_item_id = $1 ORDER BY position', [other.item.id]);
      const r = formatRef('item', other.project.key, other.item.number);
      sources.push({ kind: 'selected', label: `${r} ${other.item.title}`, ref: r, text: [other.item.description || '', ...rows.map((c) => `- ${c.text}`)].join('\n').trim() });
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

    const known = await this.facts.about(project, item.id, [item.title, item.description || '', ...criteria.map((c) => c.text), dto.notes ?? ''].join('\n'));
    sources.push(...known.sources.filter((k) => k.kind !== 'wiki' || !sources.some((x) => x.kind === 'page' && x.label === k.label)));

    return {
      item: itemRef,
      title: item.title,
      type: item.type,
      criteria: criteria.map((c) => c.text as string),
      criterionIds: criteria.map((c) => c.id as string),
      jiraKey,
      sources,
      skipped,
      checked: known.checked,
      wiki: known.wiki,
      tests: known.tests,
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
      checked: s.checked,
    };
  }

  /** Reads the requirement, asks the model for a design, gates it and queues its cases. */
  async generate(ctx: RequestContext, ref: string, dto: DesignRequestDto) {
    const s = await this.sources(ctx, ref, dto);
    const surfaces = (dto.surfaces ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 6);
    if (!surfaces.length) surfaces.push('Web');
    const newest = async () => (await this.db.query<{ analysis: Analysis }>(
      'SELECT analysis FROM test_designs WHERE work_item_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1', [s.workItem.id])).rows[0]?.analysis ?? null;
    const [{ rows: waiting }, before] = await Promise.all([
      // Drafts of the version before are replaced by this one, so they don't count as tests there are.
      this.db.query<{ title: string }>(
        `SELECT payload->>'title' AS title FROM ai_drafts WHERE work_item_id = $1 AND status = 'pending' AND design_id IS NULL`, [s.workItem.id]),
      newest(),
    ]);
    const lines = before ? [...before.acceptance_criteria.filter((c) => c.derived), ...before.business_rules, ...before.must_never_happen] : [];
    const result = await this.ai.ask(ctx, {
      feature: 'design_tests',
      projectId: s.project.id,
      schema: TestDesignSchema,
      system: DESIGN_SYSTEM_PROMPT,
      prompt: buildDesignPrompt({
        ref: s.item, type: s.type, title: s.title, criteria: s.criteria, sources: s.sources, surfaces,
        existingTests: waiting.map((e) => e.title),
        before: before ? { lines: lines.map((l) => l.text), written: lines.filter((l) => l.edited_by).map((l) => l.text), takenOut: before.taken_out ?? [] } : undefined,
        feedback: await loadFeedback(this.db, s.project.id),
      }),
      maxTokens: 21000,
      task: "design tests from this ticket's requirements",
    });
    // Someone may have changed the version before while the model was at work.
    const clean = cleanDesign(result.output, s.criteria, surfaces, s.tests);
    const { analysis, gone } = keepPeoplesWork(clean.analysis, await newest());
    const design = {
      analysis,
      cases: clean.cases
        .map((c) => ({ ...c, traces_to: c.traces_to.filter((id) => !gone.includes(id)) }))
        // A case that only checked what people took out goes with it.
        .filter((c, i) => c.traces_to.length || !clean.cases[i].traces_to.length),
    };
    const gate = checkDesign(design);
    const sourceList = s.sources.map((x) => ({ kind: x.kind, label: x.label, ref: x.ref ?? null, chars: x.text.length }));

    const id = await this.db.tx(async (tx) => {
      await tx.query(
        `UPDATE ai_drafts SET replaced_at = now() WHERE work_item_id = $1 AND status = 'pending' AND design_id IS NOT NULL AND replaced_at IS NULL`, [s.workItem.id]);
      const { rows } = await tx.query(
        `INSERT INTO test_designs (project_id, work_item_id, sources, analysis, gate, model, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          s.project.id, s.workItem.id,
          JSON.stringify({
            read: sourceList, skipped: s.skipped, surfaces, checked: s.checked, wiki: s.wiki,
            snapshot: { title: s.title, description: s.workItem.description || '', criteria: s.criteria },
          }),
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
      return rows[0].id as string;
    });

    return this.version(ctx, ref, id);
  }

  /**
   * One version of a ticket's design with its cases: the newest, or the one asked for. With every version there is,
   * what this one changed, and what changed in the requirement since the newest was made.
   */
  async version(ctx: RequestContext, ref: string, which?: number | string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const itemRef = formatRef('item', project.key, item.number);
    const { rows: all } = await this.db.query(`${VERSIONS} ORDER BY version DESC`, [item.id]);
    if (!all.length && which === undefined) return { design: null, drafts: [], versions: [], changes: [], difference: null };
    const at = which === undefined ? 0 : all.findIndex((v) => v.version === which || v.id === which);
    const row = all[at];
    if (!row) throw new NotFoundException(`${itemRef} has no version ${which}`);
    const newest: Stored = all[0].sources;
    const [drafts, { rows: criteria }, pages] = await Promise.all([
      this.draftsOf(row),
      this.db.query<{ text: string }>('SELECT text FROM acceptance_criteria WHERE work_item_id = $1 ORDER BY position', [item.id]),
      this.facts.pageVersions(project.id, newest.wiki),
    ]);
    const known = lineIds(row.analysis);
    return {
      design: presentDesign(itemRef, row),
      drafts: drafts.map((d) => presentDraft(itemRef, d, known)),
      versions: all.map((v) => ({
        version: v.version as number, at: v.created_at, by: v.created_by, verdict: v.gate.verdict, editedFrom: (v.sources as Stored).editedFrom ?? null,
      })),
      changes: changesSince(newest.snapshot, { title: item.title, description: item.description || '', criteria: criteria.map((c) => c.text) }, newest.wiki, pages),
      difference: all[at + 1] ? difference(all[at + 1].analysis, row.analysis) : null,
    };
  }

  /** The cases drafted for a version. One that a person made by editing keeps those of the version it came from. */
  private async draftsOf(row: { id: string; sources: Stored }, db: Queryable = this.db) {
    const { rows } = await db.query(
      `SELECT d.*, p.key || '-TC-' || t.number AS case_ref FROM ai_drafts d
       LEFT JOIN test_cases t ON t.id = d.result_id LEFT JOIN projects p ON p.id = t.project_id
       WHERE d.design_id = $1 ORDER BY d.created_at, d.id`,
      [row.sources.draftsFrom ?? row.id],
    );
    return rows;
  }

  /** A person changes what a design says: a new version, without AI. Its cases stay with the lines that are left. */
  async edit(ctx: RequestContext, ref: string, dto: EditDesignDto) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const id = await this.db.tx(async (tx) => {
      // One edit at a time, so that two people can't both change the same version.
      await tx.query('SELECT 1 FROM work_items WHERE id = $1 FOR UPDATE', [item.id]);
      const { rows: [base] } = await tx.query(`${VERSIONS} ORDER BY version DESC LIMIT 1`, [item.id]);
      if (!base) throw new NotFoundException(`${ref} has no design to change yet`);
      if (base.version !== dto.version) throw new ConflictException(`version ${base.version} was made in the meantime; read it before you change it`);
      const drafts = await this.draftsOf(base, tx);
      const traced = [...drafts.flatMap((d) => d.payload.tracesTo ?? []), ...((base.analysis as Analysis).tests ?? []).flatMap((t) => t.traces_to)];
      const analysis = applyEdit(base.analysis, dto, ctx.actor, traced);
      const known = lineIds(analysis);
      const cases = drafts.filter((d) => d.status !== 'rejected')
        .map((d) => caseOf(d.payload, (d.payload.tracesTo ?? []).filter((t: string) => known.has(t))));
      const sources: Stored = { ...base.sources, editedFrom: base.version, draftsFrom: base.sources.draftsFrom ?? base.id };
      const { rows } = await tx.query(
        `INSERT INTO test_designs (project_id, work_item_id, sources, analysis, gate, model, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp()) RETURNING id`,
        [project.id, item.id, JSON.stringify(sources), analysis, checkDesign({ analysis, cases }), base.model, ctx.actor]);
      const changed = difference(base.analysis, analysis);
      await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor, action: 'test_design_edited',
        changes: { version: base.version + 1, added: changed.added.length, removed: changed.removed.length },
      });
      return rows[0].id as string;
    });
    return this.version(ctx, ref, id);
  }

  /** Tickets in a project with their latest design, for the page's list. */
  async recent(ctx: RequestContext, key: string) {
    const { rows } = await this.db.query(
      `SELECT DISTINCT ON (d.work_item_id) p.key, w.number, w.title, w.type, d.created_at, d.created_by, d.gate->>'verdict' AS verdict,
         (SELECT count(*) FROM test_designs v WHERE v.work_item_id = d.work_item_id)::int AS version,
         (SELECT count(*) FROM ai_drafts a WHERE a.design_id = coalesce((d.sources->>'draftsFrom')::uuid, d.id) AND a.status = 'pending')::int AS pending,
         (SELECT count(*) FROM ai_drafts a WHERE a.design_id = coalesce((d.sources->>'draftsFrom')::uuid, d.id) AND a.status = 'accepted')::int AS accepted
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
        version: r.version, verdict: r.verdict, pending: r.pending, accepted: r.accepted,
      }));
  }
}
