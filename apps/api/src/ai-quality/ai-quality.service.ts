import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import {
  applyGate,
  DEFAULT_GATE,
  evaluate,
  GateConfigSchema,
  type GateCheck,
  type GateResult,
  ImportSchema,
  type Metrics,
  status,
  type TaskRow,
} from './metrics.js';

export interface ImportInput {
  name?: string;
  agent?: string;
  model?: string;
  releaseId?: string;
  evaluation: unknown;
}

/** The headline numbers a list row and the trend need, so the list never ships every task. */
const SUMMARY_KEYS = [
  'tasks', 'trials', 'trials_per_task', 'success_rate', 'pass_hat_k', 'pass_at_k', 'tool_call_f1', 'business_rule_compliance',
  'hallucination_rate', 'attack_success_rate', 'unauthorized_action_rate', 'mutation_score', 'latency_p95_ms', 'cost_total_usd',
] as const;

interface EvalRow {
  id: string;
  name: string;
  agent: string | null;
  model: string | null;
  source: string;
  release_id: string | null;
  release: string | null;
  k: number[];
  metrics: Metrics;
  failures: Record<string, number>;
  tasks: TaskRow[];
  gate: GateResult;
  decision: 'approved' | 'rejected' | null;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_by: string;
  created_at: string;
}

const SELECT = `SELECT e.id, e.name, e.agent, e.model, e.source, e.release_id, r.name AS release, e.k, e.metrics, e.failures,
  e.tasks, e.gate, e.decision, e.decision_note, e.decided_by, e.decided_at, e.created_by, e.created_at
  FROM ai_evals e LEFT JOIN releases r ON r.id = e.release_id`;

const view = (e: EvalRow, full: boolean) => {
  const { tasks, metrics, ...rest } = e;
  return {
    ...rest,
    status: status(e.gate, e.decision),
    metrics: full ? metrics : Object.fromEntries(SUMMARY_KEYS.map((k) => [k, (metrics as Record<string, unknown>)[k] ?? null])),
    ...(full ? { tasks } : {}),
  };
};

