import { Injectable } from '@nestjs/common';
import { formatRef } from '../common/refs.js';
import { DbService } from '../db/db.service.js';
import { changeSource, codeSource, flowSource, inTurn, type KnownTest, testsNear, testSource, topics } from './context.js';
import type { RequirementSource } from './requirements.js';
import type { ReadPage } from './versions.js';

const WIKI_PAGES = 4;
/** Pages of code, over all repositories. */
const CODE_PAGES = 12;
/** Apps whose flow is read, the newest walks first. */
const APPS = 5;

/** What was looked through before generating, and whether anything about the story was there. */
export interface Checked { kind: 'wiki' | 'code' | 'flow' | 'tests'; state: 'found' | 'nothing' | 'not_set_up'; count: number; /** The repositories or apps it was found in. */ from?: string[] }

/**
 * Reads what a project already knows about a story: its wiki, its code, how the app flows today and its tests.
 * The tables of test automation are read by SQL because that feature can be left out.
 */
@Injectable()
export class ProjectFacts {
  constructor(private readonly db: DbService) {}

  async about(project: { id: string; key: string; workspace_id: string }, itemId: string, text: string) {
    const story = topics(text);
    const [wiki, code, flow, tests] = await Promise.all([
      this.wiki(project.id, itemId, story), this.code(project, itemId, story), this.flow(project.id, story), this.tests(project, itemId, story),
    ]);
    const state = (found: RequirementSource[], any: boolean): Checked['state'] => (found.length ? 'found' : any ? 'nothing' : 'not_set_up');
    const checked: Checked[] = [
      { kind: 'wiki', state: state(wiki.sources, wiki.any), count: wiki.sources.length },
      { kind: 'code', state: state(code.sources, code.any), count: code.sources.length, from: code.from },
      { kind: 'flow', state: state(flow.sources, flow.any), count: flow.pages, from: flow.from },
      { kind: 'tests', state: state(testSource(tests.near), tests.any), count: tests.near.length },
    ];
    return {
      sources: [...wiki.sources, ...code.sources, ...flow.sources, ...testSource(tests.near)] as RequirementSource[],
      checked, wiki: wiki.read, tests: tests.near,
    };
  }

  /** The pages that mention the story, then the ones that speak of the same things. */
  private async wiki(projectId: string, itemId: string, story: Set<string>) {
    const { rows } = await this.db.query<{ number: number; title: string; body: string; status: string; version: number; total: number }>(
      `WITH q AS (SELECT CASE WHEN $3 = '' THEN NULL ELSE websearch_to_tsquery('english', $3) || websearch_to_tsquery('simple', $3) END AS q)
       SELECT d.number, d.title, d.body, d.status, d.version, (SELECT count(*)::int FROM doc_pages WHERE project_id = $1) AS total
       FROM doc_pages d CROSS JOIN q
       LEFT JOIN LATERAL (SELECT true AS linked FROM doc_refs r WHERE r.page_id = d.id AND r.work_item_id = $2 LIMIT 1) l ON true
       WHERE d.project_id = $1 AND d.body <> '' AND (l.linked OR d.search @@ q.q)
       ORDER BY l.linked NULLS LAST, ts_rank(d.search, q.q) DESC, d.number LIMIT ${WIKI_PAGES}`,
      [projectId, itemId, [...story].slice(0, 20).join(' or ')],
    );
    const any = rows.length > 0 || (await this.db.query('SELECT 1 FROM doc_pages WHERE project_id = $1 LIMIT 1', [projectId])).rows.length > 0;
    const ref = (n: number) => `#${n}`;
    return {
      any,
      read: rows.map((r): ReadPage => ({ ref: ref(r.number), label: r.title, version: r.version })),
      sources: rows.map((r): RequirementSource => ({ kind: 'wiki', label: `${r.title}${r.status === 'verified' ? '' : ' (not verified)'}`, ref: ref(r.number), text: r.body })),
    };
  }

  /** The page versions now, to tell whether one changed after a version was made from it. */
  async pageVersions(projectId: string, read: ReadPage[] = []): Promise<Map<string, number>> {
    if (!read.length) return new Map();
    const { rows } = await this.db.query<{ number: number; version: number }>(
      'SELECT number, version FROM doc_pages WHERE project_id = $1 AND number = ANY($2)', [projectId, read.map((p) => Number(p.ref.slice(1)))]);
    return new Map(rows.map((r) => [`#${r.number}`, r.version]));
  }

