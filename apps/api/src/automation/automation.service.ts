import { randomBytes } from 'node:crypto';
import {
  BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit,
} from '@nestjs/common';
import mqtt from 'mqtt';
import { z } from 'zod';
import { accessFor, anyBrowsable, browsable, browsableKeys, hiddenKey, reachesFurther } from '../access/access.guard.js';
import { PERMISSION_INFO, type Permission } from '../access/permissions.js';
import { AppsService } from '../apps/apps.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import type { TraceEvent } from '../events/events.service.js';
import { BASE } from '../query/search.service.js';
import { compile, FIELDS, TqlError } from '../query/tql.js';
import { WorkItemsService } from '../work-items/work-items.service.js';
import type { UpdateWorkItemDto } from '../work-items/work-items.dto.js';
import {
  type Action, EVERY_MS, fill, ITEM_TRIGGERS, LIBRARY, matchTrigger, parseRule, type RuleInput, RuleSchema,
  TEMPLATE_VARS, TRIGGER_EVENTS, triggerLabel, type Vars,
} from './rules.js';

/** Most items one scheduled run acts on; the rest wait for the next run. */
const SCHEDULE_BATCH = 100;
const KEEP_RUNS = 200;
const ACTOR_PREFIX = 'automation:';
const publicUrl = () => (process.env.PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, '');
const STATUS_CHANGED = FIELDS.statuschanged.sql[0];
/** Most lines one digest message lists. */
const DIGEST_LINES = 15;

/** Messages a scheduled run collects, by action index, to send as one. */
type Digest = Map<number, string[]>;

interface RuleRow {
  id: string;
  workspace_id: string;
  name: string;
  projects: string[];
  trigger: RuleInput['trigger'];
  condition: string;
  actions: Action[];
  owner_id: string;
}

interface ItemRow {
  id: string;
  ref: string;
  project_key: string;
  title: string;
  status: string;
  state: string | null;
  priority: string;
  severity: string | null;
  assignee: string | null;
  labels: string[];
  parent_id: string | null;
}

/** What a rule's owner must be allowed to do in a project for the rule to run there. */
export function ruleNeeds(actions: Action[]): Permission[] {
  const needs = new Set<Permission>(['browse']);
  for (const a of actions) {
    if (a.do === 'create') needs.add('create_items');
    if (a.do !== 'set') continue;
    const { state, status, ...rest } = a.fields;
    if (state || status) needs.add('transition_items');
    if (Object.values(rest).some((v) => v !== undefined)) needs.add('edit_items');
  }
  return [...needs];
}

/** What one action did, for the run log. */
interface ActionResult {
  do: Action['do'];
  target: string;
  result: string;
}

/**
 * Runs automation rules. Item and test events come in over a shared MQTT subscription
 * (so several API replicas split them); scheduled rules are claimed from Postgres with
 * SKIP LOCKED. Changes made by a rule are not fed back to other rules, so rules can't loop.
 */
