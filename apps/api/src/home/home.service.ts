import { Injectable, NotFoundException } from '@nestjs/common';
import { browsable } from '../access/access.guard.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';

/** The tabs of the For you page, as in Jira. */
export const HOME_TABS = ['worked', 'viewed', 'assigned', 'starred'] as const;
export type HomeTab = (typeof HOME_TABS)[number];

/** How many items one tab lists. The page is a starting point, not a search. */
const LIMIT = 50;
/** "Worked on" looks this far back, as Jira's does. */
const WORKED_DAYS = 90;

/**
 * Each tab's items as (id, at): the item and the time that puts it in the list, such as when
 * the caller last changed it or opened it. $1 is the workspace, $2 the caller's member id, $3 their actor name.
 */
const PICKS: Record<HomeTab, (userId: string) => string> = {
  worked: (u) => `
    SELECT h.entity_id AS id, max(h.at) AS at FROM history h JOIN projects p ON p.id = h.project_id
    WHERE h.entity_type = 'work_item' AND h.actor = $3 AND h.at > now() - interval '${WORKED_DAYS} days'
      AND p.workspace_id = $1 AND ${browsable(u)}
    GROUP BY h.entity_id ORDER BY at DESC LIMIT ${LIMIT}`,
  viewed: (u) => `
    SELECT v.work_item_id AS id, v.viewed_at AS at FROM item_views v
    JOIN work_items w ON w.id = v.work_item_id JOIN projects p ON p.id = w.project_id
    WHERE v.user_id = $2 AND p.workspace_id = $1 AND ${browsable(u)}
    ORDER BY v.viewed_at DESC LIMIT ${LIMIT}`,
  // Open work only: what is still the caller's to do.
  assigned: (u) => `
    SELECT w.id, w.updated_at AS at FROM work_items w JOIN projects p ON p.id = w.project_id
    WHERE w.assignee_id = $2 AND w.status <> 'done' AND p.workspace_id = $1 AND ${browsable(u)}
    ORDER BY w.updated_at DESC LIMIT ${LIMIT}`,
  starred: (u) => `
    SELECT s.work_item_id AS id, s.created_at AS at FROM item_stars s
    JOIN work_items w ON w.id = s.work_item_id JOIN projects p ON p.id = w.project_id
    WHERE s.user_id = $2 AND p.workspace_id = $1 AND ${browsable(u)}
    ORDER BY s.created_at DESC LIMIT ${LIMIT}`,
};

/** The roles My work lists a person's items by, as Jira's reporter, assignee and a QA assignee. */
export const MY_ROLES = ['assignee', 'qa', 'reporter'] as const;
export type MyRole = (typeof MY_ROLES)[number];

/** How many items My work lists. Past that, search narrows it down. */
const MINE_LIMIT = 500;
/** Done items stay on My work this long when "Show done" is on. */
const DONE_DAYS = 30;
/** "Due soon" is due within this many days after today. */
export const SOON_DAYS = 7;

/** Items where $2 is the assignee, QA assignee or reporter, in workspace $1, that the caller may browse. */
const MINE = (u: string) => `p.workspace_id = $1 AND ${browsable(u)}
  AND (w.assignee_id = $2 OR w.qa_assignee_id = $2 OR w.reporter_id = $2)`;

@Injectable()
export class HomeService {
  constructor(private readonly db: DbService) {}