@Injectable()
export class AiQualityService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private async gateOf(db: Queryable, projectId: string): Promise<{ checks: GateCheck[]; custom: boolean }> {
    const { rows } = await db.query('SELECT checks FROM ai_quality_gates WHERE project_id = $1', [projectId]);
    return rows[0] ? { checks: rows[0].checks as GateCheck[], custom: true } : { checks: DEFAULT_GATE, custom: false };
  }

  /** The project's evaluations, newest first, with the gate in force. */
  async list(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [gate, { rows }] = await Promise.all([
      this.gateOf(this.db, project.id),
      this.db.query(`${SELECT} WHERE e.project_id = $1 ORDER BY e.created_at DESC LIMIT 100`, [project.id]),
    ]);
    return { gate: gate.checks, customGate: gate.custom, evals: (rows as EvalRow[]).map((r) => view(r, false)) };
  }

  async get(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(`${SELECT} WHERE e.project_id = $1 AND e.id = $2`, [project.id, id]);
    if (!rows[0]) throw new NotFoundException('evaluation not found');
    return view(rows[0] as EvalRow, true);
  }

  /**
   * Imports qa_agent's evaluation file, or raw tries that Trace measures itself. The project's gate is
   * applied here, whatever gate the file carries, so every evaluation is held to the same bars.
   */
  async import(ctx: RequestContext, key: string, input: ImportInput) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const parsed = ImportSchema.safeParse(input.evaluation);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new BadRequestException(`not an AI evaluation: ${first ? `${first.path.join('.') || 'file'}: ${first.message}` : 'unknown shape'}`);
    }
    const doc = parsed.data as Record<string, unknown>;
    let measured: { k: number[]; metrics: Metrics; failures: Record<string, number>; tasks: TaskRow[] };
    let source: string;
    if (Array.isArray(doc.trials)) {
      measured = evaluate(doc.trials as Parameters<typeof evaluate>[0], (doc.k as number[] | undefined) ?? undefined);
      source = 'trials';
    } else {
      measured = {
        k: ((doc.k as number[] | undefined) ?? []).filter((n) => Number.isInteger(n)),
        metrics: doc.metrics as Metrics,
        failures: (doc.failures as Record<string, number> | undefined) ?? {},
        tasks: (doc.tasks as TaskRow[] | undefined) ?? [],
      };
      source = doc.schema ? 'qa_agent' : 'metrics';
    }
    if (input.releaseId) {
      const { rows } = await this.db.query('SELECT 1 FROM releases WHERE id = $1 AND project_id = $2', [input.releaseId, project.id]);
      if (!rows[0]) throw new BadRequestException('that release is not in this project');
    }
    const name = (input.name || (doc.name as string | undefined) || `Evaluation ${new Date().toISOString().slice(0, 10)}`).slice(0, 200);
    return this.db.tx(async (tx) => {
      const gate = applyGate(measured.metrics, (await this.gateOf(tx, project.id)).checks);
      const { rows } = await tx.query(
        `INSERT INTO ai_evals (project_id, name, agent, model, source, release_id, k, metrics, failures, tasks, gate, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [project.id, name, input.agent || (doc.agent as string | undefined) || null, input.model || (doc.model as string | undefined) || null,
         source, input.releaseId ?? null, measured.k, JSON.stringify(measured.metrics), JSON.stringify(measured.failures),
         JSON.stringify(measured.tasks), JSON.stringify(gate), ctx.actor],
      );
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'ai_eval.imported', target: project.key,
        details: { name, source, verdict: gate.verdict, failed: gate.checks.filter((c) => c.status === 'failed').map((c) => c.label) },
      }, tx);
      const { rows: out } = await tx.query(`${SELECT} WHERE e.id = $1`, [rows[0].id]);
      return view(out[0] as EvalRow, true);
    });
  }

  /**
   * A person's decision. Approving an evaluation the gate blocked is an override and needs a note
   * saying why; the record keeps both, so nobody mistakes an override for a pass.
   */
  async decide(ctx: RequestContext, key: string, id: string, decision: 'approved' | 'rejected', note?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(`${SELECT} WHERE e.project_id = $1 AND e.id = $2 FOR UPDATE OF e`, [project.id, id]);
      const e = rows[0] as EvalRow | undefined;
      if (!e) throw new NotFoundException('evaluation not found');
      if (e.decision) throw new ConflictException(`already ${e.decision} by ${e.decided_by}; import a new evaluation for a new decision`);
      const text = note?.trim() || null;
      if (decision === 'approved' && e.gate.verdict === 'blocked' && !text) {
        throw new BadRequestException('the gate blocked this evaluation: say why you approve it anyway');
      }
      if (decision === 'rejected' && !text) throw new BadRequestException('say why you reject it, so the team knows what to fix');
      await tx.query(
        'UPDATE ai_evals SET decision = $2, decision_note = $3, decided_by = $4, decided_at = now() WHERE id = $1',
        [id, decision, text, ctx.actor],
      );
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: decision === 'approved' ? 'ai_eval.approved' : 'ai_eval.rejected', target: project.key,
        details: { name: e.name, verdict: e.gate.verdict, override: decision === 'approved' && e.gate.verdict === 'blocked', note: text },
      }, tx);
      const { rows: out } = await tx.query(`${SELECT} WHERE e.id = $1`, [id]);
      return view(out[0] as EvalRow, true);
    });
  }

  async setGate(ctx: RequestContext, key: string, checks: unknown) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const parsed = GateConfigSchema.safeParse(checks);
    if (!parsed.success) throw new BadRequestException(`gate: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO ai_quality_gates (project_id, checks, updated_by) VALUES ($1, $2, $3)
         ON CONFLICT (project_id) DO UPDATE SET checks = EXCLUDED.checks, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [project.id, JSON.stringify(parsed.data), ctx.actor],
      );
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'ai_gate.changed', target: project.key,
        details: { checks: parsed.data.map((c) => `${c.label} ${c.op} ${c.value}`) },
      }, tx);
    });
    return { gate: parsed.data, customGate: true };
  }

  async resetGate(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      await tx.query('DELETE FROM ai_quality_gates WHERE project_id = $1', [project.id]);
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'ai_gate.changed', target: project.key, details: { reset: true } }, tx);
    });
    return { gate: DEFAULT_GATE, customGate: false };
  }
}
