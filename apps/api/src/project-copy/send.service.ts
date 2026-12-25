import { BadRequestException, ConflictException, Injectable, Logger, type OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import type pg from 'pg';
import { TargetError } from '../apps/target.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { keyHint, SecretBox } from '../common/secret-box.js';
import { DbService } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { traceAddress, type Row } from './merge.js';
import type { RowsReport } from './receive.service.js';
import { COPY, inProject, PROJECT_COLUMNS } from './tables.js';
import { RemoteError, TraceClient } from './trace-client.js';
import type { ConnectTraceDto } from './send.controller.js';

/** Rows go in groups of at most this many, and about this many bytes; the other side takes 10 MB. */
const GROUP_ROWS = 500;
const GROUP_BYTES = 3_000_000;
const MAX_ROW_BYTES = 9_000_000;
const MAX_NOTES = 50;

interface Report {
  created: number; updated: number; removed: number; files: number;
  /** Changed on the other side, so left as they are there. */
  kept: string[]; renumbered: string[]; warnings: string[];
  /** Lists above are cut off; how many more there were. */
  more: number;
}

interface Remote {
  account: { email: string };
  workspaces: { id: string; name: string; role: string; user_id: string }[];
}

/** Sends a project to another Trace: from the Mac app to the team's online one, say. Nothing is ever read back. */
@Injectable()
export class SendService implements OnModuleInit {
  private readonly log = new Logger(SendService.name);
  private readonly box = SecretBox.fromEnv();
  private readonly running = new Map<string, AbortController>();

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit() {
    await this.db.query(
      `UPDATE project_copy_targets SET status = 'stopped', error = 'Trace restarted; copy again to finish', finished_at = now() WHERE status = 'running'`,
    ).catch(() => undefined);
  }

  private static fail(err: unknown): never {
    if (err instanceof TargetError) throw new BadRequestException(err.message);
    if (err instanceof RemoteError) {
      if (err.status === 401) throw new BadRequestException('that Trace does not know this token; make a new one there');
      if (err.status === 0 || err.status >= 500) throw new ServiceUnavailableException(err.message);
      throw new BadRequestException(err.message);
    }
    throw err;
  }

  async state(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query('SELECT * FROM project_copy_targets WHERE project_id = $1', [project.id]);
    const t = rows[0];
    return {
      serverReady: this.box !== null,
      target: t
        ? {
            url: t.url, tokenHint: t.token_hint, workspace: t.workspace_name, account: t.account_email, key: t.remote_key,
            status: t.status, total: t.total, sent: t.sent, report: t.report as Report | null, error: t.error,
            startedAt: t.started_at, finishedAt: t.finished_at,
          }
        : null,
    };
  }

  /**
   * Signs in to the other Trace and keeps a token for one workspace there. Asks which workspace when there are
   * several, and for the code of a two-step sign-in.
   */
  async connect(ctx: RequestContext, key: string, dto: ConnectTraceDto) {
    if (!this.box) throw new ServiceUnavailableException('copying to another Trace needs TRACE_SECRET_KEY (32+ characters) on the server');
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (this.running.has(project.id)) throw new ConflictException('a copy is under way; stop it first');
    try {
      const url = traceAddress(dto.url);
      const remote = (token: string | null) => new TraceClient(url, token, null, undefined, fetch, []);
      let session = dto.session ? this.openSession(dto.session, url) : null;
      if (!session && !dto.token) {
        if (!dto.email || !dto.password) throw new BadRequestException('give the email and password you sign in with there');
        try {
          const signedIn = await remote(null).call<{ token?: string }>('POST', '/auth/login', { email: dto.email, password: dto.password, ...(dto.code ? { code: dto.code } : {}) });
          if (!signedIn?.token) throw new BadRequestException(`${url.host} is not a Trace`);
          session = signedIn.token;
        } catch (err) {
          if (err instanceof RemoteError && err.needsCode) return { needsCode: true, message: err.message };
          if (err instanceof RemoteError && (err.status === 401 || err.status === 404)) {
            throw new BadRequestException(err.status === 401 ? 'wrong email or password for that Trace' : `${url.host} is not a Trace`);
          }
          throw err;
        }
      }
      const given = session ?? dto.token!.trim();
      const me = await remote(given).call<Remote>('GET', '/me');
      if (!Array.isArray(me?.workspaces) || !me.account?.email) throw new BadRequestException(`${url.host} is not a Trace`);
      const open = me.workspaces.filter((w) => w.role === 'owner' || w.role === 'admin');
      if (!open.length) throw new BadRequestException('you need to be an admin or the owner of a workspace there');
      const chosen = dto.workspace ? open.find((w) => w.id === dto.workspace) : open.length === 1 ? open[0] : null;
      if (!chosen) {
        return { choose: open.map((w) => ({ id: w.id, name: w.name })), ...(session ? { session: this.box.seal(JSON.stringify({ url: url.origin, token: session })) } : {}) };
      }

      let token = given;
      let tokenId: string | null = null;
      if (session) {
        // Good for this one workspace only, and for a year.
        const made = await remote(session).call<{ id: string; token: string }>('POST', '/tokens', {
          name: `Copy of ${project.key}`, kind: 'agent', workspaceId: chosen.id, expiresInDays: 365,
        });
        token = made.token;
        tokenId = made.id;
        await remote(session).call('POST', '/auth/logout').catch(() => undefined);
      }
      await this.endToken(project.id);
      await this.db.query(
        `INSERT INTO project_copy_targets (project_id, url, token_enc, token_hint, remote_workspace, workspace_name, remote_user, account_email, remote_key, connected_by, token_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (project_id) DO UPDATE SET url = $2, token_enc = $3, token_hint = $4, remote_workspace = $5, workspace_name = $6, remote_user = $7,
           account_email = $8, remote_key = $9, connected_by = $10, token_id = $11, connected_at = now(), status = 'ready', report = NULL, error = NULL, total = 0, sent = 0`,
        [project.id, url.origin, this.box.seal(token), keyHint(token), chosen.id, chosen.name, chosen.user_id, me.account.email,
          (dto.key || project.key).toUpperCase(), ctx.actor, tokenId],
      );
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project_copy.connected', target: project.key, details: { url: url.origin, workspace: chosen.name } });
    } catch (err) {
      SendService.fail(err);
    }
    return this.state(ctx, key);
  }

  private openSession(sealed: string, url: URL): string {
    try {
      const s = JSON.parse(this.box!.open(sealed)) as { url: string; token: string };
      if (s.url === url.origin) return s.token;
    } catch {
      // Not one of ours.
    }
    throw new BadRequestException('sign in to the other Trace again');
  }

  /** Ends the token this Trace made on the other one, if that one still answers. */
  private async endToken(projectId: string) {
    const { rows } = await this.db.query('SELECT url, token_enc, token_id FROM project_copy_targets WHERE project_id = $1 AND token_id IS NOT NULL', [projectId]);
    if (!rows[0]) return;
    try {
      await new TraceClient(new URL(rows[0].url), this.box!.open(rows[0].token_enc), null, undefined, fetch, []).call('DELETE', `/tokens/${rows[0].token_id}`);
    } catch (err) {
      this.log.warn(`the token on ${rows[0].url} could not be ended: ${(err as Error).message}`);
    }
  }

  async disconnect(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    this.running.get(project.id)?.abort(new Error('disconnected'));
    await this.endToken(project.id);
    const { rowCount } = await this.db.query('DELETE FROM project_copy_targets WHERE project_id = $1', [project.id]);
    if (rowCount) await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project_copy.disconnected', target: project.key });
    return this.state(ctx, key);
  }

  async start(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (this.running.has(project.id)) return this.state(ctx, key);
    const { rows } = await this.db.query('SELECT * FROM project_copy_targets WHERE project_id = $1', [project.id]);
    const target = rows[0];
    if (!target) throw new BadRequestException('connect the other Trace first');
    let token: string;
    try {
      token = this.box!.open(target.token_enc);
    } catch {
      throw new ServiceUnavailableException('the stored token cannot be read; TRACE_SECRET_KEY may have changed');
    }
    const stop = new AbortController();
    this.running.set(project.id, stop);
    try {
      await this.db.query(
        `UPDATE project_copy_targets SET status = 'running', sent = 0, total = 0, report = NULL, error = NULL, started_by = $2, started_at = now(), finished_at = NULL WHERE project_id = $1`,
        [project.id, ctx.actor],
      );
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project_copy.started', target: project.key, details: { url: target.url, workspace: target.workspace_name } });
    } catch (err) {
      this.running.delete(project.id);
      throw err;
    }
    const remote = new TraceClient(new URL(target.url), token, target.remote_workspace, stop.signal);
    void this.run(project.id, target, remote, stop.signal).finally(() => {
      if (this.running.get(project.id) === stop) this.running.delete(project.id);
    });
    return this.state(ctx, key);
  }

  async stop(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    this.running.get(project.id)?.abort(new Error('stopped'));
    await this.db.query(`UPDATE project_copy_targets SET status = 'stopped', finished_at = now() WHERE project_id = $1 AND status = 'running'`, [project.id]);
    return this.state(ctx, key);
  }

  private async run(projectId: string, target: Row, remote: TraceClient, signal: AbortSignal) {
    const report: Report = { created: 0, updated: 0, removed: 0, files: 0, kept: [], renumbered: [], warnings: [], more: 0 };
    const client = await this.db.pool.connect().catch(() => null);
    let failed: unknown = client ? null : new Error('the database is busy; try again');
    try {
      // One moment of the project, however long it takes to send.
      await client?.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client?.query("SET LOCAL timezone = 'UTC'");
      if (client) await this.send(client, projectId, target, remote, signal, report);
    } catch (err) {
      failed = err;
    } finally {
      await client?.query('ROLLBACK').catch(() => undefined);
      client?.release();
    }
    if (signal.aborted) failed = null;
    else if (failed && !(failed instanceof RemoteError)) this.log.error(failed);
    const message = failed instanceof RemoteError ? explain(failed) : failed ? 'something went wrong in this Trace; its log says what' : null;
    await this.db.query(
      `UPDATE project_copy_targets SET status = CASE WHEN $4 THEN 'stopped' WHEN $2::text IS NULL THEN 'done' ELSE 'failed' END,
         error = $2, report = $3, finished_at = now() WHERE project_id = $1 AND status = 'running'`,
      [projectId, message, report, signal.aborted],
    ).catch((err) => this.log.error(err));
  }

  private async send(tx: pg.PoolClient, projectId: string, target: Row, remote: TraceClient, signal: AbortSignal, report: Report) {
    const { rows: projects } = await tx.query('SELECT * FROM projects WHERE id = $1', [projectId]);
    const project = projects[0];

    // Emails are matched here, so the other side learns nothing about people it doesn't have.
    const members = await remote.call<{ id: string; email: string }[]>('GET', '/members');
    const there = new Map(members.map((m) => [m.email.toLowerCase(), m.id]));
    const { rows: mine } = await tx.query(
      'SELECT u.id, lower(a.email) AS email FROM users u JOIN accounts a ON a.id = u.account_id WHERE u.workspace_id = $1', [project.workspace_id],
    );
    const people: Record<string, string> = {};
    for (const m of mine) if (there.has(m.email)) people[m.id] = there.get(m.email)!;
    // The person who copies is themselves there, even with another email.
    const { rows: starter } = await tx.query(
      `SELECT u.id FROM users u JOIN accounts a ON a.id = u.account_id JOIN project_copy_targets t ON t.project_id = $2 AND lower(a.email) = lower(t.connected_by) WHERE u.workspace_id = $1`,
      [project.workspace_id, projectId],
    );
    if (starter[0]) people[starter[0].id] ??= target.remote_user as string;

    const { rows: absent } = await tx.query(
      `SELECT DISTINCT u.name FROM work_items w JOIN users u ON u.id IN (w.assignee_id, w.reporter_id, w.qa_assignee_id)
       WHERE w.project_id = $1 AND NOT u.id = ANY($2::uuid[]) ORDER BY u.name`,
      [projectId, Object.keys(people)],
    );
    if (absent.length) {
      const names = absent.slice(0, 10).map((u) => u.name).join(', ') + (absent.length > 10 ? ` and ${absent.length - 10} more` : '');
      report.warnings.push(`Not members there, so their tickets have nobody assigned: ${names}. Add them with the same email and copy again.`);
    }

    let begun: { key: string; run: number; historyFrom: number };
    try {
      begun = await remote.call('POST', '/project-copies', { sourceId: projectId, key: target.remote_key, name: project.name, people });
    } catch (err) {
      if (err instanceof RemoteError && err.status === 404) throw new RemoteError('that Trace is an older version that can’t take a copy; update it first', 404);
      throw err;
    }
    const { key, run } = begun;
    await this.db.query('UPDATE project_copy_targets SET remote_key = $2 WHERE project_id = $1', [projectId, key]);

    const where = (table: string) => `${inProject(table, 't', 1)}${table === 'history' ? ` AND t.id > ${Number(begun.historyFrom)}` : ''}`;
    let total = 0;
    for (const table of Object.keys(COPY)) total += Number((await tx.query(`SELECT count(*) AS n FROM ${table} t WHERE ${where(table)}`, [projectId])).rows[0].n);
    await this.db.query('UPDATE project_copy_targets SET total = $2 WHERE project_id = $1', [projectId, total]);

    const post = async (table: string, rows: Row[], later = false) => {
      signal.throwIfAborted();
      const r = await remote.call<RowsReport>('POST', `/projects/${key}/copy/rows`, { run, table, rows, ...(later ? { later } : {}) });
      report.created += r.created;
      report.updated += r.updated;
      for (const list of ['kept', 'renumbered', 'warnings'] as const) {
        for (const text of r[list]) {
          if (report[list].includes(text)) continue;
          if (report[list].length < MAX_NOTES) report[list].push(text);
          else report.more++;
        }
      }
      for (const id of r.files) await this.file(tx, table, id, key, run, remote, report);
      if (!later && table !== 'projects') await this.db.query('UPDATE project_copy_targets SET sent = sent + $2 WHERE project_id = $1', [projectId, rows.length]);
    };

    const { rows: columns } = await tx.query(
      `SELECT table_name AS table, array_agg(column_name::text ORDER BY ordinal_position) AS columns FROM information_schema.columns
       WHERE table_schema = 'public' AND is_generated = 'NEVER' AND table_name = ANY($1) GROUP BY table_name`,
      [Object.keys(COPY)],
    );
    const columnsOf = new Map(columns.map((c) => [c.table as string, c.columns as string[]]));
    const each = async (table: string, only: string, later = false) => {
      const spec = COPY[table];
      const list = columnsOf.get(table)!.filter((c) => c !== spec.file?.column && !spec.skip?.includes(c)).map((c) => `t."${c}"`).join(', ');
      const order = spec.number ? 't.number' : table === 'history' ? 't.id' : (spec.key ?? ['id']).map((c) => `t."${c}"`).join(', ');
      await tx.query(`DECLARE copy_rows CURSOR FOR SELECT to_jsonb(x)::text AS row FROM (SELECT ${list} FROM ${table} t WHERE ${only} ORDER BY ${order}) x`, [projectId]);
      let group: Row[] = [];
      let bytes = 0;
      const flush = async () => {
        if (group.length) await post(table, group, later);
        group = [];
        bytes = 0;
      };
      for (;;) {
        const { rows } = await tx.query('FETCH 100 FROM copy_rows');
        if (!rows.length) break;
        for (const { row } of rows as { row: string }[]) {
          const size = Buffer.byteLength(row);
          if (size > MAX_ROW_BYTES) {
            if (!later) report.warnings.push(`one of ${table.replace(/_/g, ' ')} is too large to copy`);
            continue;
          }
          if (group.length >= GROUP_ROWS || bytes + size > GROUP_BYTES) await flush();
          group.push(JSON.parse(row));
          bytes += size;
        }
      }
      await flush();
      await tx.query('CLOSE copy_rows');
    };

    for (const table of Object.keys(COPY)) {
      await each(table, where(table));
      // The project's own rules name its statuses, so those have to be there.
      if (table === 'workflow_states') await post('projects', [Object.fromEntries(['id', ...PROJECT_COLUMNS].map((c) => [c, project[c]]))]);
    }
    for (const [table, spec] of Object.entries(COPY)) {
      if (spec.later) await each(table, `${where(table)} AND num_nonnulls(${spec.later.map((c) => `t.${c}`).join(', ')}) > 0`, true);
    }
    const end = await remote.call<{ removed: number }>('POST', `/projects/${key}/copy/finish`, { run });
    report.removed = end.removed;
  }

  private async file(tx: pg.PoolClient, table: string, id: string, key: string, run: number, remote: TraceClient, report: Report) {
    const column = COPY[table].file!.column;
    const { rows } = await tx.query(`SELECT ${column} AS data FROM ${table} WHERE id = $1`, [id]);
    const data = rows[0]?.data as Buffer | null;
    if (!data?.length) return;
    try {
      await remote.call('PUT', `/projects/${key}/copy/files/${table}/${id}?run=${run}`, data);
      report.files++;
    } catch (err) {
      if (!(err instanceof RemoteError) || err.status !== 413) throw err;
      report.warnings.push('a file larger than that Trace takes was left out');
    }
  }
}

function explain(err: RemoteError): string {
  if (err.status === 401) return 'that Trace no longer knows this token; connect again with a new one';
  return err.message;
}
