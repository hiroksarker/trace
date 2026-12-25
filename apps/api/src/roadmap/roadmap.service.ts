import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { accessFor, browsable } from '../access/access.guard.js';
import { projectByKey } from '../projects/projects.service.js';
import { parseRef } from '../common/refs.js';
import { childSpan, epicSpan, health, keepEpic, timelineRange, type Completed, type EpicDates } from './roadmap.js';

export const MAX_ROADMAP_PROJECTS = 20;

const day = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;

@Injectable()
export class RoadmapService {
  constructor(private readonly db: DbService) {}

  /**
   * Epics and releases on one timeline, for one project or several (a portfolio).
   * No keys means every project in the workspace, up to the limit. Done epics are left out
   * unless `completed` keeps them (all of them, or those finished in the last 1, 3 or 6 months).
   */
  async roadmap(ctx: RequestContext, keys: string[], completed: Completed = 'hide') {
    let projects: { id: string; key: string; name: string }[];
    if (keys.length) {
      if (keys.length > MAX_ROADMAP_PROJECTS) throw new BadRequestException(`A roadmap shows at most ${MAX_ROADMAP_PROJECTS} projects`);
      projects = [];
      for (const key of [...new Set(keys.map((k) => k.toUpperCase()))]) {
        const p = await projectByKey(this.db, ctx.workspaceId, key);
        const access = await accessFor(this.db, ctx.workspaceId, ctx.userId, p.key);
        if (!access?.permissions.includes('browse')) throw new NotFoundException(`project ${key} not found`);
        projects.push({ id: p.id, key: p.key, name: p.name });
      }
    } else {
      ({ rows: projects } = await this.db.query(
        `SELECT p.id, p.key, p.name FROM projects p WHERE p.workspace_id = $1 AND ${browsable(ctx.userId)} ORDER BY p.key LIMIT $2`,
        [ctx.workspaceId, MAX_ROADMAP_PROJECTS],
      ));
    }
    const today = new Date().toISOString().slice(0, 10);
    const out = [];
    const dates: (string | null)[] = [];
    for (const p of projects) {
      // Every epic's children and grandchildren are gathered in one pass and counted per epic,
      // rather than looked up epic by epic, so a project with hundreds of epics stays quick.
      const { rows: epics } = await this.db.query(
        `WITH e AS (SELECT id FROM work_items WHERE project_id = $1 AND type = 'epic'),
         kids AS (
           SELECT c.parent_id AS epic, c.id, c.status, c.type, c.sprint_id, c.release_id
           FROM work_items c JOIN e ON e.id = c.parent_id
         ),
         family AS (
           SELECT epic, status, type, sprint_id, release_id FROM kids
           UNION ALL
           SELECT k.epic, g.status, g.type, g.sprint_id, g.release_id FROM kids k JOIN work_items g ON g.parent_id = k.id
         ),
         k AS (
           SELECT d.epic, count(*)::int AS total,
                  count(*) FILTER (WHERE d.status = 'done')::int AS done,
                  count(*) FILTER (WHERE d.status IN ('in_progress', 'in_review'))::int AS in_progress,
                  count(*) FILTER (WHERE d.type = 'bug' AND d.status <> 'done')::int AS open_bugs,
                  ${day('min(s.starts_on)')} AS sprint_start, ${day('max(s.ends_on)')} AS sprint_end,
                  ${day('max(dr.target_date)')} AS child_release_date
           FROM family d
           LEFT JOIN sprints s ON s.id = d.sprint_id
           LEFT JOIN releases dr ON dr.id = d.release_id
           GROUP BY d.epic
         )
         SELECT w.number, w.title, w.status,
           (SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id) AS state,
           ${day('w.start_date')} AS start_date, ${day('w.due_date')} AS due_date,
           ${day('w.created_at::date')} AS created,
           r.name AS release, ${day('r.target_date')} AS release_date,
           (SELECT u.name FROM users u WHERE u.id = w.assignee_id) AS owner,
           COALESCE(k.total, 0) AS total, COALESCE(k.done, 0) AS done, COALESCE(k.in_progress, 0) AS in_progress,
           COALESCE(k.open_bugs, 0) AS open_bugs,
           CASE WHEN w.status = 'done' THEN ${day(`coalesce((SELECT max(h.at) FROM history h WHERE h.entity_type = 'work_item' AND h.entity_id = w.id AND h.changes->'status'->>'to' = 'done'), w.updated_at)::date`)} END AS done_on,
           ARRAY(SELECT p2.key || '-' || t.number FROM work_item_links l JOIN work_items t ON t.id = l.target_id JOIN projects p2 ON p2.id = t.project_id
                 WHERE l.source_id = w.id AND l.link_type = 'blocks' AND t.type = 'epic' ORDER BY t.number) AS blocks,
           k.sprint_start, k.sprint_end, k.child_release_date
         FROM e JOIN work_items w ON w.id = e.id
         LEFT JOIN releases r ON r.id = w.release_id
         LEFT JOIN k ON k.epic = w.id
         ORDER BY coalesce(w.start_date, k.sprint_start::date, w.created_at::date), w.number`,
        [p.id],
      );
      const { rows: releases } = await this.db.query(
        `SELECT r.name, ${day('r.target_date')} AS date, r.status,
           (SELECT count(*)::int FROM work_items w WHERE w.release_id = r.id) AS items,
           (SELECT count(*)::int FROM work_items w WHERE w.release_id = r.id AND w.status = 'done') AS done
         FROM releases r WHERE r.project_id = $1 ORDER BY r.target_date NULLS LAST, r.name`,
        [p.id],
      );
      const { rows: sprints } = await this.db.query(
        `SELECT s.name, ${day('s.starts_on')} AS start, ${day('s.ends_on')} AS end, coalesce(s.state, 'future') AS state
         FROM sprints s WHERE s.project_id = $1 AND s.starts_on IS NOT NULL AND s.ends_on IS NOT NULL ORDER BY s.starts_on`,
        [p.id],
      );
      const shown = epics.filter((e) => keepEpic(e.status, e.done_on, completed, today));
      const rows = shown.map((e) => {
        const span = epicSpan(e as EpicDates);
        dates.push(span.start, span.end);
        return {
          ref: formatRef('item', p.key, e.number),
          title: e.title,
          status: e.status,
          state: e.state,
          owner: e.owner,
          release: e.release,
          ...span,
          progress: { done: e.done, inProgress: e.in_progress, total: e.total },
          doneOn: e.done_on,
          blocks: e.blocks,
          openBugs: e.open_bugs,
          health: health(e.status, span.end, e.done, e.total, e.open_bugs, today),
        };
      });
      for (const r of releases) dates.push(r.date);
      out.push({ key: p.key, name: p.name, epics: rows, hiddenDone: epics.length - shown.length, releases, sprints });
    }
    return { today, ...timelineRange(dates, today), projects: out };
  }