  private async code(project: { id: string; workspace_id: string }, itemId: string, story: Set<string>) {
    const [{ rows: maps }, { rows: links }, { rows: files }] = await Promise.all([
      this.db.query<{ name: string; map: unknown }>(
        `SELECT DISTINCT ON (c.name) c.name, l.map FROM code_plans l JOIN code_projects c ON c.id = l.code_project_id
         WHERE c.project_id = $1 AND l.map IS NOT NULL ORDER BY c.name, l.read_at DESC NULLS LAST`, [project.id]),
      this.db.query<{ kind: string; title: string; state: string; repo: string }>(
        'SELECT kind, title, state, repo FROM item_links WHERE work_item_id = $1 ORDER BY updated_at DESC LIMIT 20', [itemId]),
      this.db.query<{ path: string }>(
        `SELECT DISTINCT f.path FROM item_links l JOIN commit_files f ON f.workspace_id = $2 AND f.sha = l.external_id
         WHERE l.work_item_id = $1 AND l.kind = 'commit' ORDER BY f.path LIMIT 60`, [itemId, project.workspace_id]),
    ]);
    const pages = maps.map((m) => ({ name: m.name, found: codeSource(m.map, m.name, story) })).filter((m) => m.found.length);
    return {
      any: maps.length > 0 || links.length > 0,
      sources: [...changeSource(links, files.map((f) => f.path)), ...inTurn(pages.map((m) => m.found), CODE_PAGES)],
      from: [...new Set([...links.map((l) => l.repo.split('/').at(-1)!), ...pages.map((m) => m.name)])],
    };
  }

  private async flow(projectId: string, story: Set<string>) {
    const { rows } = await this.db.query<{ base_url: string; pages: unknown[] }>(
      `SELECT base_url, pages FROM (
         SELECT DISTINCT ON (base_url) base_url, pages, finished_at FROM app_explorations
         WHERE project_id = $1 AND status = 'done' AND jsonb_array_length(pages) > 0 ORDER BY base_url, finished_at DESC NULLS LAST) x
       ORDER BY finished_at DESC NULLS LAST LIMIT ${APPS}`, [projectId]);
    const apps = rows.map((r) => {
      const app = r.base_url.replace(/^https?:\/\//, '').replace(/\/$/, '');
      return { app, ...flowSource(r.pages, app, story) };
    }).filter((a) => a.pages);
    return { any: rows.length > 0, pages: apps.reduce((n, a) => n + a.pages, 0), sources: apps.flatMap((a) => a.sources), from: apps.map((a) => a.app) };
  }

  private async tests(project: { id: string; key: string }, itemId: string, story: Set<string>) {
    const { rows } = await this.db.query<{ number: number; title: string; feature: string; criteria: number[]; own: boolean }>(
      `WITH own AS (
         SELECT cc.test_case_id AS id, c.place FROM criterion_coverage cc
         JOIN (SELECT id, row_number() OVER (ORDER BY position)::int AS place FROM acceptance_criteria WHERE work_item_id = $2) c ON c.id = cc.criterion_id
         UNION ALL SELECT result_id, NULL FROM ai_drafts WHERE work_item_id = $2 AND result_id IS NOT NULL
       )
       SELECT t.number, t.title, t.feature, EXISTS (SELECT 1 FROM own WHERE own.id = t.id) AS own,
              ARRAY(SELECT DISTINCT place FROM own WHERE own.id = t.id AND place IS NOT NULL ORDER BY place) AS criteria
       FROM test_cases t WHERE t.project_id = $1 AND t.deleted_at IS NULL ORDER BY t.number DESC LIMIT 5000`, [project.id, itemId]);
    const near = testsNear(story, rows.map((r): KnownTest & { number: number } => ({
      number: r.number, ref: formatRef('case', project.key, r.number), title: r.title, feature: r.feature, steps: [], own: r.own, status: null, criteria: r.criteria })));
    if (!near.length) return { any: rows.length > 0, near };
    // Steps and results only for the ones that are read.
    const { rows: more } = await this.db.query<{ number: number; steps: KnownTest['steps']; status: string | null }>(
      `SELECT t.number, t.steps, (SELECT r.status FROM test_results r JOIN test_runs u ON u.id = r.run_id
         WHERE r.test_case_id = t.id AND r.status <> 'untested' ORDER BY u.created_at DESC LIMIT 1) AS status
       FROM test_cases t WHERE t.project_id = $1 AND t.number = ANY($2)`, [project.id, near.map((t) => t.number)]);
    const detail = new Map(more.map((m) => [m.number, m]));
    return { any: true, near: near.map((t) => ({ ...t, steps: detail.get(t.number)?.steps ?? [], status: detail.get(t.number)?.status ?? null })) };
  }
}
