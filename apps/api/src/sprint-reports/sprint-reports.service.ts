import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { formatRef } from '../common/refs.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import type { ScopeItem, SprintReport } from '../projects/sprints.js';
import { BASE, SearchService } from '../query/search.service.js';
import {
  type Entry, kindOf, type Outcome, type ReportItem, type ReportSettings, type SprintInfo, type SprintReportData, sprintsBefore,
  sprintToPlanFrom, sprintToShow, sprintTotals, teamReport, type TeamReport, withDefaults,
} from './report.js';
import type { ReportSettingsDto, SprintTeamDto, TeamDto } from './sprint-reports.dto.js';

export const MAX_TEAMS = 30;
/** Velocity bars on the page. */
const HISTORY = 6;
/** Stands in for a person when checking that a filter doesn't depend on who reads it. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

export interface Team {
  id: string;
  name: string;
  matchBy: 'assignee' | 'qa';
  query: string;
  capacity: number | null;
  setAside: boolean;
  members: { id: string; name: string }[];
}

/** An item in one sprint, with what decides its team. */
interface Fact extends Entry {
  itemId: string;
  qaId: string | null;
}

const TEAMS = `SELECT t.id, t.name, t.match_by AS "matchBy", t.query, t.capacity::float AS capacity, t.set_aside AS "setAside",
    COALESCE((SELECT json_agg(json_build_object('id', u.id, 'name', u.name) ORDER BY u.name)
              FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = t.id), '[]') AS members
  FROM teams t WHERE t.project_id = $1`;

/**
 * Sprint reports that write themselves: per team, the velocity, what the last sprint left over, capacity
 * and the plan. A report is worked out from the tickets each time until its sprint closes, then kept.
 */
