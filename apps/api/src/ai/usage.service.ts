import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { compare, decided, MIN_DECISIONS, rate, type Decisions } from './usage.js';

const MAX_REJECTIONS = 8;

const numbers = (r: any) => {
  const decisions: Decisions = { unchanged: r.unchanged, edited: r.edited, rejected: r.rejected };
  const total = decided(decisions);
  return {
    calls: r.calls as number,
    failed: r.failed as number,
    retried: r.retried as number,
    hidden: Number(r.hidden),
    p50Ms: r.p50 === null ? null : Math.round(r.p50),
    p95Ms: r.p95 === null ? null : Math.round(r.p95),
    inputTokens: Number(r.input_tokens),
    outputTokens: Number(r.output_tokens),
    decisions,
    kept: rate(total - decisions.rejected, total),
  };
};

/** How Trace's own AI did in one project, from the log of requests and what people did with the answers. */
@Injectable()
export class AiUsageService {
  constructor(private readonly db: DbService) {}

  async forProject(ctx: RequestContext, key: string, days: number) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const window = [project.id, days];
    const [{ rows }, { rows: errors }, { rows: reasons }, { rows: rejections }] = await Promise.all([
      this.db.query(
        `WITH d AS (
           SELECT call_id,
             count(*) FILTER (WHERE status = 'accepted' AND NOT COALESCE(edited, false)) AS unchanged,
             count(*) FILTER (WHERE status = 'accepted' AND edited) AS edited,
             count(*) FILTER (WHERE status = 'rejected') AS rejected
           FROM (
             SELECT call_id, status, edited FROM ai_drafts WHERE project_id = $1 AND call_id IS NOT NULL
             UNION ALL SELECT call_id, status, edited FROM plan_drafts WHERE project_id = $1 AND call_id IS NOT NULL
           ) x GROUP BY call_id
         )
         SELECT c.feature, c.prompt_version, c.model, min(c.created_at) AS since,
           count(*)::int AS calls,
           count(c.error)::int AS failed,
           (count(*) FILTER (WHERE c.attempts > 1))::int AS retried,
           sum(c.masked) AS hidden,
           sum(c.input_tokens) AS input_tokens, sum(c.output_tokens) AS output_tokens,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY c.duration_ms) FILTER (WHERE c.error IS NULL) AS p50,
           percentile_cont(0.95) WITHIN GROUP (ORDER BY c.duration_ms) FILTER (WHERE c.error IS NULL) AS p95,
           (COALESCE(sum(d.unchanged), 0) + count(*) FILTER (WHERE c.outcome = 'used'))::int AS unchanged,
           (COALESCE(sum(d.edited), 0) + count(*) FILTER (WHERE c.outcome = 'edited'))::int AS edited,
           (COALESCE(sum(d.rejected), 0) + count(*) FILTER (WHERE c.outcome = 'not_used'))::int AS rejected
         FROM ai_calls c LEFT JOIN d ON d.call_id = c.id
         WHERE c.project_id = $1 AND c.created_at > now() - make_interval(days => $2)
         GROUP BY GROUPING SETS ((c.feature), (c.feature, c.prompt_version, c.model))
         ORDER BY c.feature, since DESC`,
        window,
      ),
      this.db.query(
        `SELECT feature, error, count(*)::int AS n FROM ai_calls
         WHERE project_id = $1 AND created_at > now() - make_interval(days => $2) AND error IS NOT NULL
         GROUP BY feature, error ORDER BY n DESC`,
        window,
      ),
      this.db.query(
        `SELECT c.feature, COALESCE(d.reject_reason, 'none') AS reason, count(*)::int AS n
         FROM ai_drafts d JOIN ai_calls c ON c.id = d.call_id
         WHERE d.project_id = $1 AND d.status = 'rejected' AND c.created_at > now() - make_interval(days => $2)
         GROUP BY 1, 2 ORDER BY n DESC`,
        window,
      ),
      this.db.query(
        `SELECT d.payload->>'title' AS title, d.reject_reason AS reason, d.reject_note AS note, d.decided_at AS at, w.number
         FROM ai_drafts d JOIN ai_calls c ON c.id = d.call_id JOIN work_items w ON w.id = d.work_item_id
         WHERE d.project_id = $1 AND d.status = 'rejected' AND d.reject_reason IS NOT NULL
           AND c.created_at > now() - make_interval(days => $2)
         ORDER BY d.decided_at DESC LIMIT ${MAX_REJECTIONS}`,
        window,
      ),
    ]);

    const features = rows.filter((r) => r.prompt_version === null).map((f) => {
      const versions = rows
        .filter((r) => r.feature === f.feature && r.prompt_version !== null)
        .map((r) => ({ promptVersion: r.prompt_version as string, model: r.model as string, since: r.since as Date, ...numbers(r) }));
      return {
        feature: f.feature as string,
        ...numbers(f),
        errors: errors.filter((e) => e.feature === f.feature).map((e) => ({ error: e.error as string, count: e.n as number })),
        reasons: reasons.filter((r) => r.feature === f.feature).map((r) => ({ reason: r.reason as string, count: r.n as number })),
        versions,
        /** The newest version against the one before it; null when there is only one. */
        comparison: versions.length > 1 ? compare(versions[0].decisions, versions[1].decisions) : null,
      };
    });
    return {
      days,
      minDecisions: MIN_DECISIONS,
      features: features.sort((a, b) => b.calls - a.calls),
      rejections: rejections.map((r) => ({ item: formatRef('item', project.key, r.number), title: r.title, reason: r.reason, note: r.note, at: r.at })),
    };
  }
}