@Injectable()
export class AutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Automation');
  private client: mqtt.MqttClient | null = null;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly db: DbService,
    private readonly items: WorkItemsService,
    private readonly apps: AppsService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    if (process.env.AUTOMATION_WORKER === 'off') return;
    if (process.env.MQTT_URL) {
      this.client = mqtt.connect(process.env.MQTT_URL, {
        clientId: `trace-automation-${process.pid}-${randomBytes(3).toString('hex')}`,
        reconnectPeriod: 2000,
        username: process.env.MQTT_USERNAME,
        password: process.env.MQTT_PASSWORD,
      });
      this.client.on('connect', () => this.client!.subscribe('$share/trace-automation/trace/+/+/events', { qos: 1 }));
      this.client.on('message', (_topic, payload) => {
        let event: TraceEvent;
        try {
          event = JSON.parse(payload.toString('utf8'));
        } catch {
          return;
        }
        this.handle(event).catch((err) => this.log.warn(`${event.type}: ${(err as Error).message}`));
      });
      this.client.on('error', (err) => this.log.warn(`mqtt: ${err.message}`));
    }
    this.timer = setInterval(() => void this.tick(), 20_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.client?.endAsync();
  }

  // ---- rules ----

  library() {
    return { rules: LIBRARY, variables: TEMPLATE_VARS };
  }

  /** Rules as the caller may see them: without the projects, and the runs on items, they can't browse. */
  private ruleSql(ctx: RequestContext) {
    return `
    SELECT r.id, r.name, r.description, ${browsableKeys(ctx.userId, 'r')} AS projects, r.trigger, r.condition, r.actions, r.enabled,
           r.created_by AS "createdBy", r.created_at AS "createdAt", r.updated_at AS "updatedAt",
           r.last_run_at AS "lastRunAt", r.next_run_at AS "nextRunAt", r.runs,
           (SELECT json_build_object('status', x.status, 'at', x.at, 'ref', x.ref, 'error', x.error)
              FROM automation_runs x WHERE x.rule_id = r.id AND x.status <> 'no_match'
                AND NOT ${hiddenKey(ctx.userId, 'r.workspace_id', "split_part(x.ref, '-', 1)")} ORDER BY x.at DESC LIMIT 1) AS "lastRun"
      FROM automation_rules r
     WHERE r.workspace_id = $1 AND ${anyBrowsable(ctx.userId, 'r')}`;
  }

  private view(r: Record<string, any>): Record<string, any> {
    return { ...r, summary: triggerLabel(r.trigger) };
  }

  async list(ctx: RequestContext) {
    const { rows } = await this.db.query(`${this.ruleSql(ctx)} ORDER BY lower(r.name)`, [ctx.workspaceId]);
    return rows.map((r) => this.view(r));
  }

  async get(ctx: RequestContext, id: string) {
    const { rows } = await this.db.query(`${this.ruleSql(ctx)} AND r.id = $2`, [ctx.workspaceId, id]);
    if (!rows[0]) throw new NotFoundException(`no automation rule ${id}`);
    return this.view(rows[0]);
  }

  /** Parses and checks a rule against this workspace; bad input becomes a 400 with a plain message. */
  private async check(ctx: RequestContext, raw: unknown): Promise<RuleInput> {
    let rule: RuleInput;
    try {
      rule = parseRule(raw);
    } catch (err) {
      if (err instanceof z.ZodError) {
        const first = err.issues[0];
        throw new BadRequestException(`${first.path.join('.') || 'rule'}: ${first.message}`);
      }
      throw new BadRequestException((err as Error).message);
    }
    const tql = (label: string, q: string) => {
      if (!q) return;
      try {
        compile(q, { userId: ctx.userId, paramOffset: 2 });
      } catch (err) {
        if (err instanceof TqlError) throw new BadRequestException(`${label}: ${err.message}`);
        throw err;
      }
    };
    tql('condition', rule.condition);
    if (rule.trigger.on === 'schedule') tql('schedule query', rule.trigger.query);
    if (rule.projects.length) {
      const { rows } = await this.db.query<{ key: string }>(`SELECT p.key FROM projects p WHERE p.workspace_id = $1 AND p.key = ANY($2) AND ${browsable(ctx.userId)}`, [
        ctx.workspaceId, rule.projects,
      ]);
      const missing = rule.projects.filter((k) => !rows.some((r) => r.key === k));
      if (missing.length) throw new BadRequestException(`no project ${missing.join(', ')}`);
    }
    for (const [i, a] of rule.actions.entries()) {
      const label = `action ${i + 1}`;
      if (a.do === 'set') tql(`${label} "if"`, a.if);
      if (a.do === 'notify') {
        const { rowCount } = await this.db.query('SELECT 1 FROM app_installs WHERE id = $1 AND workspace_id = $2', [a.installId, ctx.workspaceId]);
        if (!rowCount) throw new BadRequestException(`${label}: no installed app ${a.installId}; install one on the Apps page`);
      }
      const assignee = a.do === 'set' ? a.fields.assignee : a.do === 'create' ? a.assignee : undefined;
      if (assignee && !['trigger', 'unassigned'].includes(assignee.toLowerCase())) {
        const { rowCount } = await this.db.query('SELECT 1 FROM users WHERE workspace_id = $1 AND lower(email) = lower($2)', [ctx.workspaceId, assignee]);
        if (!rowCount) throw new BadRequestException(`${label}: ${assignee} is not a member of this workspace`);
      }
    }
    return rule;
  }

  private firstRun(rule: RuleInput): Date | null {
    // A new or changed schedule runs within a minute, then on its interval.
    return rule.trigger.on === 'schedule' ? new Date(Date.now() + 30_000) : null;
  }

  async create(ctx: RequestContext, raw: unknown) {
    const rule = await this.check(ctx, raw);
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO automation_rules (workspace_id, name, description, projects, trigger, condition, actions, enabled, owner_id, created_by, next_run_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [ctx.workspaceId, rule.name, rule.description, rule.projects, rule.trigger, rule.condition, JSON.stringify(rule.actions),
        rule.enabled, ctx.userId, ctx.actor, this.firstRun(rule)],
    );
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'automation.created', target: rule.name, details: { trigger: triggerLabel(rule.trigger) } });
    return this.get(ctx, rows[0].id);
  }

  /** Replaces a rule's settings; `{"enabled": false}` alone turns it off. */
  async update(ctx: RequestContext, id: string, raw: Record<string, unknown>) {
    const current = await this.get(ctx, id);
    const { projects } = await this.mine(ctx, id);
    const merged = {
      name: current.name, description: current.description, projects, trigger: current.trigger,
      condition: current.condition, actions: current.actions, enabled: current.enabled, ...raw,
    };
    const rule = await this.check(ctx, merged);
    // A rule runs with its owner's access, so whoever changes what it does becomes its owner.
    const takesOver = Object.keys(raw).some((k) => k !== 'enabled');
    const triggerChanged = JSON.stringify(RuleSchema.shape.trigger.parse(current.trigger)) !== JSON.stringify(rule.trigger);
    await this.db.query(
      `UPDATE automation_rules SET name = $3, description = $4, projects = $5, trigger = $6, condition = $7, actions = $8,
              enabled = $9, updated_at = now(), owner_id = COALESCE($12, owner_id),
              next_run_at = CASE WHEN $10::boolean OR next_run_at IS NULL OR $6::jsonb->>'on' <> 'schedule' THEN $11::timestamptz ELSE next_run_at END
        WHERE id = $1 AND workspace_id = $2`,
      [id, ctx.workspaceId, rule.name, rule.description, rule.projects, rule.trigger, rule.condition, JSON.stringify(rule.actions),
        rule.enabled, triggerChanged, this.firstRun(rule), takesOver ? ctx.userId : null],
    );
    // A changed schedule starts over, so items it already acted on can match again.
    if (triggerChanged) await this.db.query('DELETE FROM automation_hits WHERE rule_id = $1', [id]);
    const changed = Object.keys(raw).filter((k) => JSON.stringify((current as any)[k]) !== JSON.stringify((rule as any)[k]));
    if (changed.length) {
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'automation.changed', target: rule.name, details: { changed } });
    }
    return this.get(ctx, id);
  }

  async remove(ctx: RequestContext, id: string) {
    const rule = await this.get(ctx, id);
    await this.mine(ctx, id);
    await this.db.query('DELETE FROM automation_rules WHERE id = $1', [id]);
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'automation.removed', target: rule.name });
    return { deleted: id };
  }

  async runs(ctx: RequestContext, id: string, limit = 50) {
    await this.get(ctx, id);
    const { rows } = await this.db.query(
      `SELECT id, trigger, ref, status, actions, error, ms, at FROM automation_runs
        WHERE rule_id = $1 AND NOT ${hiddenKey(ctx.userId, '$3', "split_part(ref, '-', 1)")} ORDER BY at DESC LIMIT $2`,
      [id, Math.min(Math.max(limit, 1), KEEP_RUNS), ctx.workspaceId],
    );
    return rows;
  }

  /**
   * Runs a rule now: a scheduled rule checks its query, an item rule runs on the given
   * item as if its trigger had fired (the condition still applies).
   */
  async runNow(ctx: RequestContext, id: string, ref?: string) {
    await this.get(ctx, id);
    const rule = await this.mine(ctx, id);
    if (rule.trigger.on === 'schedule') {
      const acted = await this.runSchedule(rule);
      return { acted, runs: await this.runs(ctx, id, Math.max(acted, 1)) };
    }
    if (!ITEM_TRIGGERS.includes(rule.trigger.on)) {
      throw new BadRequestException(`"${triggerLabel(rule.trigger)}" rules run when a test run reports; they can't be run by hand`);
    }
    if (!ref) throw new BadRequestException('give the item to run the rule on, such as {"ref": "WEB-12"}');
    const { item, project } = await this.items.resolve(this.db, ctx, ref);
    const mine = await accessFor(this.db, ctx.workspaceId, ctx.userId, project.key);
    if (!mine?.permissions.includes('browse')) throw new NotFoundException(`${ref.toUpperCase()} not found`);
    const event: TraceEvent = {
      type: 'manual', workspaceId: ctx.workspaceId, projectKey: ref.split('-')[0].toUpperCase(), ref: ref.toUpperCase(),
      entityId: item.id, actor: ctx.actor, at: new Date().toISOString(), data: {},
    };
    return this.execute(rule, event, item.id, true);
  }

  /** A rule the caller may change or run: one that works in no project they can't open. */
  private async mine(ctx: RequestContext, id: string): Promise<RuleRow> {
    const rule = await this.row(id);
    if (await reachesFurther(this.db, ctx.workspaceId, rule.owner_id, ctx.userId, rule.projects)) {
      throw new ForbiddenException("this rule also works in projects you can't open, so a workspace owner has to change or run it");
    }
    return rule;
  }

  private async row(id: string): Promise<RuleRow> {
    const { rows } = await this.db.query<RuleRow>(
      'SELECT id, workspace_id, name, projects, trigger, condition, actions, owner_id FROM automation_rules WHERE id = $1', [id],
    );
    if (!rows[0]) throw new NotFoundException(`no automation rule ${id}`);
    return rows[0];
  }

  // ---- running ----

  /** Runs every enabled rule whose trigger this event fires. */
  async handle(event: TraceEvent): Promise<number> {
    if (!event?.type || !event.workspaceId || !TRIGGER_EVENTS.has(event.type)) return 0;
    // Changes made by rules don't trigger rules, so two rules can't feed each other forever.
    if (typeof event.actor === 'string' && event.actor.startsWith(ACTOR_PREFIX)) return 0;
    const { rows } = await this.db.query<RuleRow>(
      `SELECT id, workspace_id, name, projects, trigger, condition, actions, owner_id FROM automation_rules
        WHERE workspace_id = $1 AND enabled AND trigger->>'on' <> 'schedule'
          AND (cardinality(projects) = 0 OR $2 = ANY(projects))`,
      [event.workspaceId, event.projectKey ?? ''],
    );
    let ran = 0;
    for (const rule of rows) {
      if (!matchTrigger(rule.trigger, event)) continue;
      const onItem = ITEM_TRIGGERS.includes(rule.trigger.on);
      await this.execute(rule, event, onItem ? event.entityId : null, false);
      ran++;
    }
    return ran;
  }

  /** Claims due scheduled rules (safe from several replicas) and trims the run log. */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (;;) {
        const { rows } = await this.db.query<RuleRow>(
          `UPDATE automation_rules SET next_run_at = now() + CASE trigger->>'every'
                  WHEN '15m' THEN interval '15 minutes' WHEN 'hour' THEN interval '1 hour' ELSE interval '1 day' END
            WHERE id IN (SELECT id FROM automation_rules WHERE enabled AND next_run_at <= now()
                          ORDER BY next_run_at LIMIT 5 FOR UPDATE SKIP LOCKED)
            RETURNING id, workspace_id, name, projects, trigger, condition, actions, owner_id`,
        );
        if (!rows.length) break;
        for (const rule of rows) await this.runSchedule(rule);
      }
      await this.db.query(
        `DELETE FROM automation_runs x USING (
           SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY rule_id ORDER BY at DESC) AS n FROM automation_runs) y
            WHERE n > ${KEEP_RUNS}) old WHERE x.id = old.id`,
      );
    } catch (err) {
      this.log.warn(`schedule: ${(err as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /** Acts on items matching a scheduled rule's query, once per item for each status it sits in. */
  async runSchedule(rule: RuleRow): Promise<number> {
    if (rule.trigger.on !== 'schedule') return 0;
    let q;
    try {
      q = compile(rule.trigger.query, { userId: rule.owner_id, paramOffset: 5 });
    } catch (err) {
      await this.record(rule, 'schedule', '', 'failed', [], (err as Error).message, 0);
      return 0;
    }
    const { rows } = await this.db.query<{ id: string }>(
      `SELECT w.id ${BASE}
          AND (cardinality($2::text[]) = 0 OR p.key = ANY($2))
          AND $4::text[] <@ project_permissions(p.id, $5)
          AND NOT EXISTS (SELECT 1 FROM automation_hits h WHERE h.rule_id = $3 AND h.work_item_id = w.id AND h.at >= ${STATUS_CHANGED})
          AND (${q.where})
        ORDER BY w.created_at LIMIT ${SCHEDULE_BATCH}`,
      [rule.workspace_id, rule.projects, rule.id, ruleNeeds(rule.actions), rule.owner_id, ...q.params],
    );
    await this.db.query('UPDATE automation_rules SET last_run_at = now() WHERE id = $1', [rule.id]);
    let acted = 0;
    // One message per run, not one per item: a new SLA rule can match dozens of items at once.
    const digest: Digest = new Map();
    for (const { id } of rows) {
      await this.db.query(
        `INSERT INTO automation_hits (rule_id, work_item_id) VALUES ($1, $2)
         ON CONFLICT (rule_id, work_item_id) DO UPDATE SET at = now()`,
        [rule.id, id],
      );
      const event: TraceEvent = {
        type: 'schedule', workspaceId: rule.workspace_id, projectKey: '', ref: '', entityId: id,
        actor: ACTOR_PREFIX + rule.name, at: new Date().toISOString(), data: {},
      };
      const run = await this.execute(rule, event, id, false, digest);
      if (run.status === 'done') acted++;
    }
    await this.sendDigest(rule, digest);
    return acted;
  }

  /** Sends each notify action's collected lines as one message. */
  private async sendDigest(rule: RuleRow, digest: Digest) {
    for (const [index, lines] of digest) {
      const a = rule.actions[index];
      if (a?.do !== 'notify' || !lines.length) continue;
      const shown = lines.slice(0, DIGEST_LINES);
      const more = lines.length - shown.length;
      const message = lines.length === 1
        ? lines[0]
        : `${lines.length} items matched "${rule.name}":\n${shown.map((l) => `• ${l}`).join('\n')}${more ? `\n…and ${more} more` : ''}`;
      const started = Date.now();
      let error: string | null = null;
      try {
        const queued = await this.apps.notify(rule.workspace_id, a.installId, {
          type: 'automation.message', workspaceId: rule.workspace_id, projectKey: rule.projects[0] ?? '', ref: '',
          entityId: rule.id, actor: ACTOR_PREFIX + rule.name, at: new Date().toISOString(), data: { message, rule: rule.name },
        });
        if (!queued) error = 'the app this rule sends to is turned off or was removed';
      } catch (err) {
        error = (err as Error).message;
      }
      const { rows } = await this.db.query<{ name: string }>('SELECT name FROM app_installs WHERE id = $1', [a.installId]);
      await this.record(rule, 'schedule', '', error ? 'failed' : 'done',
        error ? [] : [{ do: 'notify', target: rows[0]?.name ?? 'app', result: `sent one message for ${lines.length} ${lines.length === 1 ? 'item' : 'items'}` }],
        error, Date.now() - started);
    }
  }

  /** What the rule's owner lacks in a project, or null when the rule may run there. */
  private async ownerLacks(rule: RuleRow, key: string): Promise<string | null> {
    const access = await accessFor(this.db, rule.workspace_id, rule.owner_id, key);
    if (!access) return null; // no such project, so nothing to protect
    return ruleNeeds(rule.actions).find((p) => !access.permissions.includes(p)) ?? null;
  }

  private ctxFor(rule: RuleRow): RequestContext {
    return { workspaceId: rule.workspace_id, userId: rule.owner_id, role: 'admin', actor: ACTOR_PREFIX + rule.name };
  }

  private async item(workspaceId: string, id: string): Promise<ItemRow | null> {
    const { rows } = await this.db.query<ItemRow>(
      `SELECT w.id, p.key || '-' || w.number AS ref, p.key AS project_key, w.title, w.status, w.priority, w.severity,
              w.labels, w.parent_id, u.email AS assignee,
              (SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id) AS state
         FROM work_items w JOIN projects p ON p.id = w.project_id LEFT JOIN users u ON u.id = w.assignee_id
        WHERE w.id = $1 AND p.workspace_id = $2`,
      [id, workspaceId],
    );
    return rows[0] ?? null;
  }

  /** Whether an item matches TQL, with the rule owner as "me". */
  private async matches(rule: RuleRow, itemId: string, tql: string): Promise<boolean> {
    if (!tql) return true;
    const q = compile(tql, { userId: rule.owner_id, paramOffset: 2 });
    const { rowCount } = await this.db.query(`SELECT 1 ${BASE} AND w.id = $2 AND (${q.where})`, [rule.workspace_id, itemId, ...q.params]);
    return (rowCount ?? 0) > 0;
  }

  private vars(rule: RuleRow, event: TraceEvent, item: ItemRow | null): Vars {
    const d = (event.data ?? {}) as Record<string, any>;
    const failed = Array.isArray(d.failed) ? (d.failed as string[]) : [];
    const isRun = event.type.startsWith('test_');
    return {
      rule: rule.name, url: publicUrl(), actor: event.actor?.startsWith(ACTOR_PREFIX) ? 'automation' : event.actor,
      project: item?.project_key ?? event.projectKey,
      ref: item?.ref ?? event.ref, title: item?.title ?? (typeof d.title === 'string' ? d.title : ''),
      status: item?.status.replace(/_/g, ' ') ?? '', state: item?.state ?? item?.status ?? '',
      priority: item?.priority ?? '', severity: item?.severity ?? '', assignee: item?.assignee ?? 'nobody',
      run: isRun ? event.ref : '',
      failed: failed.length ? `${failed.slice(0, 10).join(', ')}${failed.length > 10 ? ` and ${failed.length - 10} more` : ''}` : String(d.counts?.failed ?? 0),
      case: typeof d.caseRef === 'string' ? d.caseRef : '',
    };
  }

  private async userId(rule: RuleRow, who: string, event: TraceEvent): Promise<string | null> {
    if (who.toLowerCase() === 'unassigned') return null;
    const email = who.toLowerCase() === 'trigger' ? event.actor : who;
    const { rows } = await this.db.query<{ id: string }>(
      'SELECT id FROM users WHERE workspace_id = $1 AND lower(email) = lower($2)', [rule.workspace_id, email ?? ''],
    );
    if (!rows[0]) throw new Error(`${email} is not a member of this workspace`);
    return rows[0].id;
  }

  private async act(rule: RuleRow, a: Action, index: number, event: TraceEvent, item: ItemRow | null, vars: Vars, digest?: Digest): Promise<ActionResult> {
    const ctx = this.ctxFor(rule);
    if (a.do === 'set') {
      if (!item) throw new Error('this trigger has no item to change');
      let target: ItemRow | null = item;
      if (a.target === 'parent') {
        target = item.parent_id ? await this.item(rule.workspace_id, item.parent_id) : null;
        if (!target) return { do: 'set', target: item.ref, result: `${item.ref} has no parent; nothing to change` };
        if (target.project_key !== item.project_key && (await this.ownerLacks(rule, target.project_key))) {
          throw new Error("the rule's owner can't change the parent item");
        }
      }
      if (a.if && !(await this.matches(rule, target.id, a.if))) {
        return { do: 'set', target: target.ref, result: `skipped: ${target.ref} doesn't match ${a.if}` };
      }
      const f = a.fields;
      if (a.forwardOnly && (f.state || f.status)) {
        // Compare places in the workflow: the target status (or the first of the stage) against where the item is.
        const { rows } = await this.db.query(
          `SELECT (SELECT position FROM workflow_states WHERE id = w.state_id) AS here,
             (SELECT position FROM workflow_states s WHERE s.project_id = w.project_id
                AND (lower(s.name) = lower($2) OR ($2 IS NULL AND s.stage = $3)) ORDER BY position LIMIT 1) AS there
           FROM work_items w WHERE w.id = $1`,
          [target.id, f.state ?? null, f.status ?? null],
        );
        const { here, there } = rows[0] ?? {};
        if (here !== null && there !== null && there !== undefined && there <= here) {
          return { do: 'set', target: target.ref, result: `skipped: ${target.ref} is already at or past ${f.state ?? f.status}` };
        }
      }
      const dto: UpdateWorkItemDto = {};
      if (f.state) dto.state = f.state;
      if (f.status) dto.status = f.status;
      if (f.priority) dto.priority = f.priority;
      if (f.severity) dto.severity = f.severity;
      if (f.assignee) dto.assigneeId = await this.userId(rule, f.assignee, event);
      if (f.addLabels || f.removeLabels) {
        const drop = new Set((f.removeLabels ?? []).map((l) => l.toLowerCase()));
        dto.labels = [...target.labels, ...(f.addLabels ?? [])].filter((l) => !drop.has(l.toLowerCase()));
      }
      const before = target;
      const after = await this.items.update(ctx, target.ref, dto);
      const parts: string[] = [];
      const show = (v: unknown) => (v === null || v === undefined || v === '' ? 'none' : String(v).replace(/_/g, ' '));
      if (after.state !== before.state || after.status !== before.status) parts.push(`status: ${show(before.state ?? before.status)} → ${show(after.state ?? after.status)}`);
      if (after.priority !== before.priority) parts.push(`priority: ${show(before.priority)} → ${show(after.priority)}`);
      if (after.severity !== before.severity) parts.push(`severity: ${show(before.severity)} → ${show(after.severity)}`);
      const added = (after.labels as string[]).filter((l) => !before.labels.includes(l));
      const removed = before.labels.filter((l) => !(after.labels as string[]).includes(l));
      if (added.length) parts.push(`labels + ${added.join(', ')}`);
      if (removed.length) parts.push(`labels − ${removed.join(', ')}`);
      if (f.assignee) {
        const now = await this.item(rule.workspace_id, before.id);
        if (now?.assignee !== before.assignee) parts.push(`assignee: ${show(before.assignee)} → ${show(now?.assignee)}`);
      }
      return { do: 'set', target: target.ref, result: parts.join('; ') || 'already set; nothing changed' };
    }
    if (a.do === 'create') {
      const key = item?.project_key ?? event.projectKey ?? rule.projects[0];
      if (!key) throw new Error('no project to create the item in');
      // As in Jira, work put under a story, task or bug is a subtask; only an epic holds stories and tasks.
      let issueType = a.issueType;
      if (a.underItem && item && !issueType && a.type !== 'bug') {
        const { rows } = await this.db.query(
          `SELECT t.name FROM item_types t JOIN projects p ON p.id = t.project_id JOIN work_items w ON w.project_id = p.id
           WHERE w.id = $1 AND w.type <> 'epic' AND t.subtask ORDER BY t.position LIMIT 1`,
          [item.id],
        );
        issueType = rows[0]?.name;
      }
      const created = await this.items.create(ctx, key, {
        type: issueType && issueType !== a.issueType ? undefined : a.type,
        issueType,
        title: fill(a.title, vars).slice(0, 300),
        description: a.description ? fill(a.description, vars) : undefined,
        parentRef: a.underItem && item ? item.ref : undefined,
        priority: a.priority,
        severity: a.type === 'bug' ? a.severity : undefined,
        labels: a.labels,
        assigneeId: a.assignee ? (await this.userId(rule, a.assignee, event)) ?? undefined : undefined,
      } as any);
      return { do: 'create', target: created.ref, result: `created ${created.ref} "${created.title}"` };
    }
    const message = fill(a.message, vars);
    if (digest) {
      digest.set(index, [...(digest.get(index) ?? []), message]);
      const { rows } = await this.db.query<{ name: string }>('SELECT name FROM app_installs WHERE id = $1', [a.installId]);
      return { do: 'notify', target: rows[0]?.name ?? 'app', result: 'added to this run\'s message' };
    }
    const queued = await this.apps.notify(rule.workspace_id, a.installId, {
      type: 'automation.message', workspaceId: rule.workspace_id, projectKey: String(vars.project ?? ''),
      ref: String(vars.ref ?? ''), entityId: item?.id ?? event.entityId, actor: ctx.actor, at: new Date().toISOString(),
      data: { message, rule: rule.name, title: vars.title },
    });
    const { rows } = await this.db.query<{ name: string }>('SELECT name FROM app_installs WHERE id = $1', [a.installId]);
    if (!queued) throw new Error(rows[0] ? `${rows[0].name} is turned off` : 'the app this rule sends to was removed');
    return { do: 'notify', target: rows[0]?.name ?? 'app', result: `sent "${message.slice(0, 120)}"` };
  }

  /** Checks the condition and runs the actions in order; the first failure stops the rest. */
  private async execute(rule: RuleRow, event: TraceEvent, itemId: string | null, manual: boolean, digest?: Digest) {
    const started = Date.now();
    const label = event.type === 'schedule' ? 'schedule' : event.type === 'manual' ? 'run by hand' : event.type;
    let item: ItemRow | null = null;
    const results: ActionResult[] = [];
    try {
      if (itemId) {
        item = await this.item(rule.workspace_id, itemId);
        if (!item) return this.record(rule, label, event.ref ?? '', 'failed', [], 'the item is gone', Date.now() - started);
      }
      // A rule reaches no further than its owner. One set for this project says so in its log; one for all projects skips it.
      const key = item?.project_key ?? event.projectKey;
      const lacks = key ? await this.ownerLacks(rule, key) : null;
      if (lacks) {
        const ref = item?.ref ?? event.ref ?? '';
        if (!manual && !rule.projects.includes(key)) return { status: 'no_match' as const, ref };
        return this.record(rule, label, ref, 'failed', [], `the rule's owner needs the "${PERMISSION_INFO[lacks as Permission].label}" permission in ${key}`, Date.now() - started);
      }
      if (item && rule.condition && !(await this.matches(rule, item.id, rule.condition))) {
        // Misses from events would flood the log; only say so when someone ran it by hand.
        if (manual) return this.record(rule, label, item.ref, 'no_match', [], `${item.ref} doesn't match ${rule.condition}`, Date.now() - started);
        return { status: 'no_match' as const, ref: item.ref };
      }
      const vars = this.vars(rule, event, item);
      for (const [i, a] of rule.actions.entries()) results.push(await this.act(rule, a, i, event, item, vars, digest));
      return this.record(rule, label, item?.ref ?? event.ref ?? '', 'done', results, null, Date.now() - started);
    } catch (err) {
      const message = (err as { response?: { message?: unknown } }).response?.message ?? (err as Error).message;
      return this.record(rule, label, item?.ref ?? event.ref ?? '', 'failed', results, String(message).slice(0, 500), Date.now() - started);
    }
  }

  private async record(rule: RuleRow, trigger: string, ref: string, status: 'done' | 'no_match' | 'failed', actions: ActionResult[], error: string | null, ms: number) {
    const { rows } = await this.db.query(
      `INSERT INTO automation_runs (rule_id, trigger, ref, status, actions, error, ms) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, trigger, ref, status, actions, error, ms, at`,
      [rule.id, trigger, ref, status, JSON.stringify(actions), error, ms],
    );
    if (status !== 'no_match') {
      await this.db.query('UPDATE automation_rules SET runs = runs + 1, last_run_at = now() WHERE id = $1', [rule.id]);
    }
    return rows[0] as { status: string; ref: string };
  }
}