@Injectable()
export class SprintReportsService {
  private readonly log = new Logger('SprintReports');

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly search: SearchService,
  ) {}

  // ---- teams ----

  async teams(ctx: RequestContext, key: string): Promise<Team[]> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return this.teamRows(this.db, project.id);
  }

  private async teamRows(db: Queryable, projectId: string): Promise<Team[]> {
    return (await db.query(`${TEAMS} ORDER BY t.position, t.created_at`, [projectId])).rows;
  }

  async createTeam(ctx: RequestContext, key: string, dto: TeamDto): Promise<Team> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (!dto.name?.trim()) throw new BadRequestException('give the team a name');
    const id = await this.saveTeam(ctx, project, null, dto);
    return (await this.teamRows(this.db, project.id)).find((t) => t.id === id)!;
  }

  async updateTeam(ctx: RequestContext, key: string, id: string, dto: TeamDto): Promise<Team> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (dto.name !== undefined && !dto.name.trim()) throw new BadRequestException('give the team a name');
    await this.saveTeam(ctx, project, id, dto);
    return (await this.teamRows(this.db, project.id)).find((t) => t.id === id)!;
  }

  private async saveTeam(ctx: RequestContext, project: ProjectRow, id: string | null, dto: TeamDto): Promise<string> {
    if (dto.query) await this.checkFilter(ctx, project, dto.query, "the team's filter");
    try {
      return await this.db.tx(async (tx) => {
        await tx.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [project.id]);
        let team = id;
        if (!team) {
          const { rows } = await tx.query('SELECT count(*)::int AS n, COALESCE(max(position) + 1, 0) AS next FROM teams WHERE project_id = $1', [project.id]);
          if (rows[0].n >= MAX_TEAMS) throw new BadRequestException(`a project has at most ${MAX_TEAMS} teams`);
          team = (await tx.query(
            'INSERT INTO teams (project_id, name, position, created_by) VALUES ($1, $2, $3, $4) RETURNING id',
            [project.id, dto.name!.trim(), rows[0].next, ctx.actor],
          )).rows[0].id as string;
        }
        const { rowCount } = await tx.query(
          `UPDATE teams SET name = COALESCE($3, name), match_by = COALESCE($4, match_by), query = COALESCE($5, query),
             capacity = CASE WHEN $6 THEN $7::numeric ELSE capacity END, set_aside = COALESCE($8, set_aside)
           WHERE id = $1 AND project_id = $2`,
          [team, project.id, dto.name?.trim() ?? null, dto.matchBy ?? null, dto.query?.trim() ?? null, dto.capacity !== undefined, dto.capacity ?? null, dto.setAside ?? null],
        );
        if (!rowCount) throw new NotFoundException('team not found');
        if (dto.members) {
          const members = [...new Set(dto.members)];
          const { rows } = await tx.query('SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::uuid[])', [ctx.workspaceId, members]);
          if (rows.length !== members.length) throw new BadRequestException('everyone on a team has to be a member of this workspace');
          await tx.query('DELETE FROM team_members WHERE team_id = $1', [team]);
          await tx.query('INSERT INTO team_members (team_id, user_id) SELECT $1, unnest($2::uuid[])', [team, members]);
        }
        return team;
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictException(`${project.key} already has a team named "${dto.name?.trim()}"`);
      throw err;
    }
  }

  async removeTeam(ctx: RequestContext, key: string, id: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query('DELETE FROM teams WHERE id = $1 AND project_id = $2 RETURNING name', [id, project.id]);
    if (!rows[0]) throw new NotFoundException('team not found');
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'team.removed', target: project.key, details: { name: rows[0].name } });
    return { removed: rows[0].name };
  }

  /** Refuses a filter that doesn't parse, doesn't run, or means something else for each reader. */
  private async checkFilter(ctx: RequestContext, project: ProjectRow, query: string, what: string) {
    try {
      if (this.search.compile({ ...ctx, userId: NOBODY }, query).params.includes(NOBODY)) {
        throw new BadRequestException('"me" would give everyone a different report; name the person by email instead');
      }
      await this.matching(this.db, ctx, project.id, query, []);
    } catch (err) {
      if (err instanceof BadRequestException) {
        const body = err.getResponse() as { message: string; position?: number };
        throw new BadRequestException({ ...body, message: `${what}: ${body.message}` });
      }
      throw err;
    }
  }

  /** Which of these items a TQL query matches. */
  private async matching(db: Queryable, ctx: RequestContext, projectId: string, query: string, itemIds: string[]): Promise<Set<string>> {
    const q = this.search.compile(ctx, query);
    const at = q.params.length + 2;
    const { rows } = await db.query(
      `SELECT w.id ${BASE} AND w.project_id = $${at} AND w.id = ANY($${at + 1}::uuid[]) AND (${q.where})`,
      [ctx.workspaceId, ...q.params, projectId, itemIds],
    );
    return new Set(rows.map((r) => r.id as string));
  }

  // ---- settings ----

  private async settings(db: Queryable, projectId: string): Promise<ReportSettings> {
    const { rows } = await db.query('SELECT sprint_report_settings AS s FROM projects WHERE id = $1', [projectId]);
    return withDefaults(rows[0]?.s);
  }

  async saveSettings(ctx: RequestContext, key: string, dto: ReportSettingsDto): Promise<ReportSettings> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    if (dto.bugQuery?.trim()) await this.checkFilter(ctx, project, dto.bugQuery, 'the production bug filter');
    const sent = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
    const next = withDefaults({ ...(await this.settings(this.db, project.id)), ...sent } as ReportSettings);
    await this.db.query('UPDATE projects SET sprint_report_settings = $2 WHERE id = $1', [project.id, JSON.stringify(next)]);
    return next;
  }

  // ---- reports ----

  private async sprints(db: Queryable, projectId: string): Promise<SprintInfo[]> {
    const { rows } = await db.query(
      `SELECT id, name, goal, goal_outcome AS "goalOutcome",
         -- Without a state (a CSV import), the dates say; without dates, it hasn't started.
         COALESCE(state, CASE WHEN current_date BETWEEN starts_on AND ends_on THEN 'active' WHEN ends_on < current_date THEN 'closed' ELSE 'future' END) AS state,
         to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(ends_on, 'YYYY-MM-DD') AS "endsOn", completed_at, created_at
       FROM sprints WHERE project_id = $1`,
      [projectId],
    );
    return rows.map(({ completed_at, created_at, ...s }) => ({ ...s, completedAt: completed_at?.toISOString() ?? null, createdAt: created_at.toISOString() }));
  }

  /** The report for one sprint, or for the running one, with what the page needs to show and change it. */
  async get(ctx: RequestContext, key: string, sprintId?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [sprints, teams, settings] = await Promise.all([
      this.sprints(this.db, project.id), this.teamRows(this.db, project.id), this.settings(this.db, project.id),
    ]);
    const sprint = sprintId ? sprints.find((s) => s.id === sprintId) : sprintToShow(sprints);
    if (sprintId && !sprint) throw new NotFoundException('sprint not found');
    const list = sprints
      .sort((a, b) => (b.startsOn ?? '9999').localeCompare(a.startsOn ?? '9999') || b.name.localeCompare(a.name, undefined, { numeric: true }))
      .map(({ id, name, state, startsOn, endsOn }) => ({ id, name, state, startsOn, endsOn }));
    if (!sprint) return { sprints: list, teams, settings, report: null, kept: null };
    const { rows: kept } = await this.db.query('SELECT data, created_at, created_by FROM sprint_reports WHERE sprint_id = $1', [sprint.id]);
    if (kept[0]) {
      const report = kept[0].data as SprintReportData;
      // Notes stay open after the sprint closes: that is when people know what to write.
      const { rows: notes } = await this.db.query('SELECT team_id, notes FROM sprint_team_plans WHERE sprint_id = $1', [sprint.id]);
      for (const t of report.teams) t.notes = notes.find((n) => n.team_id === t.teamId)?.notes ?? t.notes;
      return { sprints: list, teams, settings, report, kept: { at: kept[0].created_at as Date, by: kept[0].created_by as string } };
    }
    return { sprints: list, teams, settings, report: await this.build(this.db, ctx, project, sprint, sprints, teams, settings), kept: null };
  }

  /** Works a sprint's report out from its tickets. */
  private async build(
    db: Queryable, ctx: RequestContext, project: ProjectRow, sprint: SprintInfo, sprints: SprintInfo[], teams: Team[], settings: ReportSettings,
  ): Promise<SprintReportData> {
    const before = sprintsBefore(sprint, sprints).slice(-Math.max(HISTORY, settings.velocityWindow));
    const last = sprintToPlanFrom(sprint, sprints);
    const running = last?.state === 'active';
    const facts = await this.facts(db, ctx, project, [...before, ...(running ? [last] : []), sprint], sprints, settings);
    const { rows: keptRows } = await db.query('SELECT sprint_id, data FROM sprint_reports WHERE sprint_id = ANY($1::uuid[])', [before.map((s) => s.id)]);
    const kept = new Map(keptRows.map((r) => [r.sprint_id as string, r.data as SprintReportData]));
    const { rows: plans } = await db.query('SELECT team_id, capacity::float AS capacity, notes FROM sprint_team_plans WHERE sprint_id = $1', [sprint.id]);

    // Which teams each item counts for.
    const all = [...facts.values()].flat();
    const ids = [...new Set(all.map((f) => f.itemId))];
    const mine = new Map<string, (f: Fact) => boolean>();
    for (const t of teams) {
      const people = new Set(t.members.map((m) => m.id));
      const found = t.query ? await this.matching(db, ctx, project.id, t.query, ids) : new Set<string>();
      mine.set(t.id, (f) => found.has(f.itemId) || people.has((t.matchBy === 'qa' ? f.qaId : f.assignee?.id) ?? ''));
    }
    const teamsOf = (f: Fact) => teams.filter((t) => mine.get(t.id)!(f));
    const strip = ({ itemId: _i, qaId: _q, ...e }: Fact): Entry => e;

    const one = (id: string | null, name: string, belongs: (f: Fact) => boolean, team?: Team): TeamReport => {
      const of = (s: SprintInfo) => (facts.get(s.id) ?? []).filter(belongs).map(strip);
      const plan = plans.find((p) => p.team_id === id && id !== null);
      return teamReport({
        id, name, capacity: team?.capacity ?? null, setAside: team?.setAside ?? false, members: team?.members ?? [],
        plan: plan ? { capacity: plan.capacity, notes: plan.notes } : null,
        entries: of(sprint),
        last: last && { id: last.id, name: last.name, running, entries: kept.get(last.id)?.teams.find((t) => t.teamId === id)?.plan.items ?? of(last) },
        history: before.map((s) => {
          const was = kept.get(s.id)?.teams.find((t) => t.teamId === id);
          return { id: s.id, name: s.name, ...(was ? { committed: was.committed, completed: was.completed } : sprintTotals(of(s))) };
        }),
      }, settings, sprint.state);
    };

    const now = facts.get(sprint.id) ?? [];
    const reports = teams.map((t) => one(t.id, t.name, mine.get(t.id)!, t));
    const nobody = (f: Fact) => !teamsOf(f).length;
    if (!teams.length) reports.push(one(null, project.name, () => true));
    else if (now.some(nobody) || (last && facts.get(last.id)?.some(nobody))) reports.push(one(null, 'No team', nobody));
    const here = now.filter((f) => f.outcome !== 'removed');
    return {
      sprint, teams: reports,
      total: { ...sprintTotals(now), points: Math.round(here.reduce((n, f) => n + (f.points ?? 0), 0) * 10) / 10, items: here.length },
      shared: here.filter((f) => teamsOf(f).length > 1).map((f) => f.ref),
    };
  }

  /** The items of these sprints, subtasks left out as in every sprint total, with what became of each. */
  private async facts(
    db: Queryable, ctx: RequestContext, project: ProjectRow, of: SprintInfo[], sprints: SprintInfo[], settings: ReportSettings,
  ): Promise<Map<string, Fact[]>> {
    const { rows: scopes } = await db.query('SELECT id, start_scope, report FROM sprints WHERE id = ANY($1::uuid[])', [of.map((s) => s.id)]);
    const { rows } = await db.query(
      `SELECT si.sprint_id, si.left_at, w.id, w.number, w.title, w.type, w.status, w.priority, w.story_points::float AS points, w.qa_assignee_id,
         w.sprint_id AS now_in, w.created_at, to_char(w.due_date, 'YYYY-MM-DD') AS due,
         (SELECT ws.name FROM workflow_states ws WHERE ws.id = w.state_id) AS state,
         (w.status = 'done' OR w.state_id = ANY(COALESCE(p.sprint_done_states, '{}'::uuid[]))) AS done,
         CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name) END AS assignee,
         ARRAY(SELECT c.name FROM work_item_components wc JOIN components c ON c.id = wc.component_id WHERE wc.work_item_id = w.id ORDER BY lower(c.name)) AS components
       FROM sprint_items si
       JOIN work_items w ON w.id = si.work_item_id
       JOIN projects p ON p.id = w.project_id
       LEFT JOIN item_types t ON t.id = w.item_type_id
       LEFT JOIN users u ON u.id = w.assignee_id
       WHERE si.sprint_id = ANY($1::uuid[]) AND NOT COALESCE(t.subtask, false)
       ORDER BY COALESCE(w.rank, -w.number * 1024.0::float8)`,
      [of.map((s) => s.id)],
    );
    const ids = [...new Set(rows.map((r) => r.id as string))];
    const bugs = settings.bugQuery.trim() ? await this.matching(db, ctx, project.id, settings.bugQuery, ids) : new Set<string>();

    // Every finished sprint each item was carried out of, to see what comes back again and again.
    const byId = new Map(sprints.map((s) => [s.id, s]));
    const { rows: past } = await db.query('SELECT work_item_id, sprint_id, left_at FROM sprint_items WHERE work_item_id = ANY($1::uuid[])', [ids]);
    /** Taken out while the sprint ran, rather than carried over when it closed. */
    const removed = (s: SprintInfo, leftAt: Date | null) => !!leftAt && !(s.completedAt && leftAt.getTime() >= Date.parse(s.completedAt));
    const trail = new Map<string, SprintInfo[]>();
    for (const p of past) {
      const s = byId.get(p.sprint_id);
      if (!s || s.state !== 'closed' || removed(s, p.left_at)) continue;
      trail.set(p.work_item_id, [...(trail.get(p.work_item_id) ?? []), s]);
    }

    const out = new Map<string, Fact[]>(of.map((s) => [s.id, []]));
    for (const r of rows) {
      const s = byId.get(r.sprint_id)!;
      const ref = formatRef('item', project.key, r.number);
      const scope = scopes.find((x) => x.id === s.id);
      const start = (scope?.start_scope as ScopeItem[] | null)?.find((i) => i.ref === ref);
      const closing = scope?.report as SprintReport | null;
      const was = closing && (['completed', 'carried', 'removed'] as const).map((k) => [k, closing[k].find((i) => i.ref === ref)] as const).find(([, i]) => i);
      // A finished sprint's own record of the item beats what the item says today.
      const outcome: Outcome = was
        ? was[0] === 'completed' ? 'done' : was[0]
        : r.now_in === s.id ? (r.done ? 'done' : 'open')
          : removed(s, r.left_at) ? 'removed' : 'carried';
      // Before the start everything is the plan. Without a record of the start, what was created after it wasn't.
      const committed = s.state === 'future' ? true
        : scope?.start_scope ? !!start
          : !s.startsOn || (r.created_at as Date).toISOString().slice(0, 10) <= s.startsOn;
      const carriedTimes = sprintsBefore(s, trail.get(r.id) ?? []).length;
      const item: ReportItem = {
        ref, title: r.title, type: r.type, state: r.state, stage: r.status, points: was ? was[1]!.points : r.points, priority: r.priority,
        assignee: r.assignee, due: r.due, components: r.components,
      };
      out.get(s.id)!.push({
        ...item, itemId: r.id, qaId: r.qa_assignee_id, outcome, committed, carriedTimes,
        kind: kindOf({ committed, carriedTimes, productionBug: bugs.has(r.id) }),
      });
    }
    return out;
  }

  /** A team's capacity for one sprint, and its notes. */
  async planTeam(ctx: RequestContext, key: string, sprintId: string, teamId: string, dto: SprintTeamDto) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query(
      `SELECT s.name, EXISTS (SELECT 1 FROM sprint_reports r WHERE r.sprint_id = s.id) AS kept
       FROM sprints s JOIN teams t ON t.project_id = s.project_id WHERE s.id = $1 AND t.id = $2 AND s.project_id = $3`,
      [sprintId, teamId, project.id],
    );
    if (!rows[0]) throw new NotFoundException('sprint or team not found');
    if (rows[0].kept && dto.capacity !== undefined) {
      throw new BadRequestException(`${rows[0].name} is complete and its report is kept as it was, so its capacity can't change; notes still can`);
    }
    await this.db.query(
      `INSERT INTO sprint_team_plans (sprint_id, team_id, capacity, notes, updated_by) VALUES ($1, $2, $3, COALESCE($4, ''), $6)
       ON CONFLICT (sprint_id, team_id) DO UPDATE SET capacity = CASE WHEN $5 THEN EXCLUDED.capacity ELSE sprint_team_plans.capacity END,
         notes = COALESCE($4, sprint_team_plans.notes), updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [sprintId, teamId, dto.capacity ?? null, dto.notes?.trim() ?? null, dto.capacity !== undefined, ctx.actor],
    );
    return this.get(ctx, key, sprintId);
  }

  /** Works a finished sprint's report out again with today's teams and tickets, and keeps that instead. */
  async rebuild(ctx: RequestContext, key: string, sprintId: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const sprint = (await this.sprints(this.db, project.id)).find((s) => s.id === sprintId);
    if (!sprint) throw new NotFoundException('sprint not found');
    if (sprint.state !== 'closed') throw new BadRequestException(`${sprint.name} isn't complete, so its report is always up to date`);
    await this.keep(ctx, project, sprintId);
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'sprint_report.rebuilt', target: project.key, details: { sprint: sprint.name } });
    return this.get(ctx, key, sprintId);
  }

  private async keep(ctx: RequestContext, project: ProjectRow, sprintId: string) {
    const [sprints, teams, settings] = await Promise.all([
      this.sprints(this.db, project.id), this.teamRows(this.db, project.id), this.settings(this.db, project.id),
    ]);
    const sprint = sprints.find((s) => s.id === sprintId)!;
    const data = await this.build(this.db, ctx, project, sprint, sprints, teams, settings);
    await this.db.query(
      `INSERT INTO sprint_reports (sprint_id, data, created_by) VALUES ($1, $2, $3)
       ON CONFLICT (sprint_id) DO UPDATE SET data = EXCLUDED.data, created_by = EXCLUDED.created_by, created_at = now()`,
      [sprintId, JSON.stringify(data), ctx.actor],
    );
  }

  /**
   * Keeps the report of each sprint that has just closed. The sprint is already complete, so a failure
   * here is only logged: the report is still worked out when someone opens it, and can be rebuilt.
   */
  async keepClosed(ctx: RequestContext, key: string, sprintIds: string[]) {
    try {
      const project = await projectByKey(this.db, ctx.workspaceId, key);
      for (const id of sprintIds) await this.keep(ctx, project, id);
    } catch (err) {
      this.log.warn(`keeping sprint reports for ${key}: ${(err as Error).message}`);
    }
  }
}