  /** The top of the page: the projects the caller works in most lately, tab counts and their landing page. */
  async summary(ctx: RequestContext) {
    const params = [ctx.workspaceId, ctx.userId, ctx.actor];
    const [projects, counts, landing] = await Promise.all([
      // Recommended projects: where the caller last opened, changed or was given work, most recent first.
      this.db.query(
        `WITH mine AS (
           SELECT w.project_id, v.viewed_at AS at FROM item_views v JOIN work_items w ON w.id = v.work_item_id WHERE v.user_id = $2
           UNION ALL
           SELECT h.project_id, h.at FROM history h WHERE h.actor = $3 AND h.entity_type = 'work_item' AND h.at > now() - interval '${WORKED_DAYS} days'
           UNION ALL
           SELECT w.project_id, w.updated_at FROM work_items w WHERE w.assignee_id = $2 AND w.status <> 'done'
         )
         SELECT p.key, p.name, max(m.at) AS at,
           (SELECT count(*)::int FROM work_items w WHERE w.project_id = p.id AND w.assignee_id = $2 AND w.status <> 'done') AS assigned
         FROM mine m JOIN projects p ON p.id = m.project_id
         WHERE p.workspace_id = $1 AND ${browsable(ctx.userId)}
         GROUP BY p.id ORDER BY at DESC LIMIT 6`,
        params,
      ),
      this.db.query(
        `SELECT
           (SELECT count(*)::int FROM work_items w JOIN projects p ON p.id = w.project_id
            WHERE w.assignee_id = $2 AND w.status <> 'done' AND p.workspace_id = $1 AND ${browsable(ctx.userId)}) AS assigned,
           (SELECT count(*)::int FROM item_stars s JOIN work_items w ON w.id = s.work_item_id JOIN projects p ON p.id = w.project_id
            WHERE s.user_id = $2 AND p.workspace_id = $1 AND ${browsable(ctx.userId)}) AS starred`,
        params.slice(0, 2),
      ),
      this.landing(ctx),
    ]);
    // With no activity yet, suggest the projects the caller can open, so a new member has somewhere to start.
    let recommended = projects.rows;
    if (!recommended.length) {
      const { rows } = await this.db.query(
        `SELECT p.key, p.name, NULL AS at, 0 AS assigned FROM projects p
         WHERE p.workspace_id = $1 AND ${browsable(ctx.userId)} ORDER BY p.created_at DESC LIMIT 4`,
        [ctx.workspaceId],
      );
      recommended = rows;
    }
    return { projects: recommended, counts: counts.rows[0], landing };
  }

  /** One tab's items, newest first, with the people who worked on each. */
  async items(ctx: RequestContext, tab: HomeTab) {
    const { rows } = await this.db.query(
      `WITH picked AS (${PICKS[tab](ctx.userId)})
       SELECT p.key || '-' || w.number AS ref, w.title, w.type, w.status, w.priority, it.name AS issue_type,
         ws.name AS state, p.key AS project_key, p.name AS project_name, picked.at,
         au.name AS assignee, EXISTS (SELECT 1 FROM item_stars s WHERE s.user_id = $2 AND s.work_item_id = w.id) AS starred,
         ppl.names AS people, ppl.total AS people_total
       FROM picked JOIN work_items w ON w.id = picked.id JOIN projects p ON p.id = w.project_id
       LEFT JOIN item_types it ON it.id = w.item_type_id
       LEFT JOIN workflow_states ws ON ws.id = w.state_id
       LEFT JOIN users au ON au.id = w.assignee_id
       -- Who worked on it, most recent first, as Jira's row of faces: the assignee and everyone who changed it.
       LEFT JOIN LATERAL (
         SELECT COALESCE(array_agg(x.name ORDER BY x.at DESC) FILTER (WHERE x.n <= 5), '{}') AS names, count(*)::int AS total
         FROM (
           SELECT y.name, max(y.at) AS at, row_number() OVER (ORDER BY max(y.at) DESC) AS n FROM (
             SELECT COALESCE(a.name, h.actor) AS name, h.at FROM history h LEFT JOIN accounts a ON a.email = h.actor
             WHERE h.entity_type = 'work_item' AND h.entity_id = w.id
             UNION ALL
             SELECT au.name, w.updated_at WHERE au.name IS NOT NULL
           ) y GROUP BY y.name
         ) x
       ) ppl ON true
       ORDER BY picked.at DESC`,
      // Only "Worked on" reads the actor ($3).
      tab === 'worked' ? [ctx.workspaceId, ctx.userId, ctx.actor] : [ctx.workspaceId, ctx.userId],
    );
    return rows;
  }

