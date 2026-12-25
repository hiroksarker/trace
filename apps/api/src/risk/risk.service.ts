import { Injectable, NotFoundException } from '@nestjs/common';
import { AiService } from '../ai/ai.service.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { rankTests } from '../picks/score.js';
import { projectByKey } from '../projects/projects.service.js';
import { ReleasesService } from '../releases/releases.controller.js';
import { TriageService } from '../triage/triage.service.js';
import {
  applyBrief,
  BRIEF_SYSTEM,
  BriefSchema,
  briefMarkdown,
  buildBriefPrompt,
  rulesBrief,
  type Brief,
  type ReleaseEvidence,
} from './brief.js';

const dirOf = (path: string) => {
  const parts = path.split('/');
  return parts.length > 1 ? parts.slice(0, -1).join('/') : '(root)';
};

@Injectable()
export class RiskService {
  constructor(
    private readonly db: DbService,
    private readonly releases: ReleasesService,
    private readonly triage: TriageService,
    private readonly ai: AiService,
  ) {}

  /**
   * Where tests are missing: acceptance criteria with no test, stories with
   * no criteria, recently changed code no test relates to, and tests that
   * have not run for 30 days.
   */
  async gaps(ctx: RequestContext, key: string, releaseId?: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const scope = releaseId ? 'AND w.release_id = $2' : "AND w.status <> 'done'";
    const params = releaseId ? [project.id, releaseId] : [project.id];

    const [{ rows: uncovered }, { rows: noCriteria }, { rows: stale }, { rows: caseRows }, { rows: changed }] =
      await Promise.all([
        this.db.query(
          `SELECT w.number, w.title, w.status, c.id, c.text FROM work_items w
           JOIN acceptance_criteria c ON c.work_item_id = w.id
           WHERE w.project_id = $1 AND w.type = 'story' ${scope}
             AND NOT EXISTS (SELECT 1 FROM criterion_coverage cc WHERE cc.criterion_id = c.id)
           ORDER BY w.number, c.position`,
          params,
        ),
        this.db.query(
          `SELECT w.number, w.title, w.status FROM work_items w
           WHERE w.project_id = $1 AND w.type = 'story' ${scope}
             AND NOT EXISTS (SELECT 1 FROM acceptance_criteria c WHERE c.work_item_id = w.id)
           ORDER BY w.number`,
          params,
        ),
        this.db.query(
          `SELECT t.number, t.title, max(r.recorded_at) FILTER (WHERE r.status <> 'untested') AS last_run
           FROM test_cases t LEFT JOIN test_results r ON r.test_case_id = t.id
           WHERE t.project_id = $1 AND t.deleted_at IS NULL GROUP BY t.id
           HAVING coalesce(max(r.recorded_at) FILTER (WHERE r.status <> 'untested'), 'epoch') < now() - interval '30 days'
           ORDER BY t.number LIMIT 100`,
          [project.id],
        ),
        this.db.query('SELECT id, number, title, automation_key FROM test_cases WHERE project_id = $1 AND deleted_at IS NULL', [project.id]),
        // Files changed in the last 30 days by commits this project knows about.
        this.db.query(
          `SELECT f.path, count(DISTINCT f.sha)::int AS commits FROM commit_files f
           WHERE f.workspace_id = $1 AND f.recorded_at > now() - interval '30 days' AND (
             f.sha IN (SELECT lower(l.external_id) FROM item_links l JOIN work_items w ON w.id = l.work_item_id
                       WHERE l.kind = 'commit' AND w.project_id = $2)
             OR f.sha IN (SELECT lower(commit_sha) FROM test_runs WHERE project_id = $2 AND commit_sha IS NOT NULL))
           GROUP BY f.path ORDER BY commits DESC, f.path LIMIT 500`,
          [ctx.workspaceId, project.id],
        ),
      ]);

    type Gap = { ref: string; title: string; status: string; criteria: { id: string; text: string }[] };
    const stories = new Map<number, Gap>();
    for (const u of uncovered) {
      const s: Gap = stories.get(u.number) ?? { ref: formatRef('item', project.key, u.number), title: u.title, status: u.status, criteria: [] };
      s.criteria.push({ id: u.id, text: u.text });
      stories.set(u.number, s);
    }

    // Changed files that no test matches by its file or its words.
    const cases = caseRows.map((c) => ({ id: c.id, ref: '', title: c.title, automationKey: c.automation_key, stories: [] }));
    const empty = { coChanged: new Map(), failedAfter: new Map(), recentlyFailing: new Set<string>() };
    const unmatched = new Set(rankTests(changed.map((c) => c.path), cases, empty, 1).unmatchedFiles);
    const areas = new Map<string, { area: string; files: string[]; commits: number }>();
    for (const c of changed) {
      if (!unmatched.has(c.path) || /(^|\/)(docs?|\.github)\/|\.(md|txt|lock|json|ya?ml)$/i.test(c.path)) continue;
      const a = areas.get(dirOf(c.path)) ?? { area: dirOf(c.path), files: [], commits: 0 };
      a.files.push(c.path);
      a.commits += c.commits;
      areas.set(a.area, a);
    }

    return {
      project: project.key,
      releaseId: releaseId ?? null,
      uncoveredStories: [...stories.values()],
      storiesWithoutCriteria: noCriteria.map((s) => ({ ref: formatRef('item', project.key, s.number), title: s.title, status: s.status })),
      untestedCode: [...areas.values()].sort((a, b) => b.commits - a.commits).slice(0, 20),
      staleTests: stale.map((t) => ({ ref: formatRef('case', project.key, t.number), title: t.title, lastRun: t.last_run })),
    };
  }

