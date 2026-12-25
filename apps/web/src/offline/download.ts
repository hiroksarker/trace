import type { Api, DocNode, MyWorkItem, RunSummary, WorkItem } from '../api';
import * as offline from './client';

/**
 * Brings a project to this device while the person works, so pages they haven't opened yet are there without a
 * connection too. It asks for a few things at a time, and only for tickets and pages that changed since the last time.
 */

const TICKETS = 300;
const PAGES = 200;
const RUNS = 5;
const TESTS = 150;
const AGAIN = 30 * 60_000;

const wanted = () => localStorage.getItem('trace.keepOffline') !== 'off';
export const keepsProjects = wanted;
export const setKeepsProjects = (on: boolean) => localStorage.setItem('trace.keepOffline', on ? 'on' : 'off');
/** When this project was last brought here, or null. */
export const broughtAt = (workspace: string, key: string): number | null => Number(localStorage.getItem(`trace.brought.${workspace}.${key}`)) || null;

/** Runs jobs two at a time, and stops when the connection goes or the person moves on. */
async function some(jobs: (() => Promise<unknown>)[], stopped: () => boolean) {
  const next = jobs[Symbol.iterator]();
  const work = async () => {
    for (const job of next) {
      if (stopped() || !offline.getState().online) return;
      await job().catch(() => undefined);
    }
  };
  await Promise.all([work(), work()]);
}

export async function bring(api: Api, who: offline.Who, key: string, stopped: () => boolean): Promise<void> {
  const last = broughtAt(who.workspace, key);
  const saving = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
  if (!wanted() || saving || !who.account || (last && Date.now() - last < AGAIN)) return;
  const changed = async (path: string, updatedAt: string | undefined) => {
    const have = await offline.kept(who, path);
    return !have || !updatedAt || have.updated_at !== updatedAt;
  };
  let all: WorkItem[] = [];
  let mine: MyWorkItem[] = [];
  let pages: DocNode[] = [];
  let runs: RunSummary[] = [];
  await some([
    () => api.items(key).then((x) => (all = x)),
    () => api.myWork().then((x) => (mine = x)),
    () => api.docTree(key).then((x) => (pages = x)),
    () => api.runs(key).then((x) => (runs = x)),
    ...[
      api.home, api.projects, api.members, api.savedQueries, api.linkTypes, api.notifications, api.unreadNotifications, api.docTemplates, api.aiSettings, api.featureSwitches,
      ...(['worked', 'viewed', 'assigned', 'starred'] as const).map((tab) => () => api.homeItems(tab)),
      () => api.dashboards().then((ds) => Promise.all(ds.slice(0, 5).map((d) => api.customDashboard(d.id)))),
    ].map((read) => () => read()),
    ...[
      api.project, api.workflow, api.components, api.boards, api.wip, api.issueTypes, api.fields, api.createForms, api.checklists, api.workSettings,
      (k: string) => api.backlog(k), (k: string) => api.caseList(k), api.features, api.sharedSteps, api.caseRules, api.docHome, api.docRecent, api.resultStatuses, api.testOverview, api.releases,
      (k: string) => api.testRuns(k).then((r) => Promise.all(r.plans.slice(0, 5).map((p) => api.plan(p.ref)))), api.milestones, (k: string) => api.todo(k), (k: string) => api.roadmap([k]),
      (k: string) => api.dashboard(k), api.sprintHistory, (k: string) => api.sprintReports(k), (k: string) => api.flow(k, 30), api.projectPlan, api.planDrafts, api.planRecords, api.budget,
      api.recentDesigns, api.testReports, api.aiEvals, api.caseReview, (k: string) => api.charters(k), (k: string) => api.docSpace(k, 'own'), api.confluenceLinks,
      (k: string) => api.releases(k).then((rs) => Promise.all(rs.filter((r) => r.status !== 'released').slice(0, 5).map((r) => api.testPlan(k, r.id)))),
      (k: string) => api.boardItems(k), (k: string) => api.boardItems(k, true),
      (k: string) => api.boards(k).then((bs) => Promise.all(bs.filter((b) => b.query).map((b) => api.board(k, b.id)))),
    ].map((read) => () => (read as (k: string) => Promise<unknown>)(key)),
  ], stopped);

  // The tickets people work on first: their own, then open ones, newest first.
  const own = new Set(mine.map((i) => i.ref));
  const rank = (i: WorkItem) => (own.has(i.ref) ? 0 : i.status === 'done' ? 2 : 1);
  const tickets = [...all].sort((a, b) => rank(a) - rank(b) || (b.updated_at ?? '').localeCompare(a.updated_at ?? '')).slice(0, TICKETS);
  let tests = TESTS;
  await some([
    ...tickets.map((i) => async () => {
      if (await changed(`/items/${i.ref}`, i.updated_at)) await Promise.all([api.item(i.ref), api.activity(i.ref), api.itemTransitions(i.ref)]);
    }),
    ...pages.filter((p) => p.space == null).slice(0, PAGES).map((p) => async () => {
      if (await changed(`/projects/${key}/docs/${p.number}`, p.updated_at)) await Promise.all([api.doc(key, p.number), api.docComments(key, p.number)]);
    }),
    ...runs.slice(0, RUNS).map((r) => async () => {
      const run = await api.run(r.ref);
      if (run.closed) return;
      for (const t of run.results) {
        if (tests-- <= 0 || stopped()) return;
        if (!(await offline.kept(who, `/runs/${r.ref}/tests/${t.caseRef}`))) await api.runTest(r.ref, t.caseRef);
      }
    }),
  ], stopped);
  if (!stopped() && offline.getState().online) localStorage.setItem(`trace.brought.${who.workspace}.${key}`, String(Date.now()));
}
