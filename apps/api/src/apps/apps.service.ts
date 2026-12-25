import {
  BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import mqtt from 'mqtt';
import { anyBrowsable, browsable, browsableKeys, hiddenKey, reachesFurther } from '../access/access.guard.js';
import { SecretBox } from '../common/secret-box.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import type { TraceEvent } from '../events/events.service.js';
import { EVENT_NAMES, EVENT_TYPES, loadCatalog, type Format, type Manifest } from './catalog.js';
import { render, sign } from './render.js';
import { checkResolves, checkUrl, TargetError, urlHint } from './target.js';

export interface InstallInput {
  appId: string;
  name?: string;
  url: string;
  events?: string[];
  projects?: string[];
}
export interface InstallPatch {
  name?: string;
  url?: string;
  events?: string[];
  projects?: string[];
  enabled?: boolean;
}

/** Seconds to wait before each retry; after the last one a delivery is marked failed. */
export const RETRY_AFTER = [30, 120, 600, 3600, 6 * 3600];
const SEND_TIMEOUT_MS = 10_000;
const KEEP_DELIVERIES = 200;

const publicUrl = () => (process.env.PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, '');

/** What a builtin entry's status line says, from what the workspace has set up. */
const BUILTIN_STATUS: Record<string, { sql: string; on: string; off: string }> = {
  github: { sql: 'SELECT 1 FROM github_settings WHERE workspace_id = $1', on: 'Connected', off: 'Not connected' },
  jira: { sql: 'SELECT 1 FROM jira_settings WHERE workspace_id = $1', on: 'Connected', off: 'Not connected' },
  testrail: { sql: 'SELECT 1 FROM testrail_settings WHERE workspace_id = $1', on: 'Connected', off: 'Not connected' },
  claude: { sql: 'SELECT 1 FROM ai_settings WHERE workspace_id = $1', on: 'Key set', off: 'No key' },
  'ci-results': {
    sql: `SELECT 1 FROM test_runs r JOIN projects p ON p.id = r.project_id WHERE p.workspace_id = $1 AND r.source = 'ci' LIMIT 1`,
    on: 'Receiving runs', off: 'No runs yet',
  },
  'browser-runner': {
    sql: `SELECT 1 FROM test_runs r JOIN projects p ON p.id = r.project_id WHERE p.workspace_id = $1 AND r.source = 'browser' LIMIT 1`,
    on: 'In use', off: 'Not used yet',
  },
  'mcp-agents': {
    sql: `SELECT 1 FROM tokens WHERE workspace_id = $1 AND kind = 'agent' AND revoked_at IS NULL LIMIT 1`,
    on: 'Agent token made', off: 'No agent tokens',
  },
};

/**
 * The marketplace: a catalog of apps read from marketplace/*.json, installs that send a
 * workspace's events to Slack, Teams, Discord, Google Chat, Mattermost or any webhook,
 * and a delivery log with retries. Events arrive over MQTT (a shared subscription, so
 * several API replicas split them), are queued in Postgres and sent by a small worker
 * that claims due deliveries with SKIP LOCKED.
 */
@Injectable()
export class AppsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Apps');
  private readonly box = SecretBox.fromEnv();
  readonly catalog: Manifest[] = loadCatalog();
  private readonly byId = new Map(this.catalog.map((m) => [m.id, m]));
  private client: mqtt.MqttClient | null = null;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  onModuleInit() {
    if (process.env.APPS_WORKER === 'off') return;
    if (process.env.MQTT_URL) {
      this.client = mqtt.connect(process.env.MQTT_URL, {
        clientId: `trace-apps-${process.pid}-${randomBytes(3).toString('hex')}`,
        reconnectPeriod: 2000,
        username: process.env.MQTT_USERNAME,
        password: process.env.MQTT_PASSWORD,
      });
      this.client.on('connect', () => this.client!.subscribe('$share/trace-apps/trace/+/+/events', { qos: 1 }));
      this.client.on('message', (_topic, payload) => {
        let event: TraceEvent;
        try {
          event = JSON.parse(payload.toString('utf8'));
        } catch {
          return;
        }
        this.enqueue(event).catch((err) => this.log.warn(`queue ${event.type}: ${(err as Error).message}`));
      });
      this.client.on('error', (err) => this.log.warn(`mqtt: ${err.message}`));
    }
    this.timer = setInterval(() => void this.tick(), 2000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.client?.endAsync();
  }

  private need(): SecretBox {
    if (!this.box) throw new ServiceUnavailableException('set TRACE_SECRET_KEY on the server to install apps');
    return this.box;
  }

  private manifest(appId: string): Manifest {
    const m = this.byId.get(appId);
    if (!m) throw new NotFoundException(`no app named ${appId}`);
    return m;
  }

  /** The catalog, each entry with how many installs this workspace has or, for builtins, its status. */
  async list(ctx: RequestContext) {
    const { rows } = await this.db.query<{ app_id: string; n: number }>(
      'SELECT app_id, count(*)::int AS n FROM app_installs WHERE workspace_id = $1 GROUP BY app_id',
      [ctx.workspaceId],
    );
    const counts = new Map(rows.map((r) => [r.app_id, r.n]));
    const apps = await Promise.all(
      this.catalog.map(async (m) => {
        let status: { on: boolean; label: string } | null = null;
        const s = BUILTIN_STATUS[m.id];
        if (m.kind === 'builtin' && s) {
          const on = (await this.db.query(s.sql, [ctx.workspaceId])).rows.length > 0;
          status = { on, label: on ? s.on : s.off };
        }
        return { ...m, installs: counts.get(m.id) ?? 0, status };
      }),
    );
    return { serverReady: this.box !== null, events: EVENT_TYPES, apps };
  }

  private async projectKeys(ctx: RequestContext, keys: string[]) {
    const wanted = [...new Set(keys.map((k) => k.trim().toUpperCase()).filter(Boolean))];
    if (!wanted.length) return [];
    const { rows } = await this.db.query<{ key: string }>(
      `SELECT p.key FROM projects p WHERE p.workspace_id = $1 AND p.key = ANY($2) AND ${browsable(ctx.userId)}`, [ctx.workspaceId, wanted],
    );
    const found = new Set(rows.map((r) => r.key));
    const missing = wanted.filter((k) => !found.has(k));
    if (missing.length) throw new BadRequestException(`no project ${missing.join(', ')}`);
    return wanted;
  }

  private events(list: string[] | undefined, m: Manifest) {
    const events = [...new Set(list ?? m.defaultEvents)];
    const unknown = events.filter((e) => !EVENT_NAMES.includes(e));
    if (unknown.length) throw new BadRequestException(`unknown events: ${unknown.join(', ')}`);
    if (!events.length) throw new BadRequestException('pick at least one event');
    return events;
  }

  private target(raw: string, m: Manifest) {
    try {
      return checkUrl(raw, m.url?.hosts ?? []);
    } catch (err) {
      if (err instanceof TargetError) throw new BadRequestException(err.message);
      throw err;
    }
  }

  private view(r: Record<string, any>) {
    const m = this.byId.get(r.app_id);
    return {
      id: r.id, appId: r.app_id, appName: m?.name ?? r.app_id, name: r.name, urlHint: r.url_hint,
      signed: Boolean(r.signing_secret_sealed), events: r.events, projects: r.projects, enabled: r.enabled,
      createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at,
      lastDelivery: r.last_status ? { status: r.last_status, code: r.last_code, at: r.last_at } : null,
      failing: r.failing ?? 0,
    };
  }

  private readonly installSql = `
    SELECT i.*, d.status AS last_status, d.response_code AS last_code, coalesce(d.finished_at, d.created_at) AS last_at,
           (SELECT count(*)::int FROM app_deliveries f WHERE f.install_id = i.id AND f.status = 'failed'
              AND f.created_at > now() - interval '1 day') AS failing
      FROM app_installs i
      LEFT JOIN LATERAL (SELECT * FROM app_deliveries x WHERE x.install_id = i.id AND x.event_type <> 'ping'
                          ORDER BY x.created_at DESC LIMIT 1) d ON true`;

  async installs(ctx: RequestContext, appId?: string) {
    // Without the projects the caller can't browse, and without connections that are only for those.
    const { rows } = await this.db.query(
      `SELECT v.*, ${browsableKeys(ctx.userId, 'v')} AS shown_projects FROM (${this.installSql}) v
        WHERE v.workspace_id = $1 AND ${anyBrowsable(ctx.userId, 'v')} AND ($2::text IS NULL OR v.app_id = $2) ORDER BY v.created_at`,
      [ctx.workspaceId, appId ?? null],
    );
    return rows.map((r) => this.view({ ...r, projects: r.shown_projects }));
  }

  private async one(ctx: RequestContext, id: string) {
    const { rows } = await this.db.query(`${this.installSql} WHERE i.workspace_id = $1 AND i.id = $2 AND ${anyBrowsable(ctx.userId, 'i')}`, [ctx.workspaceId, id]);
    if (!rows[0]) throw new NotFoundException('no such install');
    return rows[0];
  }

  /** An install the caller may change, test or remove: one that sends from no project they can't open. */
  private async mine(ctx: RequestContext, id: string) {
    const row = await this.one(ctx, id);
    if (await reachesFurther(this.db, ctx.workspaceId, row.owner_id, ctx.userId, row.projects)) {
      throw new ForbiddenException("this app also sends from projects you can't open, so a workspace owner has to change it");
    }
    return row;
  }

  /** Adds an install. The generic webhook gets a signing secret, shown once. */
  async install(ctx: RequestContext, dto: InstallInput) {
    const box = this.need();
    const m = this.manifest(dto.appId);
    if (m.kind !== 'webhook') throw new BadRequestException(`${m.name} is built in; set it up in ${m.opens}`);
    const url = this.target(dto.url, m);
    const events = this.events(dto.events, m);
    const projects = await this.projectKeys(ctx, dto.projects ?? []);
    const secret = m.format === 'json' ? `whsec_${randomBytes(24).toString('base64url')}` : null;
    const { rows } = await this.db.query(
      `INSERT INTO app_installs (workspace_id, app_id, name, url_sealed, url_hint, signing_secret_sealed, events, projects, created_by, owner_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [ctx.workspaceId, m.id, dto.name?.trim() || m.name, box.seal(url.toString()), urlHint(url),
       secret ? box.seal(secret) : null, events, projects, ctx.actor, ctx.userId],
    );
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'app.installed', target: m.name, details: { install: rows[0].id, host: url.host, events } });
    return { ...this.view(await this.one(ctx, rows[0].id)), signingSecret: secret };
  }

  async update(ctx: RequestContext, id: string, dto: InstallPatch) {
    const box = this.need();
    const row = await this.mine(ctx, id);
    const m = this.manifest(row.app_id);
    const sets: string[] = [];
    const params: unknown[] = [ctx.workspaceId, id];
    const set = (col: string, v: unknown) => (params.push(v), sets.push(`${col} = $${params.length}`));
    if (dto.name !== undefined) set('name', dto.name.trim() || m.name);
    if (dto.url !== undefined) {
      const url = this.target(dto.url, m);
      set('url_sealed', box.seal(url.toString()));
      set('url_hint', urlHint(url));
    }
    if (dto.events !== undefined) set('events', this.events(dto.events, m));
    if (dto.projects !== undefined) set('projects', await this.projectKeys(ctx, dto.projects));
    if (dto.enabled !== undefined) set('enabled', dto.enabled);
    // An app sends what its owner can open, so whoever changes what it sends or where becomes its owner.
    if (dto.url !== undefined || dto.events !== undefined || dto.projects !== undefined) set('owner_id', ctx.userId);
    if (sets.length) {
      await this.db.query(`UPDATE app_installs SET ${sets.join(', ')}, updated_at = now() WHERE workspace_id = $1 AND id = $2`, params);
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'app.changed', target: row.name,
        details: { install: id, fields: Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined) },
      });
    }
    return this.view(await this.one(ctx, id));
  }

  async remove(ctx: RequestContext, id: string) {
    const row = await this.mine(ctx, id);
    await this.db.query('DELETE FROM app_installs WHERE workspace_id = $1 AND id = $2', [ctx.workspaceId, id]);
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'app.removed', target: row.name, details: { install: id } });
    return { removed: true };
  }

  async deliveries(ctx: RequestContext, id: string, limit = 50) {
    await this.one(ctx, id);
    const { rows } = await this.db.query(
      `SELECT id, event_type, ref, status, attempts, response_code, error, ms, created_at, finished_at, next_at
         FROM app_deliveries WHERE install_id = $1 AND NOT ${hiddenKey(ctx.userId, '$3', "split_part(ref, '-', 1)")} ORDER BY created_at DESC LIMIT $2`,
      [id, Math.min(Math.max(limit, 1), KEEP_DELIVERIES), ctx.workspaceId],
    );
    return rows.map((r) => ({
      id: r.id, event: r.event_type, ref: r.ref, status: r.status, attempts: r.attempts, code: r.response_code,
      error: r.error, ms: r.ms, createdAt: r.created_at, finishedAt: r.finished_at,
      nextAt: r.status === 'pending' ? r.next_at : null,
    }));
  }

  /** Sends a test message now and reports what came back. */
  async test(ctx: RequestContext, id: string) {
    const row = await this.mine(ctx, id);
    const event: TraceEvent = {
      type: 'ping', workspaceId: ctx.workspaceId, projectKey: '', ref: '', entityId: id, actor: ctx.actor,
      at: new Date().toISOString(), data: { app: row.app_id },
    };
    const { rows } = await this.db.query(
      `INSERT INTO app_deliveries (install_id, event_type, ref, event, attempts, next_at)
       VALUES ($1, 'ping', '', $2, 0, now() + interval '1 hour') RETURNING id`,
      [id, event],
    );
    // Sent once, now, with no retries: the admin is waiting for the answer.
    const result = await this.send(rows[0].id, true);
    return result;
  }

  async retry(ctx: RequestContext, deliveryId: string) {
    const { rows } = await this.db.query(
      `UPDATE app_deliveries d SET status = 'pending', next_at = now() + interval '1 hour', error = NULL
         FROM app_installs i WHERE d.id = $2 AND d.install_id = i.id AND i.workspace_id = $1 AND d.status = 'failed'
           AND NOT ${hiddenKey(ctx.userId, '$1', "split_part(d.ref, '-', 1)")}
       RETURNING d.id`,
      [ctx.workspaceId, deliveryId],
    );
    if (!rows[0]) throw new NotFoundException('no failed delivery with that id');
    return this.send(rows[0].id, true);
  }

  /**
   * Queues a message from an automation rule on one install, whatever events it was
   * installed for. Returns false when the install is gone or turned off.
   */
  async notify(workspaceId: string, installId: string, event: TraceEvent): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `INSERT INTO app_deliveries (install_id, event_type, ref, event)
       SELECT id, $3, $4, $5 FROM app_installs WHERE id = $2 AND workspace_id = $1 AND enabled`,
      [workspaceId, installId, event.type, event.ref ?? '', event],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Queues one delivery for each enabled install that wants this event and whose owner can open its project. */
  async enqueue(event: TraceEvent): Promise<number> {
    if (!event?.type || !event.workspaceId || !EVENT_NAMES.includes(event.type)) return 0;
    const { rowCount } = await this.db.query(
      `INSERT INTO app_deliveries (install_id, event_type, ref, event)
       SELECT id, $2, $3, $4 FROM app_installs
        WHERE workspace_id = $1 AND enabled AND $2 = ANY(events)
          AND (cardinality(projects) = 0 OR $5 = ANY(projects))
          AND ($5 = '' OR EXISTS (SELECT 1 FROM projects p WHERE p.workspace_id = $1 AND p.key = $5
                AND 'browse' = ANY(project_permissions(p.id, owner_id))))`,
      [event.workspaceId, event.type, event.ref ?? '', event, event.projectKey ?? ''],
    );
    return rowCount ?? 0;
  }

  /** Sends what is due. Safe to run from several replicas at once. */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (;;) {
        const { rows } = await this.db.query<{ id: string }>(
          `UPDATE app_deliveries SET next_at = now() + interval '1 minute'
            WHERE id IN (SELECT id FROM app_deliveries WHERE status = 'pending' AND next_at <= now()
                          ORDER BY next_at LIMIT 10 FOR UPDATE SKIP LOCKED)
            RETURNING id`,
        );
        if (!rows.length) break;
        await Promise.all(rows.map((r) => this.send(r.id, false)));
      }
      // Keep the newest deliveries of each install.
      await this.db.query(
        `DELETE FROM app_deliveries d USING (
           SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY install_id ORDER BY created_at DESC) AS n FROM app_deliveries) x
            WHERE n > ${KEEP_DELIVERIES}) old WHERE d.id = old.id`,
      );
    } catch (err) {
      this.log.warn(`worker: ${(err as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /** Sends one delivery and records the outcome. `once` means no retry is scheduled. */
  async send(deliveryId: string, once: boolean) {
    const { rows } = await this.db.query(
      `SELECT d.id, d.event, d.attempts, i.app_id, i.url_sealed, i.signing_secret_sealed
         FROM app_deliveries d JOIN app_installs i ON i.id = d.install_id WHERE d.id = $1`,
      [deliveryId],
    );
    const d = rows[0];
    if (!d) return { status: 'failed', error: 'gone' };
    const m = this.byId.get(d.app_id);
    const started = Date.now();
    let code: number | null = null;
    let error: string | null = null;
    try {
      if (!this.box) throw new TargetError('TRACE_SECRET_KEY is not set');
      if (!m?.format) throw new TargetError(`the ${d.app_id} app is no longer in the marketplace`);
      const url = new URL(this.box.open(d.url_sealed));
      await checkResolves(url);
      const event = d.event as TraceEvent;
      const body = JSON.stringify(render(m.format as Format, event, publicUrl()));
      const headers: Record<string, string> = {
        'content-type': 'application/json', 'user-agent': 'Trace-Webhooks/1',
        'x-trace-event': event.type, 'x-trace-delivery': d.id,
      };
      if (d.signing_secret_sealed) headers['x-trace-signature'] = sign(this.box.open(d.signing_secret_sealed), body);
      // No redirects: a redirect could point the server somewhere the checks above refused.
      const res = await fetch(url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
      code = res.status;
      const text = await res.text().catch(() => '');
      if (res.status < 200 || res.status >= 300) error = `${res.status} ${res.statusText}${text ? `: ${text.slice(0, 200)}` : ''}`;
    } catch (err) {
      error = (err as Error).name === 'TimeoutError' ? `no answer in ${SEND_TIMEOUT_MS / 1000}s` : (err as Error).message.slice(0, 300);
    }
    const ms = Date.now() - started;
    const attempts = d.attempts + 1;
    // 4xx other than 408 and 429 won't get better by waiting; neither will a refused address.
    const permanent = code !== null && code >= 400 && code < 500 && code !== 408 && code !== 429;
    const retryIn = !error ? null : once || permanent || attempts > RETRY_AFTER.length ? null : RETRY_AFTER[attempts - 1];
    const status = !error ? 'delivered' : retryIn ? 'pending' : 'failed';
    await this.db.query(
      `UPDATE app_deliveries SET status = $2, attempts = $3, response_code = $4, error = $5, ms = $6,
              next_at = CASE WHEN $7::int IS NULL THEN next_at ELSE now() + make_interval(secs => $7) END,
              finished_at = CASE WHEN $2 = 'pending' THEN NULL ELSE now() END
        WHERE id = $1`,
      [d.id, status, attempts, code, error, ms, retryIn],
    );
    return { id: d.id, status, code, error, ms, retryIn };
  }
}