  private async evidence(ctx: RequestContext, releaseId: string): Promise<ReleaseEvidence> {
    const readiness = await this.releases.readiness(ctx, releaseId);
    const rel = readiness.release as { id: string; name: string; target_date: Date | null; project_key: string };
    const key = rel.project_key;

    const [{ rows: bugs }, gaps, { rows: failing }, { rows: flips }, { rows: runs }] = await Promise.all([
      this.db.query(
        `SELECT number, title, severity, status FROM work_items
         WHERE release_id = $1 AND type = 'bug' AND status <> 'done'
         ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'major' THEN 1 ELSE 2 END, number`,
        [releaseId],
      ),
      this.gaps(ctx, key, releaseId),
      // Latest decided result of each test covering the release's stories.
      this.db.query(
        `SELECT * FROM (
           SELECT DISTINCT ON (t.id) t.number, t.title, r.status, r.message,
             (SELECT w2.number FROM criterion_coverage cc2 JOIN acceptance_criteria c2 ON c2.id = cc2.criterion_id
                JOIN work_items w2 ON w2.id = c2.work_item_id WHERE cc2.test_case_id = t.id AND w2.release_id = $1
                ORDER BY w2.number LIMIT 1) AS story
           FROM test_results r JOIN test_runs run ON run.id = r.run_id JOIN test_cases t ON t.id = r.test_case_id
           WHERE run.release_id = $1 AND r.status IN ('passed', 'failed')
             AND t.id IN (SELECT cc.test_case_id FROM criterion_coverage cc JOIN acceptance_criteria c ON c.id = cc.criterion_id
                          JOIN work_items w ON w.id = c.work_item_id WHERE w.release_id = $1)
           ORDER BY t.id, r.recorded_at DESC) x
         WHERE status = 'failed' ORDER BY number`,
        [releaseId],
      ),
      this.db.query(
        `SELECT number, title, count(*) FILTER (WHERE prev IS NOT NULL AND prev <> status)::int AS flips FROM (
           SELECT t.number, t.title, r.status, lag(r.status) OVER (PARTITION BY t.id ORDER BY run.created_at) AS prev
           FROM test_results r JOIN test_runs run ON run.id = r.run_id JOIN test_cases t ON t.id = r.test_case_id
           WHERE run.release_id = $1 AND r.status IN ('passed', 'failed')) s
         GROUP BY number, title HAVING count(*) FILTER (WHERE prev IS NOT NULL AND prev <> status) >= 3
         ORDER BY flips DESC LIMIT 10`,
        [releaseId],
      ),
      this.db.query(
        `SELECT tr.number, tr.name,
           count(r.id) FILTER (WHERE r.status = 'passed')::int AS passed,
           count(r.id) FILTER (WHERE r.status = 'failed')::int AS failed,
           t.report AS triage
         FROM test_runs tr LEFT JOIN test_results r ON r.run_id = tr.id LEFT JOIN run_triage t ON t.run_id = tr.id
         WHERE tr.release_id = $1 GROUP BY tr.id, t.report ORDER BY tr.created_at DESC LIMIT 1`,
        [releaseId],
      ),
    ]);

    const run = runs[0];
    let triage: string | null = null;
    const causeOf = new Map<string, string>();
    if (run?.triage) {
      const groups = run.triage.groups as { cause: string; results: { caseRef: string }[] }[];
      const counts = new Map<string, number>();
      for (const g of groups) {
        counts.set(g.cause, (counts.get(g.cause) ?? 0) + g.results.length);
        for (const res of g.results) causeOf.set(res.caseRef, g.cause);
      }
      triage = run.triage.summary ?? [...counts].map(([c, n]) => `${n} ${c.replace('_', ' ')}`).join(', ');
    }
    return {
      release: { name: rel.name, targetDate: rel.target_date ? new Date(rel.target_date).toISOString().slice(0, 10) : null, projectKey: key },
      readiness: { ...readiness, inputs: readiness.inputs },
      openBugs: bugs.map((b) => ({ ref: formatRef('item', key, b.number), title: b.title, severity: b.severity ?? 'major', status: b.status })),
      uncovered: gaps.uncoveredStories.flatMap((s) => s.criteria.map((c) => ({ storyRef: s.ref, story: s.title, criterion: c.text }))),
      failing: failing.map((f) => {
        const caseRef = formatRef('case', key, f.number);
        return { caseRef, title: f.title, message: f.message, storyRef: f.story ? formatRef('item', key, f.story) : null, cause: causeOf.get(caseRef) };
      }),
      flaky: flips.map((f) => ({ caseRef: formatRef('case', key, f.number), title: f.title, flips: f.flips })),
      latestRun: run ? { ref: formatRef('run', key, run.number), name: run.name, passed: run.passed, failed: run.failed, triage } : null,
    };
  }

