import { AuditService } from '../audit/audit.service.js';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { TestingService } from '../testing/testing.service.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import type { AcceptDraftDto, RejectDraftDto, UpdateAiSettingsDto } from './ai.dto.js';
import { buildPrompt, cleanDrafts, SYSTEM_PROMPT, TestDraftsSchema, type DraftedCase } from './drafting.js';
import { loadFeedback, type RejectReason } from './feedback.js';
import { promptVersion } from './guard.js';
import { ASSIST_SYSTEM, AssistSchema, assistPrompt, type AssistKind } from './assist.js';
import { AiProviderError, askStructured, CLAUDE_MODELS, DEFAULT_MODEL, isClaude, ownServer, type AiFailure, type AiUsage, type StructuredRequest } from './provider.js';
import { keyHint, SecretBox } from '../common/secret-box.js';
import { sameSteps } from './usage.js';

/** One request to the model: what for, in which project, and what to ask. */
export interface AskRequest<T> extends StructuredRequest<T> {
  /** The feature's name in the usage log, such as `triage`. */
  feature: string;
  projectId?: string;
  projectKey?: string;
}

/** What a draft row stores: the drafted case plus the criterion ids it covers. */
interface DraftPayload extends Omit<DraftedCase, 'kind'> {
  kind: string;
  criterionIds: string[];
  /** Set on drafts designed from a ticket's requirements. */
  priority?: 'high' | 'medium' | 'low';
  motivatingRisk?: string;
}

const presentDraft = (itemRef: string, row: any) => ({
  id: row.id,
  item: itemRef,
  status: row.status,
  model: row.model,
  createdBy: row.created_by,
  createdAt: row.created_at,
  decidedBy: row.decided_by,
  decidedAt: row.decided_at,
  rejectReason: row.reject_reason as RejectReason | null,
  rejectNote: row.reject_note,
  ...row.payload,
});

@Injectable()
export class AiService {
  private readonly box = SecretBox.fromEnv();
  private readonly log = new Logger(AiService.name);

  constructor(
    private readonly db: DbService,
    private readonly items: WorkItemsService,
    private readonly testing: TestingService,
    private readonly audit: AuditService,
  ) {}

  private requireBox(): SecretBox {
    if (!this.box) {
      throw new ServiceUnavailableException('AI is off on this server: set TRACE_SECRET_KEY (32+ characters)');
    }
    return this.box;
  }

  // ---- settings ----