  /** An epic's child items, for the rows under it when it is opened on the roadmap. */
  async children(ctx: RequestContext, ref: string) {
    const { key, number } = parseRef('item', ref);
    const p = await projectByKey(this.db, ctx.workspaceId, key);
    const access = await accessFor(this.db, ctx.workspaceId, ctx.userId, p.key);
    if (!access?.permissions.includes('browse')) throw new NotFoundException(`project ${key} not found`);
    const { rows } = await this.db.query(
      `SELECT c.number, c.title, c.type, c.status,
         (SELECT ws.name FROM workflow_states ws WHERE ws.id = c.state_id) AS state,
         (SELECT u.name FROM users u WHERE u.id = c.assignee_id) AS assignee,
         ${day('c.start_date')} AS start_date, ${day('c.due_date')} AS due_date,
         ${day('s.starts_on')} AS sprint_start, ${day('s.ends_on')} AS sprint_end, s.name AS sprint
       FROM work_items e JOIN work_items c ON c.parent_id = e.id
       LEFT JOIN sprints s ON s.id = c.sprint_id
       WHERE e.project_id = $1 AND e.number = $2
       ORDER BY c.status = 'done', coalesce(c.rank, c.number * 1024), c.number
       LIMIT 500`,
      [p.id, number],
    );
    return rows.map((c) => ({
      ref: formatRef('item', p.key, c.number),
      title: c.title,
      type: c.type,
      status: c.status,
      state: c.state,
      assignee: c.assignee,
      sprint: c.sprint,
      ...childSpan(c),
    }));
  }
}