  /** Writes the go or no-go brief. Rules decide the verdict; with `useAi` the model writes the words. */
  async writeBrief(ctx: RequestContext, releaseId: string, useAi: boolean) {
    const ev = await this.evidence(ctx, releaseId);
    let brief: Brief = rulesBrief(ev);
    let model: string | null = null;
    if (useAi) {
      const answer = await this.ai.ask(ctx, {
        feature: 'release_brief',
        projectKey: ev.release.projectKey,
        schema: BriefSchema,
        system: BRIEF_SYSTEM,
        prompt: buildBriefPrompt(ev),
        task: 'write this release brief',
      });
      const known = new Set([...ev.openBugs.map((b) => b.ref), ...ev.failing.map((f) => f.caseRef), ...ev.uncovered.map((u) => u.storyRef)]);
      brief = applyBrief(brief, answer.output, known);
      model = answer.model;
    }
    const { rows } = await this.db.query(
      `INSERT INTO release_briefs (release_id, brief, model, created_by) VALUES ($1, $2, $3, $4) RETURNING created_at`,
      [releaseId, brief, model, ctx.actor],
    );
    const { rows: rel } = await this.db.query('SELECT project_id FROM releases WHERE id = $1', [releaseId]);
    await recordHistory(this.db, {
      projectId: rel[0].project_id, entityType: 'release', entityId: releaseId, actor: ctx.actor,
      action: 'brief_written', changes: { verdict: brief.verdict, score: brief.score, model },
    });
    return this.present(ev.release.name, brief, model, ctx.actor, rows[0].created_at);
  }

  async latestBrief(ctx: RequestContext, releaseId: string) {
    const { rows } = await this.db.query(
      `SELECT b.brief, b.model, b.created_by, b.created_at, r.name FROM release_briefs b
       JOIN releases r ON r.id = b.release_id JOIN projects p ON p.id = r.project_id
       WHERE b.release_id = $1 AND p.workspace_id = $2 ORDER BY b.created_at DESC LIMIT 1`,
      [releaseId, ctx.workspaceId],
    );
    if (!rows[0]) throw new NotFoundException('no brief written for this release yet');
    return this.present(rows[0].name, rows[0].brief, rows[0].model, rows[0].created_by, rows[0].created_at);
  }

  private present(name: string, brief: Brief, model: string | null, by: string, at: Date) {
    return { release: name, ...brief, model, writtenBy: by, writtenAt: at, markdown: briefMarkdown(name, brief) };
  }
}