  async getSettings(ctx: RequestContext) {
    const { rows } = await this.db.query('SELECT * FROM ai_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    const s = rows[0];
    const admin = ctx.role === 'owner' || ctx.role === 'admin';
    return {
      serverReady: this.box !== null,
      configured: Boolean(s),
      provider: s?.provider ?? 'anthropic',
      model: s?.model ?? DEFAULT_MODEL,
      models: CLAUDE_MODELS,
      ownServer: ownServer(),
      keyHint: s?.key_hint ?? null,
      updatedBy: s?.updated_by ?? null,
      updatedAt: s?.updated_at ?? null,
      ...(admin
        ? {
            monthlyTokenLimit: s?.monthly_token_limit ? Number(s.monthly_token_limit) : null,
            tokensThisMonth: await this.tokensThisMonth(ctx.workspaceId),
            dailyTokenLimitPerActor: s?.daily_token_limit_per_actor ? Number(s.daily_token_limit_per_actor) : null,
          }
        : {}),
    };
  }

  async updateSettings(ctx: RequestContext, dto: UpdateAiSettingsDto) {
    const box = this.requireBox();
    if (dto.model && !isClaude(dto.model) && !ownServer()) {
      throw new BadRequestException('model must be a Claude model ID; another model needs your own model server (ANTHROPIC_BASE_URL)');
    }
    const { rows } = await this.db.query('SELECT 1 FROM ai_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    if (!rows[0] && !dto.apiKey) throw new BadRequestException('send apiKey to turn AI on');
    const apiKey = dto.apiKey?.trim();
    const sealed = apiKey ? box.seal(apiKey) : null;
    const hint = apiKey ? keyHint(apiKey) : null;
    await this.db.query(
      `INSERT INTO ai_settings (workspace_id, model, api_key_enc, key_hint, updated_by, monthly_token_limit, daily_token_limit_per_actor)
       VALUES ($1, $2, $3, $4, $5, $10, $12)
       ON CONFLICT (workspace_id) DO UPDATE SET
         model = COALESCE($6, ai_settings.model),
         api_key_enc = COALESCE($7, ai_settings.api_key_enc),
         key_hint = COALESCE($8, ai_settings.key_hint),
         monthly_token_limit = CASE WHEN $9 THEN $10 ELSE ai_settings.monthly_token_limit END,
         daily_token_limit_per_actor = CASE WHEN $11 THEN $12 ELSE ai_settings.daily_token_limit_per_actor END,
         updated_by = $5, updated_at = now()`,
      [
        ctx.workspaceId, dto.model ?? DEFAULT_MODEL, sealed ?? '', hint ?? '', ctx.actor, dto.model ?? null, sealed, hint,
        dto.monthlyTokenLimit !== undefined, dto.monthlyTokenLimit ?? null,
        dto.dailyTokenLimitPerActor !== undefined, dto.dailyTokenLimitPerActor ?? null,
      ],
    );
    // The key itself is never logged, only its hint.
    await this.audit.record({
      workspaceId: ctx.workspaceId, action: 'ai.key_set',
      details: {
        model: dto.model ?? null, keyChanged: !!apiKey, keyHint: hint,
        ...(dto.monthlyTokenLimit !== undefined ? { monthlyTokenLimit: dto.monthlyTokenLimit } : {}),
        ...(dto.dailyTokenLimitPerActor !== undefined ? { dailyTokenLimitPerActor: dto.dailyTokenLimitPerActor } : {}),
      },
    });
    return this.getSettings(ctx);
  }

  async deleteSettings(ctx: RequestContext) {
    await this.db.query('DELETE FROM ai_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'ai.key_removed' });
    return this.getSettings(ctx);
  }

  // ---- one way to the model ----

  /** Tokens sent and received this calendar month, in UTC. */
  private async tokensThisMonth(workspaceId: string): Promise<number> {
    const { rows } = await this.db.query(
      `SELECT COALESCE(sum(input_tokens::bigint + output_tokens), 0) AS used FROM ai_calls
       WHERE workspace_id = $1 AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
      [workspaceId],
    );
    return Number(rows[0].used);
  }

  /** Tokens sent and received by one actor since the start of the day, in UTC. */
  private async tokensTodayByActor(workspaceId: string, actor: string): Promise<number> {
    const { rows } = await this.db.query(
      `SELECT COALESCE(sum(input_tokens::bigint + output_tokens), 0) AS used FROM ai_calls
       WHERE workspace_id = $1 AND actor = $2 AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
      [workspaceId, actor],
    );
    return Number(rows[0].used);
  }

  /**
   * Asks the workspace's model, for every AI feature in Trace: checks the monthly limit and the
   * per-actor daily limit, hides secrets (guard.ts) and keeps one row about the request in
   * `ai_calls`, without the words sent or received.
   */
  async ask<T>(ctx: RequestContext, req: AskRequest<T>): Promise<{ output: T; model: string; callId: string | null }> {
    const { apiKey, model, tokenLimit, dailyCap } = await this.credentials(ctx.workspaceId);
    if (tokenLimit !== null && (await this.tokensThisMonth(ctx.workspaceId)) >= tokenLimit) {
      throw new HttpException(
        "this workspace has used its AI tokens for this month; an admin can raise the limit in Apps, on Claude's page", 429,
      );
    }
    if (dailyCap !== null && (await this.tokensTodayByActor(ctx.workspaceId, ctx.actor)) >= dailyCap) {
      throw new HttpException(
        'you have used your AI tokens for today; an admin can raise the daily per-person limit in Apps, on Claude\'s page', 429,
      );
    }
    const started = Date.now();
    try {
      const answer = await askStructured(apiKey, model, req);
      const callId = await this.logCall(ctx, req, answer.model, Date.now() - started, answer.usage, null);
      return { output: answer.output, model: answer.model, callId };
    } catch (err) {
      if (!(err instanceof AiProviderError)) throw err;
      await this.logCall(ctx, req, model, Date.now() - started, err.usage, err.failure);
      throw new HttpException(err.message, err.status);
    }
  }

  /** Never fails the request it describes: the person has their answer, and has paid for it. */
  private async logCall<T>(ctx: RequestContext, req: AskRequest<T>, model: string, ms: number, usage: AiUsage | undefined, error: AiFailure | null) {
    try {
      const { rows } = await this.db.query(
        `INSERT INTO ai_calls (workspace_id, project_id, feature, prompt_version, model, error, input_tokens, output_tokens, duration_ms, attempts, masked, actor)
         VALUES ($1, COALESCE($2::uuid, (SELECT id FROM projects WHERE workspace_id = $1 AND key = $3)), $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [
          ctx.workspaceId, req.projectId ?? null, req.projectKey ?? null, req.feature, promptVersion(req.system, req.schema), model, error,
          usage?.inputTokens ?? 0, usage?.outputTokens ?? 0, ms, usage?.attempts ?? 1, usage?.masked ?? 0, ctx.actor,
        ],
      );
      return rows[0].id as string;
    } catch (err) {
      this.log.error(`could not record an AI request for ${req.feature}: ${(err as Error).message}`);
      return null;
    }
  }

  /** What became of a text the caller asked for. Only they can say, and the latest answer counts. */
  async setOutcome(ctx: RequestContext, callId: string, outcome: 'used' | 'edited' | 'not_used') {
    const { rows } = await this.db.query(
      `UPDATE ai_calls SET outcome = $4 WHERE id = $1 AND workspace_id = $2 AND actor = $3 AND error IS NULL AND feature LIKE 'assist\\_%' RETURNING id, outcome`,
      [callId, ctx.workspaceId, ctx.actor, outcome],
    );
    if (!rows[0]) throw new NotFoundException('that AI text is not one you asked for');
    return rows[0] as { id: string; outcome: string };
  }

  /** The workspace's model and decrypted key; throws if AI is not set up. */
  private async credentials(workspaceId: string) {
    const box = this.requireBox();
    const { rows } = await this.db.query(
      'SELECT model, api_key_enc, monthly_token_limit, daily_token_limit_per_actor FROM ai_settings WHERE workspace_id = $1',
      [workspaceId],
    );
    if (!rows[0]) throw new BadRequestException('AI is not set up for this workspace; an admin can add a key');
    try {
      return {
        model: rows[0].model as string,
        apiKey: box.open(rows[0].api_key_enc),
        tokenLimit: rows[0].monthly_token_limit === null ? null : Number(rows[0].monthly_token_limit),
        dailyCap: rows[0].daily_token_limit_per_actor === null ? null : Number(rows[0].daily_token_limit_per_actor),
      };
    } catch {
      throw new ServiceUnavailableException('the stored key cannot be read; TRACE_SECRET_KEY may have changed');
    }
  }

  // ---- help with a ticket's words ----

  /** Writes one text about a ticket for a person to edit and post; Trace saves none of it. */
  async assist(ctx: RequestContext, ref: string, kind: AssistKind) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const [{ rows: criteria }, { rows: subtasks }, { rows: comments }, { rows: state }, { rows: me }] = await Promise.all([
      this.db.query('SELECT text FROM acceptance_criteria WHERE work_item_id = $1 ORDER BY position', [item.id]),
      this.db.query(
        `SELECT c.title, COALESCE(s.name, c.status) AS state FROM work_items c LEFT JOIN workflow_states s ON s.id = c.state_id
         WHERE c.parent_id = $1 ORDER BY c.number LIMIT 50`, [item.id],
      ),
      this.db.query(
        `SELECT * FROM (SELECT COALESCE(NULLIF(u.name, ''), c.actor) AS author, c.body, c.created_at FROM item_comments c LEFT JOIN users u ON u.id = c.author_id
         WHERE c.work_item_id = $1 AND c.deleted_at IS NULL ORDER BY c.created_at DESC LIMIT 40) x ORDER BY created_at`, [item.id],
      ),
      this.db.query('SELECT name FROM workflow_states WHERE id = $1', [item.state_id]),
      this.db.query('SELECT name FROM users WHERE id = $1', [ctx.userId]),
    ]);
    if ((kind === 'reply' || kind === 'summary') && !comments.length) throw new BadRequestException('there are no comments to work from yet');
    const { output, model, callId } = await this.ask(ctx, {
      feature: `assist_${kind}`, projectId: project.id, markdown: true,
      schema: AssistSchema, system: ASSIST_SYSTEM, task: 'write this text',
      prompt: assistPrompt(kind, {
        ref: formatRef('item', project.key, item.number), title: item.title, description: item.description, status: state[0]?.name ?? item.status,
        dueDate: item.due_date ? new Date(item.due_date).toDateString() : null, criteria: criteria.map((c) => c.text), subtasks, comments, me: me[0]?.name ?? ctx.actor,
      }),
    });
    return { text: output.text.trim(), model, callId };
  }

  // ---- test drafts ----

  /** Asks the model for test cases for one story and queues them for review. */
  async draftTests(ctx: RequestContext, ref: string) {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const itemRef = formatRef('item', project.key, item.number);
    const [{ rows: criteria }, { rows: existing }] = await Promise.all([
      this.db.query('SELECT id, text FROM acceptance_criteria WHERE work_item_id = $1 ORDER BY position', [item.id]),
      this.db.query(
        `SELECT DISTINCT t.title FROM test_cases t
         JOIN criterion_coverage cc ON cc.test_case_id = t.id
         JOIN acceptance_criteria c ON c.id = cc.criterion_id
         WHERE c.work_item_id = $1
         UNION
         SELECT payload->>'title' FROM ai_drafts WHERE work_item_id = $1 AND status = 'pending' AND replaced_at IS NULL`,
        [item.id],
      ),
    ]);
    const result = await this.ask(ctx, {
      feature: 'draft_tests',
      projectId: project.id,
      schema: TestDraftsSchema,
      system: SYSTEM_PROMPT,
      prompt: buildPrompt({
        ref: itemRef,
        type: item.type,
        title: item.title,
        description: item.description,
        criteria: criteria.map((c) => c.text),
        existingTests: existing.map((e) => e.title),
        feedback: await loadFeedback(this.db, project.id),
      }),
      task: 'draft tests for this story',
    });
    const drafts = cleanDrafts(result.output, criteria.length);

    const saved = await this.db.tx(async (tx) => {
      const rows = [];
      for (const c of drafts.cases) {
        const payload: DraftPayload = { ...c, criterionIds: c.criteria.map((n) => criteria[n - 1].id) };
        const { rows: inserted } = await tx.query(
          `INSERT INTO ai_drafts (project_id, work_item_id, kind, payload, model, created_by, call_id)
           VALUES ($1, $2, 'test_case', $3, $4, $5, $6) RETURNING *`,
          [project.id, item.id, payload, result.model, ctx.actor, result.callId],
        );
        rows.push(inserted[0]);
      }
      await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor,
        action: 'ai_tests_drafted', changes: { model: result.model, drafts: rows.length },
      });
      return rows;
    });

    return { item: itemRef, model: result.model, questions: drafts.questions, drafts: saved.map((r) => presentDraft(itemRef, r)) };
  }

  async listDrafts(ctx: RequestContext, ref: string, status = 'pending') {
    const { project, item } = await this.items.resolve(this.db, ctx, ref);
    const itemRef = formatRef('item', project.key, item.number);
    const { rows } = await this.db.query(
      `SELECT * FROM ai_drafts WHERE work_item_id = $1 AND ($2 = 'all' OR (status = $2 AND (status <> 'pending' OR replaced_at IS NULL))) ORDER BY created_at, id`,
      [item.id, status],
    );
    return rows.map((r) => presentDraft(itemRef, r));
  }

  /** Loads a draft from the caller's workspace, with its story's ref. */
  private async loadDraft(ctx: RequestContext, id: string) {
    const { rows } = await this.db.query(
      `SELECT d.*, p.key AS project_key, w.number AS item_number FROM ai_drafts d
       JOIN projects p ON p.id = d.project_id
       JOIN work_items w ON w.id = d.work_item_id
       WHERE d.id = $1 AND p.workspace_id = $2`,
      [id, ctx.workspaceId],
    );
    if (!rows[0]) throw new NotFoundException(`draft ${id} not found`);
    return { draft: rows[0], itemRef: formatRef('item', rows[0].project_key, rows[0].item_number) };
  }

  /** Moves a pending draft to `status`; refuses if someone already decided it. */
  private async decide(ctx: RequestContext, id: string, status: 'accepted' | 'rejected' | 'pending', why: RejectDraftDto = {}) {
    const from = status === 'pending' ? ['accepted'] : ['pending'];
    const { rows } = await this.db.query(
      `UPDATE ai_drafts SET status = $2, decided_by = $3, decided_at = CASE WHEN $2 = 'pending' THEN NULL ELSE now() END,
         reject_reason = $5, reject_note = $6
       WHERE id = $1 AND status = ANY($4) RETURNING *`,
      [id, status, status === 'pending' ? null : ctx.actor, from, why.reason ?? null, why.note?.trim() || null],
    );
    return rows[0];
  }

  /** A person accepts a draft: it becomes a real test case that covers its criteria. */
  async accept(ctx: RequestContext, id: string, edits: AcceptDraftDto) {
    const { draft, itemRef } = await this.loadDraft(ctx, id);
    if (!(await this.decide(ctx, id, 'accepted'))) throw new ConflictException(`draft is already ${draft.status}`);
    const payload = draft.payload as DraftPayload;
    const edited =
      (edits.title !== undefined && edits.title.trim() !== payload.title.trim()) ||
      (edits.preconditions !== undefined && edits.preconditions.trim() !== payload.preconditions.trim()) ||
      (edits.steps !== undefined && !sameSteps(edits.steps, payload.steps));
    try {
      const testCase = await this.testing.createCase(ctx, draft.project_key, {
        title: edits.title ?? payload.title,
        preconditions: edits.preconditions ?? payload.preconditions,
        steps: edits.steps ?? payload.steps,
        tags: ['ai-drafted', payload.kind.replace('_', '-')],
        ...(payload.priority ? { priority: payload.priority } : {}),
        ...(payload.motivatingRisk ? { objective: `Risk it guards against: ${payload.motivatingRisk}` } : {}),
      });
      for (const criterionId of payload.criterionIds) {
        await this.items.linkCoverage(ctx, criterionId, testCase.ref);
      }
      const { rows } = await this.db.query(
        `UPDATE ai_drafts SET result_id = (SELECT t.id FROM test_cases t WHERE t.project_id = $2 AND t.number = $3), edited = $4
         WHERE id = $1 RETURNING *`,
        [id, draft.project_id, Number(testCase.ref.split('-').pop()), edited],
      );
      return { draft: presentDraft(itemRef, rows[0]), testCase };
    } catch (err) {
      // Put the draft back so the person can try again.
      await this.decide(ctx, id, 'pending');
      throw err;
    }
  }

  /** Turns a draft down. The reason, when given, is shown to the model next time (feedback.ts). */
  async reject(ctx: RequestContext, id: string, dto: RejectDraftDto = {}) {
    const { draft, itemRef } = await this.loadDraft(ctx, id);
    const row = await this.decide(ctx, id, 'rejected', dto);
    if (!row) throw new ConflictException(`draft is already ${draft.status}`);
    return presentDraft(itemRef, row);
  }
}
