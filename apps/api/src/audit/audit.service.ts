import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, Logger } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { DbService, type Queryable } from '../db/db.service.js';

/** Where the current request came from, set by middleware and the auth guard. */
export interface RequestInfo {
  ip?: string;
  userAgent?: string;
  accountId?: string;
  actor?: string;
  /** A device reading ahead, to have it offline: nobody looked at it. */
  quiet?: boolean;
}
export const requestInfo = new AsyncLocalStorage<RequestInfo>();

export interface AuditEntry {
  /** Null for account events (sign-ins, tokens); they show in every workspace the account is in. */
  workspaceId?: string | null;
  action: string;
  /** What it was done to: an email, a token name, a project key. */
  target?: string | null;
  details?: Record<string, unknown>;
  /** Defaults to the caller from the request. */
  accountId?: string | null;
  actor?: string;
}

export interface AuditFilter {
  action?: string;
  actor?: string;
  /** Only events older than this id, for paging. */
  before?: number;
  limit?: number;
}

/** Every action the log records, for filters and docs. */
export const AUDIT_ACTIONS = [
  'auth.signup', 'auth.login', 'auth.login_failed', 'auth.sso_login', 'auth.sso_linked', 'auth.logout', 'auth.invite_accepted',
  'auth.password_changed', 'auth.password_change_failed', 'auth.password_link', 'auth.password_reset',
  'auth.mfa_on', 'auth.mfa_off', 'auth.mfa_failed', 'auth.mfa_recovery_used', 'auth.mfa_codes_renewed',
  'access.requested', 'access.approved', 'access.refused',
  'token.created', 'token.revoked',
  'tunnel.opened', 'tunnel.closed',
  'project.copied', 'project_copy.connected', 'project_copy.disconnected', 'project_copy.started',
  'workspace.created', 'workspace.sso_required_changed', 'workspace.mfa_required_changed',
  'member.added', 'member.role_changed', 'member.invited_again', 'member.removed', 'member.mfa_reset',
  'project.created', 'project.deleted', 'project.access_changed', 'project.member_added', 'project.member_changed', 'project.member_removed',
  'project.role_created', 'project.role_changed', 'project.role_removed',
  'project.member_blocked', 'project.group_added', 'project.group_changed', 'project.group_removed', 'project.access_copied',
  'group.created', 'group.changed', 'group.removed', 'group.member_added', 'group.member_removed',
  'workflow.changed', 'component.created', 'component.changed', 'component.removed', 'issue_types.changed', 'board.created', 'board.changed', 'board.removed',
  'ai.key_set', 'ai.key_removed',
  'github.secret_rotated', 'github.disconnected', 'github.repo_connected', 'github.repo_disconnected',
  'jira.connected', 'jira.disconnected',
  'import.jira', 'import.testrail', 'import.sync_started',
  'testrail.connected', 'testrail.disconnected',
  'app.installed', 'app.changed', 'app.removed',
  'automation.created', 'automation.changed', 'automation.removed',
  'ai_eval.imported', 'ai_eval.approved', 'ai_eval.rejected', 'ai_gate.changed',
  'feature.changed',
  'audit.exported',
] as const;

@Injectable()
export class AuditService {
  private readonly log = new Logger('Audit');

  constructor(private readonly db: DbService) {}

  /**
   * Records one event. Pass the transaction when the change itself is in one, so the
   * event and the change commit together. Without one, a failure is logged, not thrown.
   */
  async record(entry: AuditEntry, db?: Queryable): Promise<void> {
    const info = requestInfo.getStore() ?? {};
    const sql = `INSERT INTO audit_events (workspace_id, account_id, actor, action, target, details, ip, user_agent)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;
    const params = [
      entry.workspaceId ?? null, entry.accountId ?? info.accountId ?? null, entry.actor ?? info.actor ?? 'anonymous',
      entry.action, entry.target ?? null, entry.details ?? {}, info.ip ?? null, info.userAgent?.slice(0, 300) ?? null,
    ];
    if (db) {
      await db.query(sql, params);
      return;
    }
    await this.db.query(sql, params).catch((err) => this.log.error(`could not record ${entry.action}: ${err}`));
  }

  /** The workspace's events plus account events of its members, newest first, without those of projects the caller can't open. */
  async list(ctx: RequestContext, f: AuditFilter) {
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 1000);
    const { rows } = await this.db.query(
      `SELECT e.id::int AS id, e.at, e.actor, e.action, e.target, e.details, e.ip, e.user_agent,
              e.workspace_id IS NULL AS account_event
       FROM audit_events e
       WHERE (e.workspace_id = $1
              OR (e.workspace_id IS NULL AND e.account_id IN (SELECT account_id FROM users WHERE workspace_id = $1)))
         AND ($2::text IS NULL OR e.action = $2 OR e.action LIKE $2 || '.%')
         AND ($3::text IS NULL OR e.actor ILIKE '%' || $3 || '%')
         AND ($4::bigint IS NULL OR e.id < $4)
         AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.workspace_id = $1 AND NOT 'browse' = ANY(project_permissions(p.id, $6))
               AND (e.target = p.key OR e.target LIKE p.key || '-%' OR e.target LIKE p.key || '/%'
                    OR upper(e.details->>'project') = p.key OR e.details->>'from' = p.key))
       ORDER BY e.id DESC LIMIT $5`,
      [ctx.workspaceId, f.action || null, f.actor || null, f.before ?? null, limit, ctx.userId],
    );
    return { events: rows, next: rows.length === limit ? rows[rows.length - 1].id : null };
  }

  /** The same events as CSV, for auditors; the export is itself recorded. */
  async csv(ctx: RequestContext, f: AuditFilter): Promise<string> {
    const { events } = await this.list(ctx, { ...f, limit: f.limit ?? 1000 });
    await this.record({ workspaceId: ctx.workspaceId, action: 'audit.exported', details: { rows: events.length, ...f } });
    const header = ['id', 'at', 'actor', 'action', 'target', 'details', 'ip', 'user_agent'];
    const lines = events.map((e: any) =>
      [e.id, new Date(e.at).toISOString(), e.actor, e.action, e.target, JSON.stringify(e.details), e.ip, e.user_agent]
        .map(csvCell)
        .join(','),
    );
    return [header.join(','), ...lines].join('\n') + '\n';
  }
}

/** Quotes a CSV cell, and defuses cells a spreadsheet would run as a formula. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r']/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