  /**
   * My work: every item the caller is the assignee, QA assignee or reporter of, across projects,
   * with its roles and dates, soonest due first. Open work only, unless `done` adds what was done lately.
   */
  async mine(ctx: RequestContext, done: boolean) {
    const { rows } = await this.db.query(
      `SELECT p.key || '-' || w.number AS ref, w.title, w.type, w.status, w.priority, it.name AS issue_type,
         ws.name AS state, p.key AS project_key, p.name AS project_name, w.updated_at,
         to_char(w.due_date, 'YYYY-MM-DD') AS due_date, to_char(w.start_date, 'YYYY-MM-DD') AS start_date,
         s.name AS sprint, to_char(s.ends_on, 'YYYY-MM-DD') AS sprint_ends,
         array_remove(ARRAY[
           CASE WHEN w.assignee_id = $2 THEN 'assignee' END,
           CASE WHEN w.qa_assignee_id = $2 THEN 'qa' END,
           CASE WHEN w.reporter_id = $2 THEN 'reporter' END
         ], NULL) AS roles,
         au.name AS assignee, qa.name AS qa_assignee, rp.name AS reporter,
         EXISTS (SELECT 1 FROM item_stars st WHERE st.user_id = $2 AND st.work_item_id = w.id) AS starred
       FROM work_items w JOIN projects p ON p.id = w.project_id
       LEFT JOIN item_types it ON it.id = w.item_type_id
       LEFT JOIN workflow_states ws ON ws.id = w.state_id
       LEFT JOIN sprints s ON s.id = w.sprint_id
       LEFT JOIN users au ON au.id = w.assignee_id
       LEFT JOIN users qa ON qa.id = w.qa_assignee_id
       LEFT JOIN users rp ON rp.id = w.reporter_id
       WHERE ${MINE(ctx.userId)}
         AND (w.status <> 'done' OR ($3 AND w.updated_at > now() - interval '${DONE_DAYS} days'))
       ORDER BY w.due_date ASC NULLS LAST,
         CASE w.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,
         w.updated_at DESC
       LIMIT ${MINE_LIMIT}`,
      [ctx.workspaceId, ctx.userId, done],
    );
    return rows;
  }

  /**
   * How many of the caller's open items are overdue, due today and due soon, for the badge on My work.
   * `today` is the caller's own date, so "overdue" turns at their midnight, not the server's.
   */
  async mineDue(ctx: RequestContext, today: string) {
    const { rows } = await this.db.query(
      `SELECT count(*) FILTER (WHERE w.due_date < $3::date)::int AS overdue,
         count(*) FILTER (WHERE w.due_date = $3::date)::int AS today,
         count(*) FILTER (WHERE w.due_date > $3::date AND w.due_date <= $3::date + ${SOON_DAYS})::int AS soon
       FROM work_items w JOIN projects p ON p.id = w.project_id
       WHERE ${MINE(ctx.userId)} AND w.status <> 'done' AND w.due_date IS NOT NULL`,
      [ctx.workspaceId, ctx.userId, today],
    );
    return rows[0];
  }

  /** The caller's landing page: a dashboard id, or null for For you. A dashboard they can no longer see reads as null. */
  async landing(ctx: RequestContext): Promise<string | null> {
    const { rows } = await this.db.query(
      `SELECT d.id FROM users u JOIN dashboards d ON d.id = u.home_dashboard_id
       WHERE u.id = $1 AND d.workspace_id = $2 AND (d.shared OR d.owner_id = $1)`,
      [ctx.userId, ctx.workspaceId],
    );
    return rows[0]?.id ?? null;
  }

  /** Lands the caller on one of the dashboards they can see, or (null) on For you. */
  async setLanding(ctx: RequestContext, dashboardId: string | null) {
    if (dashboardId) {
      const { rows } = await this.db.query(
        'SELECT 1 FROM dashboards WHERE id = $1 AND workspace_id = $2 AND (shared OR owner_id = $3)',
        [dashboardId, ctx.workspaceId, ctx.userId],
      );
      if (!rows[0]) throw new NotFoundException(`dashboard ${dashboardId} not found`);
    }
    await this.db.query('UPDATE users SET home_dashboard_id = $1 WHERE id = $2', [dashboardId, ctx.userId]);
    return { landing: dashboardId };
  }
}
