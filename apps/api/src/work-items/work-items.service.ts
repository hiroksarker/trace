import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService, type Queryable } from '../db/db.service.js';
import { requestInfo } from '../audit/audit.service.js';
import { EventsService } from '../events/events.service.js';
import type { RequestContext } from '../common/context.js';
import { diff, recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { hierarchyProblem, LINK_LABELS, linksOf, linkTarget, parseLinkLabel } from './links.js';
import type {
  BacklogQuery,
  PickQuery,
  CreateWorkItemDto,
  ListWorkItemsQuery,
  UpdateWorkItemDto,
} from './work-items.dto.js';
import { cleanLabels } from './work-items.dto.js';
import { STAGE_NAMES, stateFor } from '../workflow/workflow.service.js';
import { moveAsks, transitionProblem, type Pending } from '../workflow/transitions.js';
import { checklistsFor, cleanFieldValues } from '../work-rules/work-rules.service.js';
import { componentsFor, itemComponents, setItemComponents } from '../components/components.service.js';
import { issueTypeFor, issueTypeOf } from '../issue-types/issue-types.service.js';
import { excerpt, mentionsIn, parseDuration } from '../activity/activity.js';
import { ymd } from '../roadmap/roadmap.js';
import { PLACE } from '../projects/sprints.js';
import { BUG_OF } from '../query/tql.js';
import { NEEDS_REFINEMENT, refinementGaps } from '../projects/scrum.js';

const ITEM_COLUMNS = `w.id, w.number, w.type, w.title, w.description, w.status, w.priority,
  w.severity, w.sprint_id, w.release_id, w.assignee_id, w.reporter_id, w.qa_assignee_id, w.parent_id, w.found_in_result_id,
  w.claimed_by, w.claimed_at, w.labels, w.state_id, w.story_points::float AS story_points,
  w.resolution, w.fields, w.prev_state_id, w.estimate_minutes,
  (w.status = 'done' OR w.state_id = ANY(p.sprint_done_states)) AS sprint_done,
  ${PLACE} AS rank,
  to_char(w.start_date, 'YYYY-MM-DD') AS start_date, to_char(w.due_date, 'YYYY-MM-DD') AS due_date,
  (SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id) AS state,
  -- By name too: someone who isn't a member any more, or never was one, is not in the list of members.
  (SELECT COALESCE(NULLIF(u.name, ''), u.email) FROM users u WHERE u.id = w.assignee_id) AS assignee,
  (SELECT COALESCE(NULLIF(u.name, ''), u.email) FROM users u WHERE u.id = w.reporter_id) AS reporter,
  (SELECT COALESCE(NULLIF(u.name, ''), u.email) FROM users u WHERE u.id = w.qa_assignee_id) AS qa_assignee,
  w.item_type_id, it.name AS issue_type, COALESCE(it.subtask, false) AS subtask,
  (SELECT count(*)::int FROM work_items c JOIN item_types ct ON ct.id = c.item_type_id
     WHERE c.parent_id = w.id AND ct.subtask) AS subtasks_total,
  (SELECT count(*)::int FROM work_items c JOIN item_types ct ON ct.id = c.item_type_id
     WHERE c.parent_id = w.id AND ct.subtask AND c.status = 'done') AS subtasks_done,
  ARRAY(SELECT c.name FROM work_item_components wc JOIN components c ON c.id = wc.component_id
        WHERE wc.work_item_id = w.id ORDER BY lower(c.name)) AS components,
  w.created_at, w.updated_at, p.key AS project_key, parent.number AS parent_number`;

/** The epic above an item (its parent, or its parent's parent), for the backlog's epic chips and the board's epic rows. */
const EPIC_OF_ITEM = `(SELECT json_build_object('ref', p.key || '-' || e.number, 'title', e.title) FROM work_items e
  WHERE e.type = 'epic' AND (e.id = w.parent_id OR e.id = parent.parent_id) LIMIT 1) AS epic`;

/** An item's custom field values with `values` applied; null removes a value. */
function mergeFields(current: Record<string, unknown>, values: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(values)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** An estimate such as "2h 30m" in minutes, or a 400 that says how to write one. */
function minutesOf(text: string): number {
  const minutes = parseDuration(text);
  if (!minutes || minutes > 1_000_000) throw new BadRequestException('give the estimate as 2h 30m, 1d or 1w (a day is 8 hours, a week 5 days)');
  return minutes;
}

/** Escapes LIKE's wildcards so a search for "50%" finds that text. */
const likeEscape = (text: string) => text.replace(/[%_]/g, (c) => '\\' + c);

function present(row: any) {
  const { project_key, number, parent_number, ...rest } = row;
  return {
    ref: formatRef('item', project_key, number),
    ...rest,
    parent_ref: parent_number ? formatRef('item', project_key, parent_number) : null,
  };
}

/** Throws 400 unless each linked sprint, release and person belongs to this project or workspace. */
async function assertLinks(
  db: Queryable,
  project: ProjectRow,
  links: {
    sprintId?: string | null; releaseId?: string | null; assigneeId?: string | null;
    reporterId?: string | null; qaAssigneeId?: string | null;
  },
) {
  const member = 'SELECT 1 FROM users WHERE id = $1 AND workspace_id = $2';
  const checks: [string | null | undefined, string, string][] = [
    [links.sprintId, 'SELECT 1 FROM sprints WHERE id = $1 AND project_id = $2', project.id],
    [links.releaseId, 'SELECT 1 FROM releases WHERE id = $1 AND project_id = $2', project.id],
    [links.assigneeId, member, project.workspace_id],
    [links.reporterId, member, project.workspace_id],
    [links.qaAssigneeId, member, project.workspace_id],
  ];
  for (const [id, sql, scope] of checks) {
    if (!id) continue;
    const { rowCount } = await db.query(sql, [id, scope]);
    if (!rowCount) throw new BadRequestException(`${id} is not in project ${project.key}`);
  }
}

/** Which items a picker offers, by what they are for; parents follow `hierarchyProblem`. */
const PICK_FOR: Record<NonNullable<PickQuery['use']>, string> = {
  link: 'true',
  subtask: `w.type <> 'epic' AND NOT COALESCE(it.subtask, false)`,
  epic: 'COALESCE(it.top, false)',
  story: `w.type = 'epic' AND NOT COALESCE(it.top, false)`,
  task: `w.type = 'epic' AND NOT COALESCE(it.top, false)`,
  bug: 'NOT COALESCE(it.subtask, false) AND NOT COALESCE(it.top, false)',
};

@Injectable()
export class WorkItemsService {
  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
  ) {}

  async create(ctx: RequestContext, key: string, dto: CreateWorkItemDto) {
    const result = await this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      await assertLinks(tx, project, dto);
      const state = dto.state ? await stateFor(tx, project.id, dto.state) : null;
      if (state && dto.status && dto.status !== state.stage) {
        throw new BadRequestException(`"${state.name}" is in the ${STAGE_NAMES[state.stage]} stage, not ${STAGE_NAMES[dto.status]}`);
      }
      const issueType = dto.issueType ? await issueTypeFor(tx, project.id, dto.issueType) : null;
      if (issueType && dto.type && dto.type !== issueType.base) {
        throw new BadRequestException(`"${issueType.name}" is a ${issueType.base} type, not a ${dto.type}`);
      }
      const type = issueType?.base ?? dto.type;
      if (!type) throw new BadRequestException('give a type or an issueType');
      if (state) {
        const typeId = issueType?.id ?? (await issueTypeFor(tx, project.id, type).catch(() => null))?.id ?? null;
        const { rows: st } = await tx.query('SELECT item_types FROM workflow_states WHERE id = $1', [state.id]);
        if (st[0].item_types.length && !(typeId && st[0].item_types.includes(typeId))) {
          throw new BadRequestException(`"${state.name}" is not a status for ${issueType?.name ?? type} items`);
        }
      }
      const fieldValues = dto.fields ? (await cleanFieldValues(tx, project.id, dto.fields)).values : {};
      // With no status given, a new item lands in the first status its type uses (a subtask may skip Backlog).
      let landing: { id: string; stage: string } | null = null;
      if (!state && !dto.status) {
        const typeId = issueType?.id ?? (await issueTypeFor(tx, project.id, type).catch(() => null))?.id ?? null;
        const { rows: first } = await tx.query(
          `SELECT id, stage FROM workflow_states WHERE project_id = $1 AND NOT side
             AND (cardinality(item_types) = 0 OR $2::uuid = ANY(item_types)) ORDER BY position LIMIT 1`,
          [project.id, typeId],
        );
        landing = first[0] ?? null;
      }
      if (issueType?.subtask && !dto.parentRef) {
        throw new BadRequestException(`a ${issueType.name} needs a parent: give parentRef, such as ${project.key}-12`);
      }
      const components = await componentsFor(tx, project.id, dto.components ?? []);
      // Like Jira, an item nobody was assigned goes to the lead of its first component that has one.
      const assigneeId = dto.assigneeId ?? components.find((c) => c.lead_id)?.lead_id ?? null;

      let parent: { id: string; assignee_id: string | null } | null = null;
      if (dto.parentRef) {
        const ref = parseRef('item', dto.parentRef);
        if (ref.key !== project.key) throw new BadRequestException('parent must be in the same project');
        const { rows } = await tx.query(
          `SELECT w.id, w.assignee_id, w.type, COALESCE(t.subtask, false) AS subtask, COALESCE(t.top, false) AS top FROM work_items w
           LEFT JOIN item_types t ON t.id = w.item_type_id WHERE w.project_id = $1 AND w.number = $2`,
          [project.id, ref.number],
        );
        if (!rows[0]) throw new NotFoundException(`${dto.parentRef} not found`);
        const childType = issueType ?? (await issueTypeFor(tx, project.id, type).catch(() => null));
        const problem = hierarchyProblem(
          { type, subtask: !!issueType?.subtask, typeName: (childType?.name ?? type).toLowerCase(), top: !!(childType as { top?: boolean } | null)?.top },
          { ref: dto.parentRef.toUpperCase(), type: rows[0].type, subtask: rows[0].subtask, top: rows[0].top },
        );
        if (problem) throw new BadRequestException(problem);
        parent = rows[0];
      }

      const { rows: counter } = await tx.query(
        'UPDATE projects SET next_item_number = next_item_number + 1 WHERE id = $1 RETURNING next_item_number - 1 AS n',
        [project.id],
      );
      if (dto.startDate && dto.dueDate && dto.startDate > dto.dueDate) {
        throw new BadRequestException(`The start date ${dto.startDate} is after the due date ${dto.dueDate}`);
      }
      const estimate = dto.estimate ? minutesOf(dto.estimate) : null;
      // The reporter is whoever raised it, unless another member is named; agents have no member row.
      const reporterId = dto.reporterId
        ?? (await tx.query('SELECT id FROM users WHERE workspace_id = $1 AND email = $2', [project.workspace_id, ctx.actor])).rows[0]?.id
        ?? null;
      const { rows } = await tx.query(
        `INSERT INTO work_items (project_id, number, type, title, description, status, priority,
           severity, parent_id, sprint_id, release_id, assignee_id, labels, state_id, item_type_id, start_date, due_date, story_points,
           reporter_id, qa_assignee_id, fields, estimate_minutes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) RETURNING id`,
        [
          project.id, counter[0].n, type, dto.title, dto.description ?? '',
          state?.stage ?? dto.status ?? landing?.stage ?? 'backlog', dto.priority ?? 'none',
          type === 'bug' ? (dto.severity ?? 'major') : null,
          parent?.id ?? null, dto.sprintId ?? null, dto.releaseId ?? null, assigneeId,
          cleanLabels(dto.labels) ?? [], state?.id ?? landing?.id ?? null, issueType?.id ?? null, dto.startDate ?? null, dto.dueDate ?? null,
          dto.storyPoints ?? null, reporterId, dto.qaAssigneeId ?? null,
          JSON.stringify(Object.fromEntries(Object.entries(fieldValues).filter(([, v]) => v !== null))), estimate,
        ],
      );
      const id: string = rows[0].id;
      await setItemComponents(tx, id, components.map((c) => c.id));
      for (const [position, text] of (dto.criteria ?? []).entries()) {
        await tx.query(
          'INSERT INTO acceptance_criteria (work_item_id, text, position) VALUES ($1, $2, $3)',
          [id, text, position],
        );
      }
      await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: id, actor: ctx.actor,
        action: 'created',
        changes: { type, ...(issueType ? { issue_type: issueType.name } : {}), title: dto.title, ...(components.length ? { components: components.map((c) => c.name) } : {}) },
      });
      return { project, id, parent };
    });

    const item = await this.getById(result.id);
    this.events.publish({
      type: item.type === 'bug' ? 'defect.created' : 'work_item.created',
      workspaceId: ctx.workspaceId, projectKey: result.project.key, ref: item.ref,
      entityId: item.id, actor: ctx.actor,
      data: {
        title: item.title, assigneeId: item.assignee_id, severity: item.severity,
        parentRef: item.parent_ref, parentAssigneeId: result.parent?.assignee_id ?? null,
      },
    });
    return item;
  }

  async list(ctx: RequestContext, key: string, q: ListWorkItemsQuery) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const where = ['w.project_id = $1'];
    const params: unknown[] = [project.id];
    for (const [column, value] of [
      ['w.status', q.status], ['w.type', q.type], ['w.sprint_id', q.sprintId], ['w.release_id', q.releaseId],
    ] as const) {
      if (value) {
        params.push(value);
        where.push(`${column} = $${params.length}`);
      }
    }
    if (q.state) {
      params.push(q.state);
      where.push(`w.state_id IN (SELECT id FROM workflow_states WHERE project_id = $1 AND lower(name) = lower(btrim($${params.length})))`);
    }
    if (q.component) {
      params.push(q.component);
      where.push(`w.id IN (SELECT wc.work_item_id FROM work_item_components wc JOIN components c ON c.id = wc.component_id
        WHERE c.project_id = $1 AND lower(c.name) = lower(btrim($${params.length})))`);
    }
    if (q.issueType) {
      params.push(q.issueType);
      where.push(`lower(it.name) = lower(btrim($${params.length}))`);
    }
    if (q.board === 'true' && q.kanban === 'true') {
      // A kanban board: open work, and work done in the last two weeks, whatever the sprint.
      where.push(`(w.status <> 'done' OR w.updated_at > now() - interval '14 days')`);
    } else if (q.board === 'true') {
      // The board shows the running sprint. A project with no sprints at all works like a kanban
      // board: open work, and work done in the last two weeks.
      const { rows: sprints } = await this.db.query(
        `SELECT id, COALESCE(state = 'active', state IS NULL AND current_date BETWEEN starts_on AND ends_on, false) AS active
         FROM sprints WHERE project_id = $1`,
        [project.id],
      );
      const running = sprints.filter((s) => s.active).map((s) => s.id);
      if (running.length) {
        params.push(running);
        where.push(`w.sprint_id = ANY($${params.length}::uuid[])`);
      } else if (sprints.length) {
        where.push('FALSE');
      } else {
        where.push(`(w.status <> 'done' OR w.updated_at > now() - interval '14 days')`);
      }
    }
    if (q.subtasks === 'false') where.push('NOT COALESCE(it.subtask, false)');
    if (q.claimed === 'true') where.push('w.claimed_by IS NOT NULL');
    if (q.claimed === 'false') where.push('w.claimed_by IS NULL');
    const page = `${q.limit ? ` LIMIT ${Number(q.limit)}` : ''}${q.offset ? ` OFFSET ${Number(q.offset)}` : ''}`;
    const { rows } = await this.db.query(
      `SELECT ${ITEM_COLUMNS}${q.board === 'true' ? `, ${EPIC_OF_ITEM}` : ''} FROM work_items w JOIN projects p ON p.id = w.project_id
       LEFT JOIN work_items parent ON parent.id = w.parent_id
       LEFT JOIN item_types it ON it.id = w.item_type_id
       WHERE ${where.join(' AND ')} ORDER BY ${PLACE}, w.number DESC${page}`,
      params,
    );
    // The board's cards don't show descriptions, which are most of the bytes; opening an item reads its own.
    if (q.board === 'true') for (const r of rows) delete r.description;
    return rows.map(present);
  }

  private async getById(id: string) {
    const { rows } = await this.db.query(
      `SELECT ${ITEM_COLUMNS} FROM work_items w JOIN projects p ON p.id = w.project_id
       LEFT JOIN work_items parent ON parent.id = w.parent_id LEFT JOIN item_types it ON it.id = w.item_type_id WHERE w.id = $1`,
      [id],
    );
    return present(rows[0]);
  }

  /**
   * The backlog page in one call: the items of every sprint not yet complete, and one page of the
   * backlog (open work in no sprint, or left in a completed one), newest first unless ranked.
   * Epics and subtasks stay off it, as in Jira. A big project loads a page at a time.
   */
  async backlog(ctx: RequestContext, key: string, q: BacklogQuery) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const limit = Math.min(Number(q.limit ?? 100) || 100, 500);
    const offset = Number(q.offset ?? 0) || 0;
    const params: unknown[] = [project.id];
    let match = '';
    const text = q.text?.trim();
    if (text) {
      params.push(`%${likeEscape(text)}%`);
      match = ` AND (w.title ILIKE $2 OR (p.key || '-' || w.number) ILIKE $2)`;
    }
    // Quick filters, as in Jira: any value of a list, every list given.
    const list = (v?: string) => (v ? [...new Set(v.split(',').map((x) => x.trim()).filter(Boolean))] : []);
    const anyOf = (values: string[], some: (p: string) => string, none: string) => {
      const named = values.filter((v) => v !== 'none');
      const parts: string[] = [];
      if (named.length) {
        params.push(named);
        parts.push(some(`$${params.length}`));
      }
      if (values.includes('none')) parts.push(none);
      if (parts.length) match += ` AND (${parts.join(' OR ')})`;
    };
    anyOf(list(q.assignee), (p) => `w.assignee_id = ANY(${p}::uuid[])`, 'w.assignee_id IS NULL');
    anyOf(list(q.release), (p) => `w.release_id = ANY(${p}::uuid[])`, 'w.release_id IS NULL');
    anyOf(list(q.type), (p) => `COALESCE(it.name, initcap(w.type)) = ANY(${p}::text[])`, 'false');
    anyOf(list(q.label), (p) => `w.labels && ${p}::text[]`, 'cardinality(w.labels) = 0');
    // Backlog refinement: items ready to plan, or those that still need a size, a description or criteria.
    if (q.ready === 'no') match += ` AND ${NEEDS_REFINEMENT('w')}`;
    if (q.ready === 'yes') match += ` AND NOT ${NEEDS_REFINEMENT('w')}`;
    anyOf(
      list(q.epic).map((r) => (r === 'none' ? r : String(Number(r.split('-').pop())))),
      (p) => `EXISTS (SELECT 1 FROM work_items e WHERE e.project_id = $1 AND e.type = 'epic' AND e.number = ANY(${p}::int[])
                AND (e.id = w.parent_id OR e.id = parent.parent_id))`,
      `NOT EXISTS (SELECT 1 FROM work_items e WHERE e.type = 'epic' AND (e.id = w.parent_id OR e.id = parent.parent_id))`,
    );
    const open = `SELECT id FROM sprints WHERE project_id = $1 AND state IS DISTINCT FROM 'closed'`;
    const top = `w.project_id = $1 AND w.type <> 'epic' AND NOT COALESCE(it.subtask, false)${match}`;
    const inBacklog = `${top} AND (w.sprint_id IS NULL OR w.sprint_id NOT IN (${open}))`;
    const from = `FROM work_items w JOIN projects p ON p.id = w.project_id
       LEFT JOIN work_items parent ON parent.id = w.parent_id
       LEFT JOIN item_types it ON it.id = w.item_type_id`;
    const columns = `${ITEM_COLUMNS}, ${EPIC_OF_ITEM},
      (SELECT count(*)::int FROM acceptance_criteria ac WHERE ac.work_item_id = w.id) AS criteria_count`;
    // Each row says what it still needs before the team can plan it.
    const row = (r: Record<string, unknown>) => {
      const item = present(r) as Record<string, unknown> & Parameters<typeof refinementGaps>[0];
      const refinement = refinementGaps(item);
      // The backlog lists hundreds of items and shows no descriptions, only whether one is missing.
      delete (item as { description?: string }).description;
      return { ...item, refinement };
    };
    // What the quick filters offer: everything on the page before any filter.
    const scope = `w.project_id = $1 AND w.type <> 'epic' AND NOT COALESCE(it.subtask, false)
      AND (w.status <> 'done' OR w.sprint_id IN (${open}))`;
    const scoped = `FROM work_items w LEFT JOIN item_types it ON it.id = w.item_type_id`;
    const facetsQuery = this.db.query(
      `SELECT
         (SELECT COALESCE(json_agg(DISTINCT w.assignee_id) FILTER (WHERE w.assignee_id IS NOT NULL), '[]') ${scoped} WHERE ${scope}) AS assignees,
         (SELECT COALESCE(json_agg(json_build_object('id', u.id, 'name', COALESCE(NULLIF(u.name, ''), u.email))), '[]') FROM users u
            WHERE u.deactivated_at IS NOT NULL AND u.id IN (SELECT w.assignee_id ${scoped} WHERE ${scope})) AS former,
         (SELECT COALESCE(json_agg(DISTINCT COALESCE(it.name, initcap(w.type))), '[]') ${scoped} WHERE ${scope}) AS types,
         (SELECT COALESCE(json_agg(DISTINCT l ORDER BY l), '[]') ${scoped} CROSS JOIN LATERAL unnest(w.labels) l WHERE ${scope}) AS labels,
         (SELECT COALESCE(json_agg(json_build_object('ref', p.key || '-' || e.number, 'title', e.title, 'done', e.status = 'done')
                   ORDER BY e.status = 'done', e.number DESC), '[]')
            FROM work_items e JOIN projects p ON p.id = e.project_id WHERE e.project_id = $1 AND e.type = 'epic') AS epics,
         (SELECT COALESCE(json_agg(json_build_object('id', r.id, 'name', r.name, 'released', r.status = 'released')
                   ORDER BY r.status = 'released', r.target_date NULLS LAST, r.name), '[]')
            FROM releases r WHERE r.project_id = $1) AS releases`,
      [project.id],
    );
    const [planned, page, counts, facets] = await Promise.all([
      this.db.query(`SELECT ${columns} ${from} WHERE ${top} AND w.sprint_id IN (${open}) ORDER BY ${PLACE}, w.number DESC`, params),
      this.db.query(
        `SELECT ${columns} ${from} WHERE ${inBacklog} AND w.status <> 'done'
         ORDER BY ${PLACE}, w.number DESC LIMIT ${limit} OFFSET ${offset}`,
        params,
      ),
      this.db.query(
        `SELECT count(*) FILTER (WHERE w.status <> 'done')::int AS total, count(*) FILTER (WHERE w.status = 'done')::int AS done,
                COALESCE(sum(w.story_points) FILTER (WHERE w.status <> 'done'), 0)::float AS points,
                count(*) FILTER (WHERE w.status <> 'done' AND w.story_points IS NULL)::int AS unsized,
                count(*) FILTER (WHERE w.status <> 'done' AND ${NEEDS_REFINEMENT('w')})::int AS not_ready
         ${from} WHERE ${inBacklog}`,
        params,
      ),
      facetsQuery,
    ]);
    const sprints: Record<string, unknown[]> = {};
    for (const r of planned.rows) (sprints[r.sprint_id] ??= []).push(row(r));
    return {
      sprints,
      backlog: page.rows.map(row),
      total: counts.rows[0].total,
      points: counts.rows[0].points,
      unsized: counts.rows[0].unsized,
      notReady: counts.rows[0].not_ready,
      doneHidden: counts.rows[0].done,
      facets: facets.rows[0],
      limit,
      offset,
    };
  }

  /**
   * Stories, epics and tasks (never bugs or subtasks) for a picker: those whose title or key
   * matches the words, open work first, epics before stories, newest first. A page of a few, so
   * a project with tens of thousands of items answers as fast as a small one.
   */
  async pick(ctx: RequestContext, key: string, q: PickQuery) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const limit = Math.min(Number(q.limit ?? 20) || 20, 50);
    const params: unknown[] = [project.id];
    let match = '';
    const text = q.text?.trim();
    if (text) {
      params.push(`%${likeEscape(text)}%`);
      match = ` AND (w.title ILIKE $2 OR (p.key || '-' || w.number) ILIKE $2)`;
      const num = /^(?:[A-Za-z][A-Za-z0-9]*-)?([0-9]{1,9})$/.exec(text);
      if (num) {
        params.push(Number(num[1]));
        match = ` AND (w.title ILIKE $2 OR w.number = $3)`;
      }
    }
    const which = q.use ? PICK_FOR[q.use] : `w.type <> 'bug' AND NOT COALESCE(it.subtask, false)`;
    const { rows } = await this.db.query(
      `SELECT p.key || '-' || w.number AS ref, w.title, w.type, w.status
       FROM work_items w JOIN projects p ON p.id = w.project_id LEFT JOIN item_types it ON it.id = w.item_type_id
       WHERE w.project_id = $1 AND ${which}${match}
       ORDER BY ${text ? `(p.key || '-' || w.number) ILIKE $2 DESC, ` : ''}w.status = 'done',
         CASE w.type WHEN 'epic' THEN 0 WHEN 'story' THEN 1 ELSE 2 END, w.number DESC
       LIMIT ${limit}`,
      params,
    );
    return rows;
  }

  /** Resolves `WEB-12` to its row id inside the caller's workspace. */
  async resolve(db: Queryable, ctx: RequestContext, ref: string) {
    const { key, number } = parseRef('item', ref);
    const project = await projectByKey(db, ctx.workspaceId, key);
    const { rows } = await db.query('SELECT * FROM work_items WHERE project_id = $1 AND number = $2', [
      project.id, number,
    ]);
    if (!rows[0]) throw new NotFoundException(`${ref} not found`);
    return { project, item: rows[0] };
  }

  async get(ctx: RequestContext, ref: string) {
    const { item } = await this.resolve(this.db, ctx, ref);
    const [criteria, history, links, subtasks, starred] = await Promise.all([
      this.db.query(
        `SELECT c.id, c.text, c.position,
           COALESCE(json_agg(json_build_object('ref', p.key || '-TC-' || t.number, 'title', t.title))
             FILTER (WHERE t.id IS NOT NULL), '[]') AS covered_by
         FROM acceptance_criteria c
         LEFT JOIN criterion_coverage cc ON cc.criterion_id = c.id
         LEFT JOIN test_cases t ON t.id = cc.test_case_id
         LEFT JOIN projects p ON p.id = t.project_id
         WHERE c.work_item_id = $1 GROUP BY c.id ORDER BY c.position`,
        [item.id],
      ),
      this.db.query(
        `SELECT actor, action, changes, at FROM history
         WHERE entity_type = 'work_item' AND entity_id = $1 ORDER BY at, id`,
        [item.id],
      ),
      this.db.query(
        `SELECT kind, url, title, state, author, repo, updated_at FROM item_links
         WHERE work_item_id = $1 ORDER BY kind DESC, updated_at DESC`,
        [item.id],
      ),
      // Subtasks, as in Jira's issue view: the items of a subtask type under this one.
      this.db.query(
        `SELECT p.key || '-' || c.number AS ref, c.title, c.status, t.name AS issue_type,
           (SELECT ws.name FROM workflow_states ws WHERE ws.id = c.state_id) AS state, c.assignee_id, u.name AS assignee,
           c.state_id, c.priority, c.type, c.story_points::float AS story_points, c.item_type_id
         FROM work_items c JOIN item_types t ON t.id = c.item_type_id AND t.subtask
         JOIN projects p ON p.id = c.project_id LEFT JOIN users u ON u.id = c.assignee_id
         WHERE c.parent_id = $1 ORDER BY c.number`,
        [item.id],
      ),
      // Opening an item is a view for For you; reading it also says whether the caller starred it.
      this.db.query(
        `WITH seen AS (
           INSERT INTO item_views (user_id, work_item_id) SELECT $1::uuid, $2::uuid WHERE $3
           ON CONFLICT (user_id, work_item_id) DO UPDATE SET viewed_at = now()
         )
         SELECT EXISTS (SELECT 1 FROM item_stars WHERE user_id = $1 AND work_item_id = $2) AS starred`,
        [ctx.userId, item.id, !requestInfo.getStore()?.quiet],
      ),
    ]);
    const [issueLinks, bugs, children, checklists] = await Promise.all([
      linksOf(this.db, item.id),
      // The bug lifecycle: bugs found in this item, under it or linked as "found in".
      this.db.query(
        `SELECT p.key || '-' || b.number AS ref, b.title, b.status, b.severity, b.priority,
           (SELECT ws.name FROM workflow_states ws WHERE ws.id = b.state_id) AS state, u.name AS assignee
         FROM work_items b JOIN projects p ON p.id = b.project_id LEFT JOIN users u ON u.id = b.assignee_id
         WHERE ${BUG_OF('$1')}
         ORDER BY b.status = 'done', b.number`,
        [item.id],
      ),
      // An epic's child work items with their own progress: subtasks done and bugs still open.
      item.type === 'epic'
        ? this.db.query(
            `SELECT p.key || '-' || c.number AS ref, c.title, c.type, c.status, t.name AS issue_type,
               (SELECT ws.name FROM workflow_states ws WHERE ws.id = c.state_id) AS state, u.name AS assignee,
               (SELECT count(*)::int FROM work_items s JOIN item_types st ON st.id = s.item_type_id AND st.subtask WHERE s.parent_id = c.id) AS subtasks_total,
               (SELECT count(*)::int FROM work_items s JOIN item_types st ON st.id = s.item_type_id AND st.subtask WHERE s.parent_id = c.id AND s.status = 'done') AS subtasks_done,
               (SELECT count(*)::int FROM work_items b WHERE b.status <> 'done' AND ${BUG_OF('c.id')}) AS open_bugs
             FROM work_items c JOIN projects p ON p.id = c.project_id LEFT JOIN item_types t ON t.id = c.item_type_id
             LEFT JOIN users u ON u.id = c.assignee_id
             WHERE c.parent_id = $1 ORDER BY c.status = 'done', c.number`,
            [item.id],
          )
        : Promise.resolve({ rows: [] }),
      checklistsFor(this.db, item),
    ]);
    return {
      ...(await this.getById(item.id)),
      criteria: criteria.rows, history: history.rows, links: links.rows, subtasks: subtasks.rows,
      issue_links: issueLinks, bugs: bugs.rows, children: children.rows, starred: starred.rows[0].starred as boolean, checklists,
    };
  }

  /** Stars or unstars an item for the caller only. */
  async star(ctx: RequestContext, ref: string, on: boolean) {
    const { item } = await this.resolve(this.db, ctx, ref);
    await this.db.query(
      on
        ? 'INSERT INTO item_stars (user_id, work_item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING'
        : 'DELETE FROM item_stars WHERE user_id = $1 AND work_item_id = $2',
      [ctx.userId, item.id],
    );
    return { ref: ref.toUpperCase(), starred: on };
  }

  /** Every status of the item's project, with whether the caller can move the item there now and why not. */
  async transitionsFor(ctx: RequestContext, ref: string) {
    const { project, item } = await this.resolve(this.db, ctx, ref);
    const { rows } = await this.db.query(
      `SELECT id, name, stage, side, (cardinality(item_types) = 0 OR $2::uuid = ANY(item_types)) AS for_type
       FROM workflow_states WHERE project_id = $1 ORDER BY position`,
      [project.id, item.item_type_id],
    );
    const out = [];
    for (const s of rows) {
      const current = s.id === item.state_id;
      // What the move form will collect (a note, empty fields) counts as given when judging the move.
      const asks = current ? { note: false, fields: [] } : await moveAsks(this.db, item, s.id);
      const assume = [...(asks.note ? ['note'] : []), ...asks.fields.map((f) => f.id)];
      const problem = current ? null : await transitionProblem(this.db, ctx, item, s.id, { assume });
      out.push({ ...s, current, back: s.id === item.prev_state_id, allowed: !problem, reason: problem, asks });
    }
    return out;
  }

  /** The link labels people can pick, such as "blocks" and "is blocked by". */
  linkTypes() {
    return LINK_LABELS;
  }

  /** Links this item to another, such as `{ label: "is blocked by", ref: "WEB-4" }`. */
  async addLink(ctx: RequestContext, ref: string, label: string, otherRef: string) {
    const { type, outward } = parseLinkLabel(label);
    const { project, item } = await this.resolve(this.db, ctx, ref);
    const other = await linkTarget(this.db, ctx, otherRef);
    if (other.id === item.id) throw new BadRequestException("an item can't link to itself");
    const [source, target] = outward ? [item.id, other.id] : [other.id, item.id];
    if (type === 'found_in') {
      const { rows } = await this.db.query('SELECT type FROM work_items WHERE id = $1', [source]);
      if (rows[0].type !== 'bug') throw new BadRequestException('only a bug can be "found in" an item');
    }
    const { rowCount } = await this.db.query(
      `INSERT INTO work_item_links (source_id, target_id, link_type, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [source, target, type, ctx.actor],
    );
    if (rowCount) {
      const changes = { links: { from: null, to: `${LINK_LABELS.find((l) => l.type === type && l.outward === outward)!.label} ${otherRef.toUpperCase()}` } };
      await recordHistory(this.db, { projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor, action: 'linked', changes });
      this.events.publish({
        type: 'work_item.updated', workspaceId: ctx.workspaceId, projectKey: project.key,
        ref: ref.toUpperCase(), entityId: item.id, actor: ctx.actor, data: { title: item.title, changes },
      });
    }
    return linksOf(this.db, item.id);
  }

  async removeLink(ctx: RequestContext, ref: string, linkId: string) {
    const { project, item } = await this.resolve(this.db, ctx, ref);
    const { rowCount } = await this.db.query('DELETE FROM work_item_links WHERE id = $1 AND $2 IN (source_id, target_id)', [linkId, item.id]);
    if (!rowCount) throw new NotFoundException('that link is not on this item');
    await recordHistory(this.db, {
      projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor, action: 'unlinked', changes: {},
    });
    return linksOf(this.db, item.id);
  }

  async update(ctx: RequestContext, ref: string, dto: UpdateWorkItemDto) {
    const result = await this.db.tx(async (tx) => {
      const { project, item } = await this.resolve(tx, ctx, ref);
      await assertLinks(tx, project, dto);
      const state = dto.state ? await stateFor(tx, project.id, dto.state) : null;
      if (state && dto.status && dto.status !== state.stage) {
        throw new BadRequestException(`"${state.name}" is in the ${STAGE_NAMES[state.stage]} stage, not ${STAGE_NAMES[dto.status]}`);
      }
      const issueType = dto.issueType ? await issueTypeFor(tx, project.id, dto.issueType) : null;
      if (issueType?.subtask && issueType.id !== item.item_type_id) {
        if (!item.parent_id) throw new BadRequestException(`${ref} has no parent, so it can't be a ${issueType.name}`);
        const { rows: kids } = await tx.query('SELECT 1 FROM work_items WHERE parent_id = $1 LIMIT 1', [item.id]);
        if (kids[0]) throw new BadRequestException(`${ref} has items under it, so it can't be a subtask`);
        const parentType = await issueTypeOf(tx, (await tx.query('SELECT item_type_id FROM work_items WHERE id = $1', [item.parent_id])).rows[0]?.item_type_id ?? null);
        if (parentType?.subtask) throw new BadRequestException(`${ref}'s parent is a subtask, and a subtask can't have items under it`);
        if (parentType?.base === 'epic') throw new BadRequestException(`${ref} is under an epic, and a ${issueType.name} goes under a story, task or bug`);
      }
      // The status the item will end up in; a bare stage picks that stage's first status for its type, as the trigger does.
      let target: string | null = state?.id ?? null;
      if (!target && dto.status && dto.status !== item.status) {
        const { rows } = await tx.query(
          `SELECT id FROM workflow_states WHERE project_id = $1 AND stage = $2
           ORDER BY (cardinality(item_types) = 0 OR $3::uuid = ANY(item_types)) DESC, side, position LIMIT 1`,
          [project.id, dto.status, issueType?.id ?? item.item_type_id],
        );
        target = rows[0]?.id ?? null;
      }
      let resolution: string | null | undefined = dto.resolution;
      if (typeof resolution === 'string') {
        const { rows } = await tx.query('SELECT resolutions FROM projects WHERE id = $1', [project.id]);
        const hit = (rows[0].resolutions as string[]).find((r) => r.toLowerCase() === resolution!.trim().toLowerCase());
        if (!hit) throw new BadRequestException(`"${resolution}" is not a resolution in ${project.key}; use one of: ${rows[0].resolutions.join(', ')}`);
        resolution = hit;
        const { rows: st } = target ? await tx.query('SELECT stage FROM workflow_states WHERE id = $1', [target]) : { rows: [] };
        if ((st[0]?.stage ?? item.status) !== 'done') throw new BadRequestException(`a resolution goes on finished work; ${ref.toUpperCase()} isn't done`);
      }
      const custom = dto.fields ? await cleanFieldValues(tx, project.id, dto.fields) : null;
      if (target && target !== item.state_id) {
        const pending: Pending = {
          note: dto.note, resolution,
          values: {
            ...(custom?.values ?? {}),
            ...(dto.releaseId !== undefined ? { release: dto.releaseId } : {}),
            ...(dto.assigneeId !== undefined ? { assignee: dto.assigneeId } : {}),
            ...(dto.storyPoints !== undefined ? { story_points: dto.storyPoints } : {}),
            ...(dto.sprintId !== undefined ? { sprint: dto.sprintId } : {}),
            ...(dto.dueDate !== undefined ? { due_date: dto.dueDate } : {}),
            ...(dto.description !== undefined ? { description: dto.description } : {}),
          },
        };
        const moving = { ...item, item_type_id: issueType?.id ?? item.item_type_id, labels: cleanLabels(dto.labels) ?? item.labels };
        const problem = await transitionProblem(tx, ctx, moving, target, pending);
        if (problem) throw new BadRequestException(`${ref.toUpperCase()}: ${problem}`);
      } else if (issueType && item.state_id) {
        // A new type must still use the item's status.
        const problem = await transitionProblem(tx, ctx, { ...item, item_type_id: issueType.id, state_id: null }, item.state_id);
        if (problem) throw new BadRequestException(`${ref.toUpperCase()}: ${problem}; move it to another status first`);
      }
      let parentId: string | null | undefined;
      if (dto.parentRef !== undefined) parentId = await this.newParent(tx, project, item, ref.toUpperCase(), dto.parentRef, issueType);
      let estimate: number | null | undefined = dto.estimate === undefined ? undefined : null;
      if (dto.estimate) {
        estimate = minutesOf(dto.estimate);
      }
      const patch: Record<string, unknown> = {
        title: dto.title, description: dto.description, status: state?.stage ?? dto.status, priority: dto.priority,
        severity: dto.severity, sprint_id: dto.sprintId, release_id: dto.releaseId, assignee_id: dto.assigneeId,
        reporter_id: dto.reporterId, qa_assignee_id: dto.qaAssigneeId,
        labels: cleanLabels(dto.labels), state_id: state?.id, item_type_id: issueType?.id,
        start_date: dto.startDate, due_date: dto.dueDate, story_points: dto.storyPoints,
        parent_id: parentId, estimate_minutes: estimate,
        resolution,
        fields: custom ? mergeFields(item.fields ?? {}, custom.values) : undefined,
      };
      const start = dto.startDate === undefined ? ymd(item.start_date) : dto.startDate;
      const due = dto.dueDate === undefined ? ymd(item.due_date) : dto.dueDate;
      if (start && due && start > due) throw new BadRequestException(`The start date ${start} is after the due date ${due}`);
      // Postgres hands numeric back as text; compare points as numbers.
      const points = item.story_points === null ? null : Number(item.story_points);
      const changes = diff({ ...item, start_date: ymd(item.start_date), due_date: ymd(item.due_date), story_points: points }, patch);
      if (dto.components) {
        const wanted = await componentsFor(tx, project.id, dto.components);
        const from = await itemComponents(tx, item.id);
        const to = wanted.map((c) => c.name).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
        if (from.join('\n') !== to.join('\n')) {
          await setItemComponents(tx, item.id, wanted.map((c) => c.id));
          await tx.query('UPDATE work_items SET updated_at = now() WHERE id = $1', [item.id]);
          changes.components = { from, to };
        }
      }
      if (!Object.keys(changes).length) return { project, item, changes };
      const columns = Object.keys(changes).filter((c) => c !== 'components');
      if (!columns.length) {
        await recordHistory(tx, {
          projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor,
          action: 'updated', changes,
        });
        return { project, item, changes };
      }
      const { rows: after } = await tx.query(
        `UPDATE work_items SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now()
         WHERE id = $1 RETURNING state_id, type, severity, resolution`,
        [item.id, ...columns.map((c) => changes[c].to)],
      );
      // History and events name the status, not its id; a new stage can also move the status.
      delete changes.state_id;
      if (changes.fields) {
        // One entry per custom field, by its name.
        const { from, to } = changes.fields as { from: Record<string, unknown> | null; to: Record<string, unknown> };
        delete changes.fields;
        // A person is kept by id and read by name.
        const { rows: people } = await tx.query(
          `SELECT u.id::text, COALESCE(NULLIF(u.name, ''), u.email) AS name FROM users u JOIN custom_fields f ON f.kind = 'user' AND f.project_id = $2
           WHERE f.id::text = ANY($1) AND u.id::text IN ($3::jsonb ->> f.id::text, $4::jsonb ->> f.id::text)`,
          [Object.keys(custom!.names), project.id, JSON.stringify(from ?? {}), JSON.stringify(to)],
        );
        const read = (v: unknown) => people.find((p) => p.id === v)?.name ?? v ?? null;
        for (const [id, name] of Object.entries(custom!.names)) {
          const a = read(from?.[id]);
          const b = read(to[id]);
          if (JSON.stringify(a) !== JSON.stringify(b)) changes[`field:${name}`] = { from: a, to: b };
        }
      }
      if (changes.item_type_id) {
        const from = await issueTypeOf(tx, item.item_type_id);
        delete changes.item_type_id;
        changes.issue_type = { from: from?.name ?? item.type, to: issueType!.name };
        if (after[0].type !== item.type) changes.type = { from: item.type, to: after[0].type };
        if (after[0].severity !== item.severity) changes.severity = { from: item.severity, to: after[0].severity };
      }
      if (after[0].state_id !== item.state_id) {
        const { rows: names } = await tx.query('SELECT id, name FROM workflow_states WHERE id = ANY($1::uuid[])', [
          [item.state_id, after[0].state_id].filter(Boolean),
        ]);
        const name = (id: string | null) => names.find((n) => n.id === id)?.name ?? null;
        changes.state = { from: name(item.state_id), to: name(after[0].state_id) };
        if (dto.note?.trim()) changes.note = { from: null, to: dto.note.trim() };
      }
      // The trigger gives finished items a resolution and takes it from reopened ones; history says what happened.
      if (after[0].resolution !== item.resolution) changes.resolution = { from: item.resolution, to: after[0].resolution };
      else delete changes.resolution;
      await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor,
        action: 'updated', changes,
      });
      if (changes.description) {
        // People named in the description for the first time are told, as in a comment.
        const before = new Set(mentionsIn(String(item.description ?? '')));
        const mentions = mentionsIn(dto.description!).filter((m) => !before.has(m));
        if (mentions.length) {
          await recordHistory(tx, {
            projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor,
            action: 'mentioned', changes: { excerpt: excerpt(dto.description!), mentions },
          });
        }
      }
      return { project, item, changes };
    });

    const updated = await this.getById(result.item.id);
    if (Object.keys(result.changes).length) {
      this.events.publish({
        type: 'work_item.updated', workspaceId: ctx.workspaceId, projectKey: result.project.key,
        ref: updated.ref, entityId: updated.id, actor: ctx.actor,
        data: {
          title: updated.title, changes: result.changes, assigneeId: updated.assignee_id,
          previousAssigneeId: result.item.assignee_id,
        },
      });
    }
    return updated;
  }

  /** Checks that an item may go under `parentRef` and returns that parent's id; null takes it out from under one. */
  private async newParent(
    tx: Queryable, project: ProjectRow, item: any, ref: string, parentRef: string | null, newType: { id: string } | null,
  ): Promise<string | null> {
    const type = await issueTypeOf(tx, newType?.id ?? item.item_type_id);
    if (parentRef === null) {
      if (type?.subtask) throw new BadRequestException(`${ref} is a subtask, so it needs a parent`);
      return null;
    }
    const { key, number } = parseRef('item', parentRef);
    if (key !== project.key) throw new BadRequestException('parent must be in the same project');
    const { rows } = await tx.query(
      `SELECT w.id, w.type, COALESCE(t.subtask, false) AS subtask, COALESCE(t.top, false) AS top FROM work_items w
       LEFT JOIN item_types t ON t.id = w.item_type_id WHERE w.project_id = $1 AND w.number = $2`,
      [project.id, number],
    );
    const parent = rows[0];
    if (!parent) throw new NotFoundException(`${parentRef} not found`);
    const { rows: under } = await tx.query(
      `WITH RECURSIVE down AS (SELECT $1::uuid AS id UNION SELECT w.id FROM work_items w JOIN down d ON w.parent_id = d.id)
       SELECT 1 FROM down WHERE id = $2`,
      [item.id, parent.id],
    );
    if (under[0]) throw new BadRequestException(`${parentRef.toUpperCase()} is ${ref} itself or under it`);
    const problem = hierarchyProblem(
      { type: type?.base ?? item.type, subtask: !!type?.subtask, typeName: (type?.name ?? item.type).toLowerCase(), top: !!(type as { top?: boolean } | null)?.top },
      { ref: parentRef.toUpperCase(), type: parent.type, subtask: parent.subtask, top: parent.top },
    );
    if (problem) throw new BadRequestException(problem);
    return parent.id;
  }

  async addCriterion(ctx: RequestContext, ref: string, text: string) {
    return this.db.tx(async (tx) => {
      const { project, item } = await this.resolve(tx, ctx, ref);
      const { rows } = await tx.query(
        `INSERT INTO acceptance_criteria (work_item_id, text, position)
         VALUES ($1, $2, (SELECT COALESCE(MAX(position) + 1, 0) FROM acceptance_criteria WHERE work_item_id = $1))
         RETURNING id, text, position`,
        [item.id, text],
      );
      await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor,
        action: 'criterion_added', changes: { text },
      });
      return rows[0];
    });
  }

  async linkCoverage(ctx: RequestContext, criterionId: string, testCaseRef: string) {
    return this.db.tx(async (tx) => {
      const { key, number } = parseRef('case', testCaseRef);
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const { rows: criterion } = await tx.query(
        `SELECT c.id, c.work_item_id FROM acceptance_criteria c
         JOIN work_items w ON w.id = c.work_item_id
         WHERE c.id = $1 AND w.project_id = $2`,
        [criterionId, project.id],
      );
      if (!criterion[0]) throw new NotFoundException(`criterion ${criterionId} not found in ${key}`);
      const { rows: tc } = await tx.query(
        'SELECT id FROM test_cases WHERE project_id = $1 AND number = $2',
        [project.id, number],
      );
      if (!tc[0]) throw new NotFoundException(`${testCaseRef} not found`);
      await tx.query(
        'INSERT INTO criterion_coverage (criterion_id, test_case_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [criterionId, tc[0].id],
      );
      await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: criterion[0].work_item_id,
        actor: ctx.actor, action: 'coverage_linked', changes: { criterionId, testCase: testCaseRef },
      });
      return { criterionId, testCaseRef: testCaseRef.toUpperCase() };
    });
  }

  /**
   * Claims an item for the caller so no other agent or person takes it.
   * Claiming again is a no-op; an item someone else holds is refused.
   */
  async claim(ctx: RequestContext, ref: string) {
    const result = await this.db.tx(async (tx) => {
      const { project, item } = await this.resolve(tx, ctx, ref);
      const { rows } = await tx.query(
        `UPDATE work_items SET claimed_by = $2, claimed_at = COALESCE(claimed_at, now()), updated_at = now()
         WHERE id = $1 AND (claimed_by IS NULL OR claimed_by = $2) RETURNING claimed_at`,
        [item.id, ctx.actor],
      );
      if (!rows[0]) {
        throw new ConflictException(
          `${ref.toUpperCase()} is claimed by ${item.claimed_by} since ${new Date(item.claimed_at).toISOString()}`,
        );
      }
      const changed = item.claimed_by !== ctx.actor;
      if (changed) {
        await recordHistory(tx, {
          projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor, action: 'claimed',
        });
      }
      return { project, item, changed };
    });
    const updated = await this.getById(result.item.id);
    if (result.changed) {
      this.events.publish({
        type: 'work_item.claimed', workspaceId: ctx.workspaceId, projectKey: result.project.key,
        ref: updated.ref, entityId: updated.id, actor: ctx.actor, data: { title: updated.title },
      });
    }
    return updated;
  }

  /** Releases a claim. Only the holder, or an admin, may release it. */
  async release(ctx: RequestContext, ref: string) {
    const result = await this.db.tx(async (tx) => {
      const { project, item } = await this.resolve(tx, ctx, ref);
      if (!item.claimed_by) return { project, item, changed: false };
      if (item.claimed_by !== ctx.actor && !['admin', 'owner'].includes(ctx.role)) {
        throw new ForbiddenException(
          `${ref.toUpperCase()} is claimed by ${item.claimed_by}; only they or an admin can release it`,
        );
      }
      await tx.query('UPDATE work_items SET claimed_by = NULL, claimed_at = NULL, updated_at = now() WHERE id = $1', [
        item.id,
      ]);
      await recordHistory(tx, {
        projectId: project.id, entityType: 'work_item', entityId: item.id, actor: ctx.actor,
        action: 'released', changes: { claimed_by: { from: item.claimed_by, to: null } },
      });
      return { project, item, changed: true };
    });
    const updated = await this.getById(result.item.id);
    if (result.changed) {
      this.events.publish({
        type: 'work_item.released', workspaceId: ctx.workspaceId, projectKey: result.project.key,
        ref: updated.ref, entityId: updated.id, actor: ctx.actor, data: { title: updated.title },
      });
    }
    return updated;
  }

  /** The top unclaimed To do item: highest priority first, then oldest. */
  async next(ctx: RequestContext, key: string, type?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT ${ITEM_COLUMNS} FROM work_items w JOIN projects p ON p.id = w.project_id
       LEFT JOIN work_items parent ON parent.id = w.parent_id
       LEFT JOIN item_types it ON it.id = w.item_type_id
       WHERE w.project_id = $1 AND w.status = 'todo' AND w.claimed_by IS NULL
         AND ($2::text IS NULL OR w.type = $2)
       ORDER BY array_position(ARRAY['urgent', 'high', 'medium', 'low', 'none'], w.priority), w.number
       LIMIT 1`,
      [project.id, type ?? null],
    );
    if (!rows[0]) throw new NotFoundException(`nothing unclaimed in To do in ${project.key}`);
    return present(rows[0]);
  }
}
