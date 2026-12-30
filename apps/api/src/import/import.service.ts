import { AuditService } from '../audit/audit.service.js';
import { BadRequestException, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { cleanLabels } from '../work-items/work-items.dto.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { setItemComponents } from '../components/components.service.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { SprintReportsService } from '../sprint-reports/sprint-reports.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { jiraNumber, planJira, planTestRail, type Plan, type PlannedCase, type PlannedItem } from './mapping.js';
import { jiraPeople, saveJiraComments, saveJiraLinks, type JiraPerson } from './jira-extras.js';
import { decide, editedFields, type FieldValues, type SyncedField } from './refresh.js';
import type { PlannedRun } from './testrail-api.js';
import type { JiraVersion } from './jira-api.js';

const MAX_ROWS = 5000;

/** Raise it when an issue from Jira's API is read in more detail, so copies made before are read again. */
const SNAPSHOT_VERSION = 3;

export interface ImportReport {
  source: 'jira' | 'jira-api' | 'testrail' | 'testrail-api' | 'testrail-runs';
  dryRun: boolean;
  created: number;
  /** Rows already imported before and unchanged since; re-running an import skips them. */
  skipped: number;
  /** Jira issues imported before that changed in Jira since, updated here. */
  updated?: number;
  /** New releases and sprints, by name. */
  createdReleases: string[];
  createdSprints: string[];
  /** Source key to Trace ref, such as `PROJ-12 -> WEB-7`. */
  mapping: Record<string, string>;
  warnings: string[];
}

interface ItemLinks {
  releaseId: string | null; sprintId: string | null; assigneeId: string | null;
  /** Set on new items only; a refresh leaves the reporter as it is here. */
  reporterId?: string | null;
  stateId?: string | null; componentIds?: string[]; itemTypeId?: string | null;
}

/** The values Trace takes from a Jira issue, as stored on an item, to compare and to keep as the snapshot. */
function jiraValues(item: PlannedItem, links: ItemLinks): FieldValues {
  return {
    title: item.title, description: item.description,
    status: links.stateId ?? `stage:${item.status}`,
    type: links.itemTypeId ?? `type:${item.type}`,
    priority: item.priority, severity: item.severity ?? null, assignee: links.assigneeId, release: links.releaseId,
    sprint: links.sprintId, labels: [...(cleanLabels(item.labels) ?? [])].sort(), components: [...(links.componentIds ?? [])].sort(),
    parent: item.parentKey, points: item.points,
  };
}

const snapshotOf = (item: PlannedItem, values: FieldValues) => JSON.stringify(item.extras ? { ...values, v: SNAPSHOT_VERSION } : values);

@Injectable()
export class ImportService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
    private readonly reports: SprintReportsService,
  ) {}

  private async existing(tx: pg.PoolClient, projectId: string, source: string) {
    const { rows } = await tx.query(
      `SELECT e.external_key, e.entity_id, e.entity_type, COALESCE(w.number, t.number) AS number, e.snapshot, e.source_updated_at
       FROM external_refs e
       LEFT JOIN work_items w ON e.entity_type = 'work_item' AND w.id = e.entity_id
       LEFT JOIN test_cases t ON e.entity_type = 'test_case' AND t.id = e.entity_id
       WHERE e.project_id = $1 AND e.source = $2`,
      [projectId, source],
    );
    return new Map(rows.map((r) => [r.external_key as string, {
      id: r.entity_id as string, number: r.number as number, entityType: r.entity_type as string,
      snapshot: r.snapshot as Partial<FieldValues> | null, sourceUpdatedAt: r.source_updated_at as Date | null,
    }]));
  }

  /** Finds or creates releases or sprints by name; returns name -> id and the names created. */
  private async named(tx: pg.PoolClient, table: 'releases' | 'sprints', projectId: string, names: string[]) {
    const ids = new Map<string, string>();
    const created: string[] = [];
    for (const name of [...new Set(names)]) {
      const found = await tx.query(`SELECT id FROM ${table} WHERE project_id = $1 AND name = $2 LIMIT 1`, [projectId, name]);
      if (found.rows[0]) ids.set(name, found.rows[0].id);
      else {
        const { rows } = await tx.query(`INSERT INTO ${table} (project_id, name) VALUES ($1, $2) RETURNING id`, [projectId, name]);
        ids.set(name, rows[0].id);
        created.push(name);
      }
    }
    return { ids, created };
  }

  /** Runs `work` in a transaction that rolls back when this is a dry run. */
  private async run(dryRun: boolean, work: (tx: pg.PoolClient) => Promise<ImportReport>): Promise<ImportReport> {
    const DRY = Symbol('dry run');
    let report: ImportReport | undefined;
    try {
      await this.db.tx(async (tx) => {
        report = await work(tx);
        if (dryRun) throw DRY; // roll back, keep the report
      });
    } catch (err) {
      if (err !== DRY) throw err;
    }
    return report!;
  }

  /**
   * Brings Jira's versions in as the project's releases, with what Jira's Releases page shows:
   * released or not, archived, start and release dates, description, driver and Jira's order.
   * A version matches the release it made before, else the release with its name; versions no
   * issue uses yet are added too, as Jira lists them. Returns the names of releases it added.
   */
  async jiraVersions(ctx: RequestContext, key: string, versions: (JiraVersion & { driverWho?: string | null; driverName?: string | null })[]) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const added: string[] = [];
    await this.db.tx(async (tx) => {
      const { rows: members } = await tx.query(
        `SELECT u.id, lower(a.email) AS email, lower(u.name) AS name FROM users u JOIN accounts a ON a.id = u.account_id
         WHERE u.workspace_id = $1 AND u.deactivated_at IS NULL`,
        [ctx.workspaceId],
      );
      const memberFor = (who: string | null | undefined) =>
        who ? (members.find((m) => m.email === who.toLowerCase() || m.name === who.toLowerCase())?.id ?? null) : null;
      for (const [position, v] of versions.entries()) {
        const name = v.name?.trim().slice(0, 120);
        if (!name) continue;
        const { rows } = await tx.query(
          `SELECT id FROM releases WHERE project_id = $1 AND (external_id = $2 OR name = $3)
           ORDER BY external_id = $2 DESC NULLS LAST LIMIT 1`,
          [project.id, `jira:${v.id}`, name],
        );
        const values = [
          name, v.released ? 'released' : 'planned', !!v.archived, v.startDate || null, v.releaseDate || null,
          (v.description ?? '').slice(0, 2000), memberFor(v.driverWho), position, `jira:${v.id}`,
          v.driverName?.trim().slice(0, 200) || null,
        ];
        if (rows[0]) {
          // A name another release already holds stays as it is; the rest follows Jira.
          await tx.query(
            `UPDATE releases SET
               name = CASE WHEN EXISTS (SELECT 1 FROM releases o WHERE o.project_id = releases.project_id AND o.name = $2 AND o.id <> releases.id)
                           THEN name ELSE $2 END,
               status = $3, archived = $4, start_date = $5, target_date = $6, description = $7,
               driver_id = COALESCE($8, driver_id), driver_name = $11, position = $9, external_id = $10,
               released_at = CASE WHEN $3 = 'released' THEN COALESCE(released_at, now()) END
             WHERE id = $1`,
            [rows[0].id, ...values],
          );
        } else {
          await tx.query(
            `INSERT INTO releases (project_id, name, status, archived, start_date, target_date, description, driver_id, position, external_id, driver_name, released_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CASE WHEN $3 = 'released' THEN now() END)`,
            [project.id, ...values],
          );
          added.push(name);
        }
      }
    });
    return added;
  }

  /** Files the project's statuses as Jira does, so progress adds up the same; a status Jira doesn't have goes by its stage. */
  async jiraStatusCategories(ctx: RequestContext, key: string, categories: Map<string, 'todo' | 'in_progress' | 'done'>) {
    if (!categories.size) return;
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.query(
      `UPDATE workflow_states s SET category = c.category
       FROM (SELECT DISTINCT ON (lower(n)) n AS name, k AS category FROM unnest($2::text[], $3::text[]) AS x(n, k) ORDER BY lower(n)) c
       WHERE s.project_id = $1 AND lower(btrim(s.name)) = lower(c.name) AND s.category IS DISTINCT FROM c.category`,
      [project.id, [...categories.keys()], [...categories.values()]],
    );
  }

  async jira(ctx: RequestContext, key: string, csv: string, dryRun: boolean): Promise<ImportReport> {
    return this.jiraPlan(ctx, key, planJira(csv), dryRun, 'jira');
  }

  /** Imports planned Jira issues, from a CSV export or straight from Jira's API. */
  async jiraPlan(
    ctx: RequestContext, key: string, plan: Plan<PlannedItem>, dryRun: boolean, source: 'jira' | 'jira-api',
    opts: { audit?: boolean } = {},
  ): Promise<ImportReport> {
    if (!plan.items.length) throw new BadRequestException(plan.warnings[0] ?? 'the file has no issues');
    if (plan.items.length > MAX_ROWS) throw new BadRequestException(`import at most ${MAX_ROWS} issues at a time`);

    const report = await this.run(dryRun, async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const warnings = [...plan.warnings];
      const done = await this.existing(tx, project.id, 'jira');
      const todo = plan.items.filter((i) => !done.has(i.externalKey));
      // Issues copied before that Jira changed since (or that can't tell): checked field by field.
      const changed = plan.items.filter((i) => {
        const d = done.get(i.externalKey);
        return d && d.entityType !== 'test_case' && (
          !d.sourceUpdatedAt || !i.updated || new Date(i.updated) > d.sourceUpdatedAt
          // Copied before Trace read story points.
          || (i.points !== undefined && !!d.snapshot && !('points' in d.snapshot))
          // Copied before Trace read people who aren't members, and formatting.
          || (i.extras !== undefined && ((d.snapshot as { v?: number } | null)?.v ?? 0) < SNAPSHOT_VERSION)
        );
      });
      const touched = [...todo, ...changed];

      const releases = await this.named(tx, 'releases', project.id, touched.flatMap((i) => (i.release ? [i.release] : [])));
      const sprints = await this.named(tx, 'sprints', project.id, touched.flatMap((i) => (i.sprint ? [i.sprint] : [])));
      // Sprints open and close in Jira without their issues changing, so every issue's sprint updates them.
      const past = plan.items.flatMap((i) => (i.pastSprints ?? []).flatMap((s) => (s.info ? [[s.name, s.info] as const] : [])));
      const sprintInfo = new Map([...past, ...plan.items.flatMap((i) => (i.sprint && i.sprintInfo ? [[i.sprint, i.sprintInfo] as const] : []))]);
      const pastSprints = await this.named(tx, 'sprints', project.id, past.map(([name]) => name));
      for (const [name, info] of sprintInfo) {
        await tx.query(
          // When Trace sees a sprint start or close in Jira, it notes the time; see sprintsMoved.
          `UPDATE sprints SET state = COALESCE($3, state), starts_on = COALESCE($4::date, starts_on), ends_on = COALESCE($5::date, ends_on),
             started_at = CASE WHEN state = 'future' AND $3 = 'active' THEN COALESCE(started_at, now()) ELSE started_at END,
             completed_at = CASE WHEN state = 'active' AND $3 = 'closed' THEN COALESCE(completed_at, now()) ELSE completed_at END
           WHERE project_id = $1 AND name = $2`,
          [project.id, name, info.state, info.start, info.end],
        );
      }
      // The source's own statuses join the project's workflow, each in the stage its name suggests.
      const states = new Map<string, string>();
      const addedStates: string[] = [];
      for (const item of touched) {
        if (!item.state) continue;
        const k = `${item.state.toLowerCase()}|${item.status}`;
        if (states.has(k)) continue;
        const { rows: found } = await tx.query(
          'SELECT id, stage FROM workflow_states WHERE project_id = $1 AND lower(name) = lower($2)', [project.id, item.state],
        );
        // A status of that name in another stage (the project's own "Done" for Jira's
        // "Done" under a To Do category, say) is left alone; the item goes by its stage.
        if (found[0] && found[0].stage !== item.status) continue;
        if (!found[0]) addedStates.push(item.state);
        const { rows } = await tx.query('SELECT workflow_state_for($1, $2, $3) AS id', [project.id, item.state, item.status]);
        states.set(k, rows[0].id);
      }
      // The source's issue types join the project's types, each based on its built-in type.
      const issueTypes = new Map<string, string>();
      const addedTypes: string[] = [];
      for (const item of touched) {
        const t = item.issueType;
        if (!t || issueTypes.has(t.name.toLowerCase())) continue;
        const { rows: found } = await tx.query(
          'SELECT id FROM item_types WHERE project_id = $1 AND lower(btrim(name)) = lower($2)', [project.id, t.name],
        );
        if (!found[0]) addedTypes.push(t.subtask ? `${t.name} (subtask)` : t.name);
        const { rows } = await tx.query('SELECT item_type_for($1, $2, $3, $4) AS id', [project.id, t.name, item.type, t.subtask]);
        // Jira's Initiative sits above epics, so a new one is a type that holds epics.
        if (!found[0] && t.name.trim().toLowerCase() === 'initiative' && item.type === 'epic' && !t.subtask) {
          await tx.query('UPDATE item_types SET top = true WHERE id = $1', [rows[0].id]);
        }
        issueTypes.set(t.name.toLowerCase(), rows[0].id);
      }
      // The source's components join the project's list.
      const components = new Map<string, string>();
      const addedComponents: string[] = [];
      for (const name of touched.flatMap((i) => i.components ?? [])) {
        const k = name.toLowerCase();
        if (components.has(k)) continue;
        const { rows: found } = await tx.query(
          'SELECT id FROM components WHERE project_id = $1 AND lower(btrim(name)) = $2', [project.id, k],
        );
        let id: string | undefined = found[0]?.id;
        if (!id) {
          const { rows } = await tx.query('INSERT INTO components (project_id, name) VALUES ($1, $2) RETURNING id', [project.id, name]);
          id = rows[0].id as string;
          addedComponents.push(name);
        }
        components.set(k, id);
      }
      const people = await jiraPeople(tx, ctx.workspaceId, plan.items.flatMap((i) => (
        [i.extras?.assignee, i.extras?.reporter, ...(i.extras?.comments ?? []).map((c) => c.author)].filter((p): p is JiraPerson => !!p)
      )));
      const { rows: members } = await tx.query(
        `SELECT u.id, lower(a.email) AS email, lower(u.name) AS name FROM users u JOIN accounts a ON a.id = u.account_id
         WHERE u.workspace_id = $1`,
        [ctx.workspaceId],
      );
      const memberFor = (who: string | null, person?: JiraPerson | null) => {
        if (person) return people.idOf(person);
        if (!who) return null;
        const w = who.toLowerCase();
        return members.find((m) => m.email === w || m.name === w)?.id ?? null;
      };
      const unmatched = new Set<string>();

      const ids = new Map<string, { id: string; number: number }>(done);
      // Keep Jira's own numbers (PE-2048 stays PE-2048) when the project key matches and the
      // number is free. Those go first, so new numbers for the rest can't take one of them.
      const own = (i: PlannedItem) => jiraNumber(project.key, i.externalKey);
      todo.sort((a, b) => Number(own(b) !== null) - Number(own(a) !== null));
      let kept = 0;
      const linksFor = (item: PlannedItem): ItemLinks => ({
        releaseId: item.release ? releases.ids.get(item.release)! : null,
        sprintId: item.sprint ? sprints.ids.get(item.sprint)! : null,
        assigneeId: memberFor(item.assignee, item.extras?.assignee),
        reporterId: memberFor(item.reporter ?? null, item.extras?.reporter),
        stateId: item.state ? (states.get(`${item.state.toLowerCase()}|${item.status}`) ?? null) : null,
        componentIds: (item.components ?? []).map((c) => components.get(c.toLowerCase())!),
        itemTypeId: item.issueType ? (issueTypes.get(item.issueType.name.toLowerCase()) ?? null) : null,
      });
      for (const item of todo) {
        const created = await this.insertItem(tx, ctx, project, item, linksFor(item), own(item));
        if (created.number === own(item)) kept++;
        if (item.assignee && !memberFor(item.assignee, item.extras?.assignee)) unmatched.add(item.assignee);
        ids.set(item.externalKey, created);
      }
      // Parents last, once every item exists. A parent that isn't here yet is remembered,
      // and linked by whichever later import brings it in.
      let waiting = 0;
      for (const item of todo) {
        if (!item.parentKey) continue;
        const parent = ids.get(item.parentKey);
        if (parent) {
          await tx.query('UPDATE work_items SET parent_id = $1 WHERE id = $2', [parent.id, ids.get(item.externalKey)!.id]);
        } else {
          await tx.query(
            `UPDATE external_refs SET parent_key = $3 WHERE project_id = $1 AND source = 'jira' AND external_key = $2`,
            [project.id, item.externalKey, item.parentKey],
          );
          waiting++;
        }
      }
      // Issues copied before: take what changed in Jira, keep what people changed here.
      let updated = 0;
      const keptOn: string[] = [];
      for (const item of changed) {
        const links = linksFor(item);
        const r = await this.refreshItem(tx, ctx, project, item, done.get(item.externalKey)!, links, ids);
        if (r.applied.length) updated++;
        if (r.kept.length) keptOn.push(`${formatRef('item', project.key, r.number)} (${r.kept.join(', ')})`);
        if (item.assignee && !links.assigneeId) unmatched.add(item.assignee);
      }
      for (const i of plan.items) {
        if (i.extras?.comments) await saveJiraComments(tx, ids.get(i.externalKey)!.id, i.extras.comments, people.idOf);
      }
      await saveJiraLinks(tx, project.id, plan.items.flatMap((i) => (i.extras?.links ? [{ key: i.externalKey, links: i.extras.links }] : [])), ctx.actor);
      const restricted = plan.items.filter((i) => i.extras?.restricted).map((i) => i.externalKey);
      if (restricted.length) {
        warnings.push(`left out comments that only some people may see in Jira, on ${restricted.slice(0, 10).join(', ')}${restricted.length > 10 ? ', …' : ''}`);
      }
      if (people.added.length) {
        warnings.push(`kept the names of ${people.added.length} people who aren't members here: ${people.added.slice(0, 10).join(', ')}${people.added.length > 10 ? ', …' : ''}. They can't sign in unless you add them`);
      }
      await this.linkPastSprints(tx, project.id, plan.items, ids);
      const linkedLate = await this.linkWaitingParents(tx, project.id);
      if (linkedLate) warnings.push(`linked ${linkedLate} issue(s) imported earlier to their parent`);
      if (keptOn.length) {
        warnings.push(`kept changes made in Trace on ${keptOn.length} issue(s) where Jira has a different value: ${keptOn.slice(0, 10).join(', ')}${keptOn.length > 10 ? ', …' : ''}`);
      }
      if (waiting) {
        warnings.push(`${waiting} issue(s) have a parent that isn't imported yet; they link to it when it is`);
      }
      if (todo.length && kept < todo.length && todo.some((i) => own(i) !== null)) {
        warnings.push(`${todo.length - kept} issue(s) got new numbers because their Jira number was already used here`);
      } else if (todo.length && !kept) {
        warnings.push(`issues get new numbers here; name the project ${todo[0].externalKey.split('-')[0]} to keep the Jira keys`);
      }
      if (addedTypes.length) {
        warnings.push(`added ${addedTypes.length} issue type(s) to ${project.key}: ${addedTypes.join(', ')}`);
      }
      if (addedComponents.length) {
        warnings.push(`added ${addedComponents.length} component(s) to ${project.key}: ${addedComponents.join(', ')}`);
      }
      if (addedStates.length) {
        warnings.push(`added ${addedStates.length} status(es) to the ${project.key} workflow: ${addedStates.join(', ')}`);
      }
      if (unmatched.size) {
        warnings.push(`left unassigned because they are not members here: ${[...unmatched].slice(0, 10).join(', ')}`);
      }
      return {
        source, dryRun, created: todo.length, updated, skipped: plan.items.length - todo.length - updated,
        createdReleases: releases.created, createdSprints: [...sprints.created, ...pastSprints.created],
        mapping: Object.fromEntries(plan.items.map((i) => [i.externalKey, formatRef('item', project.key, ids.get(i.externalKey)!.number)])),
        warnings,
      };
    });
    if (!dryRun && (report.created || report.updated)) this.announce(ctx, key, report);
    if (!dryRun && opts.audit !== false) {
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: `import.${report.source === 'jira-api' ? 'jira' : report.source}`, target: key,
        details: { created: report.created, updated: report.updated, skipped: report.skipped },
      });
    }
    return report;
  }

  /**
   * Links issues whose Jira parent arrived after them, then forgets the parent key.
   * Returns how many of this import's earlier issues were linked.
   */
  private async linkWaitingParents(tx: pg.PoolClient, projectId: string): Promise<number> {
    const { rows } = await tx.query(
      `WITH linked AS (
         UPDATE work_items w SET parent_id = p.entity_id
         FROM external_refs c JOIN external_refs p
           ON p.project_id = c.project_id AND p.source = c.source AND p.external_key = c.parent_key
         WHERE c.project_id = $1 AND c.source = 'jira' AND c.parent_key IS NOT NULL
           AND w.id = c.entity_id AND p.entity_id <> w.id
         RETURNING c.external_key, c.imported_at < now() AS earlier
       ), cleared AS (
         UPDATE external_refs e SET parent_key = NULL FROM linked
         WHERE e.project_id = $1 AND e.source = 'jira' AND e.external_key = linked.external_key
       )
       SELECT count(*) FILTER (WHERE earlier)::int AS n FROM linked`,
      [projectId],
    );
    return rows[0].n as number;
  }

  /** Notes the sprints each issue was in before its latest, so reports can tell what was carried over. */
  private async linkPastSprints(tx: pg.PoolClient, projectId: string, items: PlannedItem[], ids: Map<string, { id: string }>) {
    const pairs = items.flatMap((i) => (i.pastSprints ?? []).flatMap((s) => (ids.has(i.externalKey) ? [{ item: ids.get(i.externalKey)!.id, sprint: s.name }] : [])));
    if (!pairs.length) return;
    // Jira still lists the sprint on the issue, so it stayed to the end rather than being taken out.
    await tx.query(
      `INSERT INTO sprint_items (sprint_id, work_item_id)
       SELECT DISTINCT s.id, w.id FROM unnest($2::uuid[], $3::text[]) x(item, sprint)
       JOIN work_items w ON w.id = x.item AND w.project_id = $1
       JOIN sprints s ON s.project_id = $1 AND s.name = x.sprint AND s.id IS DISTINCT FROM w.sprint_id
       ON CONFLICT (sprint_id, work_item_id) DO UPDATE SET left_at = NULL WHERE sprint_items.left_at IS NOT NULL`,
      [projectId, pairs.map((p) => p.item), pairs.map((p) => p.sprint)],
    );
  }

  /**
   * After a whole copy from Jira: a sprint seen starting keeps what it holds as its commitment, and
   * one seen closing keeps its report, as starting and completing a sprint in Trace do. This waits for
   * the last batch, because a sprint changes state in the first one, before the rest of its issues are in.
   */
  async sprintsMoved(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    // Jira moves subtasks to a new sprint with their parent without marking them as updated, so a later
    // sync never reads them. They follow the parent here, unless someone changed either sprint in Trace.
    await this.db.query(
      `WITH moved AS (
         SELECT w.id, parent.sprint_id
         FROM work_items w
         JOIN item_types t ON t.id = w.item_type_id AND t.subtask
         JOIN external_refs e ON e.project_id = $1 AND e.source = 'jira' AND e.entity_id = w.id
         JOIN work_items parent ON parent.id = w.parent_id
         JOIN external_refs pe ON pe.project_id = $1 AND pe.source = 'jira' AND pe.entity_id = parent.id
         WHERE w.project_id = $1 AND w.sprint_id IS DISTINCT FROM parent.sprint_id
           AND e.snapshot ? 'sprint' AND (e.snapshot ->> 'sprint') IS NOT DISTINCT FROM w.sprint_id::text
           AND pe.snapshot ? 'sprint' AND (pe.snapshot ->> 'sprint') IS NOT DISTINCT FROM parent.sprint_id::text
       ), items AS (
         UPDATE work_items w SET sprint_id = m.sprint_id FROM moved m WHERE w.id = m.id
       )
       UPDATE external_refs e SET snapshot = jsonb_set(e.snapshot, '{sprint}', COALESCE(to_jsonb(m.sprint_id::text), 'null'::jsonb))
       FROM moved m WHERE e.project_id = $1 AND e.source = 'jira' AND e.entity_id = m.id`,
      [project.id],
    );
    await this.db.query(
      `UPDATE sprints s SET start_scope = COALESCE((
         SELECT jsonb_agg(jsonb_build_object('ref', $2::text || '-' || w.number, 'title', w.title, 'points', w.story_points) ORDER BY w.number)
         FROM work_items w LEFT JOIN item_types t ON t.id = w.item_type_id WHERE w.sprint_id = s.id AND NOT COALESCE(t.subtask, false)), '[]')
       WHERE s.project_id = $1 AND s.state = 'active' AND s.started_at IS NOT NULL AND s.start_scope IS NULL`,
      [project.id, project.key],
    );
    const { rows } = await this.db.query(
      `SELECT id FROM sprints s WHERE project_id = $1 AND state = 'closed' AND completed_at IS NOT NULL AND report IS NULL
         AND NOT EXISTS (SELECT 1 FROM sprint_reports r WHERE r.sprint_id = s.id) ORDER BY completed_at`,
      [project.id],
    );
    if (rows.length) await this.reports.keepClosed(ctx, project.key, rows.map((r) => r.id));
  }

  /** One event per import, so live boards reload once instead of per row. */
  private announce(ctx: RequestContext, key: string, report: ImportReport) {
    this.events.publish({
      type: 'import.completed', workspaceId: ctx.workspaceId, projectKey: key.toUpperCase(), ref: key.toUpperCase(),
      entityId: ctx.workspaceId, actor: ctx.actor, data: { source: report.source, created: report.created, updated: report.updated ?? 0 },
    });
  }

  /**
   * Brings TestRail runs and their results in, keeping their dates, so pass rates, flaky
   * tests and readiness see the history from before the move. A run pulled before is updated
   * in place (results still coming in, or completed since). Results are matched to cases by
   * TestRail case id, so pull the cases first. Bugs a result names (PE-12) that were copied
   * from Jira are linked to the result they were found in.
   */
  async testrailRuns(ctx: RequestContext, key: string, runs: PlannedRun[], warnings: string[], dryRun: boolean): Promise<ImportReport & { results: number; linkedDefects: number }> {
    let results = 0;
    let linkedDefects = 0;
    const report = await this.run(dryRun, async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const notes = [...warnings];
      const known = await this.existing(tx, project.id, 'testrail');
      const releases = await this.named(tx, 'releases', project.id, runs.flatMap((r) => (r.milestone ? [r.milestone] : [])));
      const mapping: Record<string, string> = {};
      let created = 0;
      let updated = 0;
      let missing = 0;
      for (const run of runs) {
        const was = known.get(run.externalKey);
        let runId: string;
        let number: number;
        let runChanged = false;
        if (was) {
          runId = was.id;
          number = was.number;
          const { rows } = await tx.query(
            `UPDATE test_runs SET name = $2, completed_at = $3::timestamptz,
               release_id = COALESCE($4, release_id)
             WHERE id = $1 AND (name IS DISTINCT FROM $2 OR completed_at IS DISTINCT FROM $3::timestamptz
               OR ($4::uuid IS NOT NULL AND release_id IS DISTINCT FROM $4::uuid)) RETURNING id`,
            [runId, run.name, run.completedAt, run.milestone ? releases.ids.get(run.milestone)! : null],
          );
          runChanged = Boolean(rows[0]);
        } else {
          const { rows: counter } = await tx.query(
            'UPDATE projects SET next_run_number = next_run_number + 1 WHERE id = $1 RETURNING next_run_number - 1 AS n', [project.id],
          );
          number = counter[0].n;
          const { rows } = await tx.query(
            `INSERT INTO test_runs (project_id, number, name, source, release_id, created_at, completed_at)
             VALUES ($1, $2, $3, 'testrail', $4, $5, $6) RETURNING id`,
            [project.id, number, run.name, run.milestone ? releases.ids.get(run.milestone)! : null, run.createdAt, run.completedAt],
          );
          runId = rows[0].id;
          await tx.query(
            `INSERT INTO external_refs (project_id, source, external_key, entity_type, entity_id) VALUES ($1, 'testrail', $2, 'test_run', $3)`,
            [project.id, run.externalKey, runId],
          );
          await recordHistory(tx, {
            projectId: project.id, entityType: 'test_run', entityId: runId, actor: ctx.actor, action: 'imported',
            changes: { source: 'testrail', id: run.externalKey, results: run.results.length },
          });
          created++;
        }
        mapping[run.externalKey] = formatRef('run', project.key, number);
        let changedResults = 0;
        for (const r of run.results) {
          const testCase = known.get(r.caseKey);
          if (!testCase || testCase.entityType !== 'test_case') {
            missing++;
            continue;
          }
          const { rows } = await tx.query(
            `INSERT INTO test_results (run_id, test_case_id, status, message, duration_ms, recorded_by, recorded_at, attempts)
             VALUES ($1, $2, $3, $4, $5, 'testrail', COALESCE($6::timestamptz, $7::timestamptz), $8)
             ON CONFLICT (run_id, test_case_id) DO UPDATE
               SET status = EXCLUDED.status, message = EXCLUDED.message, duration_ms = EXCLUDED.duration_ms,
                   recorded_at = EXCLUDED.recorded_at, attempts = EXCLUDED.attempts
               WHERE (test_results.status, test_results.message, test_results.attempts)
                 IS DISTINCT FROM (EXCLUDED.status, EXCLUDED.message, EXCLUDED.attempts)
             RETURNING id`,
            [runId, testCase.id, r.status, r.message, r.durationMs, r.recordedAt, run.createdAt, r.attempts],
          );
          if (!rows[0]) continue;
          changedResults++;
          results++;
          if (r.defects.length && r.status === 'failed') {
            // A bug copied from Jira that this result names was found in it, unless it says otherwise.
            const { rowCount } = await tx.query(
              `UPDATE work_items w SET found_in_result_id = $3
               FROM external_refs e
               WHERE e.project_id = $1 AND e.source = 'jira' AND e.external_key = ANY($2::text[])
                 AND w.id = e.entity_id AND w.found_in_result_id IS NULL`,
              [project.id, r.defects, rows[0].id],
            );
            linkedDefects += rowCount ?? 0;
          }
        }
        if (was && (runChanged || changedResults)) updated++;
      }
      if (missing) {
        notes.push(`${missing} result(s) are for TestRail cases that aren't in ${project.key} yet; pull the cases first, then pull the runs again`);
      }
      if (linkedDefects) notes.push(`linked ${linkedDefects} bug(s) copied from Jira to the failed result that found them`);
      return {
        source: 'testrail-runs', dryRun, created, updated, skipped: runs.length - created - updated,
        createdReleases: releases.created, createdSprints: [], mapping, warnings: notes,
      };
    });
    if (!dryRun && (report.created || report.updated)) this.announce(ctx, key, report);
    if (!dryRun) {
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'import.testrail', target: key,
        details: { runs: report.created, updatedRuns: report.updated, results, linkedDefects },
      });
    }
    return { ...report, results, linkedDefects };
  }

  /** An item as Trace has it now, in the shape `jiraValues` gives Jira's, with names for history. */
  private async traceValues(tx: pg.PoolClient, itemId: string, jira: FieldValues) {
    const { rows } = await tx.query(
      `SELECT w.number, w.title, w.description, w.state_id, w.status, w.item_type_id, w.type, w.priority, w.severity,
         w.assignee_id, w.release_id, w.sprint_id, w.labels, w.parent_id, w.story_points::float AS points,
         (SELECT name FROM workflow_states WHERE id = w.state_id) AS state_name,
         (SELECT name FROM item_types WHERE id = w.item_type_id) AS type_name,
         (SELECT name FROM users WHERE id = w.assignee_id) AS assignee_name,
         (SELECT name FROM releases WHERE id = w.release_id) AS release_name,
         (SELECT name FROM sprints WHERE id = w.sprint_id) AS sprint_name,
         (SELECT e.external_key FROM external_refs e WHERE e.entity_id = w.parent_id AND e.source = 'jira' LIMIT 1) AS parent_key,
         (SELECT p.key || '-' || pw.number FROM work_items pw JOIN projects p ON p.id = pw.project_id WHERE pw.id = w.parent_id) AS parent_ref,
         ARRAY(SELECT wc.component_id::text FROM work_item_components wc WHERE wc.work_item_id = w.id ORDER BY 1) AS component_ids,
         ARRAY(SELECT c.name FROM work_item_components wc JOIN components c ON c.id = wc.component_id
               WHERE wc.work_item_id = w.id ORDER BY lower(c.name)) AS component_names
       FROM work_items w WHERE w.id = $1`,
      [itemId],
    );
    const r = rows[0];
    const values: FieldValues = {
      title: r.title, description: r.description,
      // Compared as Jira gives them: by status (or by stage when Jira's status has no match here).
      status: typeof jira.status === 'string' && jira.status.startsWith('stage:') ? `stage:${r.status}` : r.state_id,
      type: typeof jira.type === 'string' && jira.type.startsWith('type:') ? `type:${r.type}` : r.item_type_id,
      priority: r.priority, severity: r.severity ?? null, assignee: r.assignee_id, release: r.release_id, sprint: r.sprint_id,
      labels: [...(r.labels ?? [])].sort(), components: r.component_ids,
      parent: r.parent_key ?? (r.parent_id ? `trace:${r.parent_id}` : null), points: r.points,
    };
    const names: Record<SyncedField, unknown> = {
      ...values, status: r.state_name ?? r.status, type: r.type_name ?? r.type, assignee: r.assignee_name,
      release: r.release_name, sprint: r.sprint_name, components: r.component_names, parent: r.parent_ref,
    };
    return { number: r.number as number, values, names };
  }

  /**
   * Brings an item copied from Jira up to date: fields Jira changed take Jira's value,
   * unless someone changed that field in Trace since the copy, which stays (`kept`).
   */
  private async refreshItem(
    tx: pg.PoolClient, ctx: RequestContext, project: ProjectRow, item: PlannedItem,
    ref: { id: string; snapshot: Partial<FieldValues> | null; sourceUpdatedAt: Date | null }, links: ItemLinks,
    ids: Map<string, { id: string; number: number }>,
  ): Promise<{ number: number; applied: SyncedField[]; kept: SyncedField[] }> {
    const jira = jiraValues(item, links);
    const now = await this.traceValues(tx, ref.id, jira);
    let edited = new Set<SyncedField>();
    if (!ref.snapshot) {
      // Copied before snapshots: what people changed here is in the item's history.
      const { rows } = await tx.query(
        `SELECT DISTINCT jsonb_object_keys(changes) AS k FROM history
         WHERE entity_type = 'work_item' AND entity_id = $1 AND action = 'updated' AND jsonb_typeof(changes) = 'object'`,
        [ref.id],
      );
      edited = editedFields(rows.map((r) => r.k));
    }
    const { apply, kept } = decide(jira, now.values, ref.snapshot, edited);

    if (apply.includes('type')) {
      // The issue type trigger sets the base type, and the severity when the base changes.
      if (links.itemTypeId) await tx.query('UPDATE work_items SET item_type_id = $2 WHERE id = $1', [ref.id, links.itemTypeId]);
      else await tx.query('UPDATE work_items SET type = $2 WHERE id = $1', [ref.id, item.type]);
    }
    const cols: Record<string, unknown> = {};
    if (apply.includes('title')) cols.title = item.title;
    if (apply.includes('description')) cols.description = item.description;
    if (apply.includes('priority')) cols.priority = item.priority;
    if (apply.includes('severity')) cols.severity = item.severity ?? null;
    if (apply.includes('assignee')) cols.assignee_id = links.assigneeId;
    if (apply.includes('release')) cols.release_id = links.releaseId;
    if (apply.includes('sprint')) cols.sprint_id = links.sprintId;
    if (apply.includes('points')) cols.story_points = item.points ?? null;
    if (apply.includes('labels')) cols.labels = cleanLabels(item.labels) ?? [];
    if (apply.includes('status')) {
      cols.status = item.status;
      cols.state_id = links.stateId ?? (await tx.query(
        'SELECT id FROM workflow_states WHERE project_id = $1 AND stage = $2 ORDER BY position LIMIT 1', [project.id, item.status],
      )).rows[0]?.id ?? null;
    }
    if (apply.includes('parent')) {
      const parent = item.parentKey ? ids.get(item.parentKey) : null;
      cols.parent_id = parent?.id ?? null;
      // A parent not copied yet links when it arrives.
      await tx.query(
        `UPDATE external_refs SET parent_key = $3 WHERE project_id = $1 AND source = 'jira' AND external_key = $2`,
        [project.id, item.externalKey, item.parentKey && !parent ? item.parentKey : null],
      );
    }
    // Only filled in when it was empty: copied before Trace kept people who aren't members.
    if (links.reporterId) await tx.query('UPDATE work_items SET reporter_id = $2 WHERE id = $1 AND reporter_id IS NULL', [ref.id, links.reporterId]);
    if (apply.includes('components')) await setItemComponents(tx, ref.id, links.componentIds ?? []);
    if (apply.length) {
      const keys = Object.keys(cols);
      await tx.query(
        `UPDATE work_items SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}${keys.length ? ', ' : ''}
           updated_at = GREATEST(updated_at, COALESCE($2::timestamptz, now())) WHERE id = $1`,
        [ref.id, item.updated ?? null, ...keys.map((k) => cols[k])],
      );
      const to: Record<SyncedField, unknown> = {
        title: item.title, description: item.description, status: item.state ?? item.status, type: item.issueType?.name ?? item.type,
        priority: item.priority, severity: item.severity ?? null, assignee: item.assignee, release: item.release, sprint: item.sprint,
        labels: jira.labels, components: item.components ?? [], parent: item.parentKey, points: item.points ?? null,
      };
      // Read again only because Trace reads more now: nothing happened in Jira, so nobody is told.
      if (!item.updated || !ref.sourceUpdatedAt || new Date(item.updated) > ref.sourceUpdatedAt) await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: ref.id, actor: ctx.actor, action: 'synced',
        changes: {
          source: 'jira', key: item.externalKey,
          ...Object.fromEntries(apply.map((f) => [f, f === 'description' ? { changed: true } : { from: now.names[f], to: to[f] }])),
          ...(kept.length ? { kept } : {}),
        },
      });
    }
    await tx.query(
      `UPDATE external_refs SET snapshot = $3, source_updated_at = COALESCE($4::timestamptz, source_updated_at)
       WHERE project_id = $1 AND source = 'jira' AND external_key = $2`,
      [project.id, item.externalKey, snapshotOf(item, jira), item.updated ?? null],
    );
    return { number: now.number, applied: apply, kept };
  }

  private async insertItem(
    tx: pg.PoolClient,
    ctx: RequestContext,
    project: ProjectRow,
    item: PlannedItem,
    links: ItemLinks,
    wanted: number | null = null,
  ) {
    let number: number | null = null;
    if (wanted !== null) {
      const { rowCount } = await tx.query('SELECT 1 FROM work_items WHERE project_id = $1 AND number = $2', [project.id, wanted]);
      if (!rowCount) {
        number = wanted;
        await tx.query('UPDATE projects SET next_item_number = GREATEST(next_item_number, $2 + 1) WHERE id = $1', [project.id, wanted]);
      }
    }
    if (number === null) {
      const { rows: counter } = await tx.query(
        'UPDATE projects SET next_item_number = next_item_number + 1 WHERE id = $1 RETURNING next_item_number - 1 AS n',
        [project.id],
      );
      number = counter[0].n as number;
    }
    const { rows } = await tx.query(
      `INSERT INTO work_items (project_id, number, type, title, description, status, priority, severity,
         release_id, sprint_id, assignee_id, labels, created_at, updated_at, state_id, item_type_id, due_date, reporter_id, story_points)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
         COALESCE($13::timestamptz, now()), COALESCE($14::timestamptz, $13::timestamptz, now()), $15, $16, $17, $18, $19) RETURNING id`,
      [
        project.id, number, item.type, item.title, item.description, item.status, item.priority, item.severity,
        links.releaseId, links.sprintId, links.assigneeId, cleanLabels(item.labels) ?? [],
        item.created ?? null, item.updated ?? null, links.stateId ?? null, links.itemTypeId ?? null, item.due ?? null,
        links.reporterId ?? null, item.points ?? null,
      ],
    );
    const id = rows[0].id as string;
    if (links.componentIds?.length) await setItemComponents(tx, id, links.componentIds);
    for (const [position, text] of item.criteria.entries()) {
      await tx.query('INSERT INTO acceptance_criteria (work_item_id, text, position) VALUES ($1, $2, $3)', [id, text, position]);
    }
    await tx.query(
      `INSERT INTO external_refs (project_id, source, external_key, entity_type, entity_id, snapshot, source_updated_at)
       VALUES ($1, 'jira', $2, 'work_item', $3, $4, $5)`,
      [project.id, item.externalKey, id, snapshotOf(item, jiraValues(item, links)), item.updated ?? null],
    );
    await recordHistory(tx, {
      projectId: project.id, entityType: 'work_item', entityId: id, actor: ctx.actor, action: 'imported',
      changes: {
        source: 'jira', key: item.externalKey,
        ...(item.issueType ? { issue_type: item.issueType.name } : {}),
        ...(item.labels.length ? { labels: item.labels } : {}),
        ...(item.components?.length ? { components: item.components } : {}),
      },
    });
    return { id, number };
  }

  async testrail(ctx: RequestContext, key: string, csv: string, dryRun: boolean): Promise<ImportReport> {
    return this.testrailPlan(ctx, key, planTestRail(csv), dryRun, 'testrail');
  }

  /** Imports planned TestRail cases, from a CSV export or straight from TestRail's API. */
  async testrailPlan(
    ctx: RequestContext, key: string, plan: Plan<PlannedCase>, dryRun: boolean, source: 'testrail' | 'testrail-api',
    max = MAX_ROWS,
  ): Promise<ImportReport> {
    if (!plan.items.length) throw new BadRequestException(plan.warnings[0] ?? 'the file has no test cases');
    if (plan.items.length > max) throw new BadRequestException(`import at most ${max} cases at a time`);

    const report = await this.run(dryRun, async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const warnings = [...plan.warnings];
      const done = await this.existing(tx, project.id, 'testrail');
      const todo = plan.items.filter((c) => !done.has(c.externalKey));
      const numbers = new Map<string, number>([...done].map(([k, v]) => [k, v.number]));
      let linked = 0;
      const needsLinking: string[] = [];

      for (const c of todo) {
        const { id, number } = await this.insertCase(tx, ctx, project, c);
        numbers.set(c.externalKey, number);
        for (const ref of c.references) {
          // The case is mapped to the story or epic it names, as in TestRail's References.
          const item = await this.itemFor(tx, project, ref);
          if (item) {
            await tx.query(
              'INSERT INTO case_items (test_case_id, work_item_id, mapped_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
              [id, item, ctx.actor],
            );
          }
          const criteria = await this.criteriaFor(tx, project, ref);
          if (criteria?.length === 1) {
            await tx.query(
              'INSERT INTO criterion_coverage (criterion_id, test_case_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
              [criteria[0], id],
            );
            linked++;
          } else if (criteria) needsLinking.push(`${formatRef('case', project.key, number)} -> ${ref}`);
        }
      }
      if (linked) warnings.push(`linked ${linked} case(s) to the one acceptance criterion of the story they reference`);
      if (needsLinking.length) {
        warnings.push(
          `these reference a story with several criteria, so open the story and use "Link a test" on the criterion each covers: ${needsLinking.slice(0, 10).join(', ')}`,
        );
      }
      return {
        source, dryRun, created: todo.length, skipped: plan.items.length - todo.length,
        createdReleases: [], createdSprints: [],
        mapping: Object.fromEntries(plan.items.map((c) => [c.externalKey, formatRef('case', project.key, numbers.get(c.externalKey)!)])),
        warnings,
      };
    });
    if (!dryRun && report.created) this.announce(ctx, key, report);
    if (!dryRun) {
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'import.testrail', target: key,
        details: { created: report.created, skipped: report.skipped },
      });
    }
    return report;
  }

  /** The work item a reference names: a Trace ref (WEB-12) or an imported Jira key. */
  private async itemFor(tx: pg.PoolClient, project: ProjectRow, ref: string): Promise<string | null> {
    const own = new RegExp(`^${project.key}-(\\d+)$`).exec(ref);
    const { rows } = own
      ? await tx.query('SELECT id FROM work_items WHERE project_id = $1 AND number = $2', [project.id, Number(own[1])])
      : await tx.query(
          `SELECT entity_id AS id FROM external_refs WHERE project_id = $1 AND source = 'jira' AND external_key = $2`,
          [project.id, ref],
        );
    return rows[0]?.id ?? null;
  }

  /** Criterion ids of the story a reference names: a Trace ref (WEB-12) or an imported Jira key. */
  private async criteriaFor(tx: pg.PoolClient, project: ProjectRow, ref: string): Promise<string[] | null> {
    const own = new RegExp(`^${project.key}-(\\d+)$`).exec(ref);
    const { rows } = own
      ? await tx.query('SELECT id FROM work_items WHERE project_id = $1 AND number = $2', [project.id, Number(own[1])])
      : await tx.query(
          `SELECT entity_id AS id FROM external_refs WHERE project_id = $1 AND source = 'jira' AND external_key = $2`,
          [project.id, ref],
        );
    if (!rows[0]) return null;
    const { rows: criteria } = await tx.query('SELECT id FROM acceptance_criteria WHERE work_item_id = $1', [rows[0].id]);
    return criteria.map((c) => c.id);
  }

  private async insertCase(tx: pg.PoolClient, ctx: RequestContext, project: ProjectRow, c: PlannedCase) {
    const { rows: counter } = await tx.query(
      'UPDATE projects SET next_case_number = next_case_number + 1 WHERE id = $1 RETURNING next_case_number - 1 AS n',
      [project.id],
    );
    const number = counter[0].n as number;
    const { rows } = await tx.query(
      // Cases brought from another tool are already in use there, so they arrive approved.
      `INSERT INTO test_cases (project_id, number, title, preconditions, steps, tags, feature, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'approved', 'import') RETURNING id`,
      [project.id, number, c.title, c.preconditions, JSON.stringify(c.steps), c.tags, c.feature ?? ''],
    );
    const id = rows[0].id as string;
    await tx.query(
      `INSERT INTO external_refs (project_id, source, external_key, entity_type, entity_id) VALUES ($1, 'testrail', $2, 'test_case', $3)`,
      [project.id, c.externalKey, id],
    );
    await recordHistory(tx, {
      projectId: project.id, entityType: 'test_case', entityId: id, actor: ctx.actor, action: 'imported',
      changes: { source: 'testrail', id: c.externalKey },
    });
    return { id, number };
  }
}
