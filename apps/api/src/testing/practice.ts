import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Queryable } from '../db/db.service.js';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { formatRef, parseRef } from '../common/refs.js';
import { projectByKey } from '../projects/projects.service.js';
import { CHARTER_KINDS, duplicates, lintCase, owedChecks, rulesFor, suggestCharters, tierFor, type CaseText, type Tier } from './design.js';

/**
 * QA practice on top of test management: a review of the test cases against
 * the design rules, a test plan and a sign-off per milestone, and exploratory
 * charters. Everything here is computed from text by rules; nothing calls a model.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LATEST = (alias: string) => `coalesce((SELECT r.status FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
  WHERE r.test_case_id = ${alias}.id AND r.status <> 'untested'
  ORDER BY r.recorded_at DESC, tr.number DESC LIMIT 1), 'untested')`;

interface CaseRow extends CaseText {
  id: string;
  ref: string;
  feature: string;
  status: string;
}

async function loadCases(db: Queryable, projectId: string, key: string): Promise<CaseRow[]> {
  const { rows } = await db.query(
    `SELECT tc.id, tc.number, tc.title, tc.preconditions, tc.steps, tc.feature, ${LATEST('tc')} AS status
     FROM test_cases tc WHERE tc.project_id = $1 AND tc.deleted_at IS NULL ORDER BY tc.number`,
    [projectId],
  );
  return rows.map((r) => ({
    id: r.id, ref: formatRef('case', key, r.number), title: r.title, preconditions: r.preconditions,
    steps: Array.isArray(r.steps) ? r.steps : [], feature: r.feature, status: r.status,
  }));
}

interface ItemRow {
  id: string;
  ref: string;
  type: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  criteria: { id: string; text: string; cases: string[] }[];
  /** Cases mapped to the item itself or to its criteria. */
  cases: string[];
  openBugs: number;
  criticalBugs: number;
}

/** Stories, tasks and epics with their criteria and the cases linked to each, optionally only one milestone's. */
async function loadItems(db: Queryable, projectId: string, key: string, releaseId?: string): Promise<ItemRow[]> {
  const scope = releaseId
    ? `AND (w.release_id = $2 OR w.parent_id IN (SELECT id FROM work_items WHERE release_id = $2 AND type = 'epic'))`
    : `AND w.status <> 'done'`;
  const { rows } = await db.query(
    `SELECT w.id, w.number, w.type, w.title, w.description, w.status, w.priority,
       (SELECT coalesce(json_agg(json_build_object('id', c.id, 'text', c.text,
          'cases', (SELECT coalesce(json_agg(cc.test_case_id), '[]') FROM criterion_coverage cc WHERE cc.criterion_id = c.id))
          ORDER BY c.position), '[]') FROM acceptance_criteria c WHERE c.work_item_id = w.id) AS criteria,
       (SELECT coalesce(json_agg(ci.test_case_id), '[]') FROM case_items ci WHERE ci.work_item_id = w.id) AS mapped,
       (SELECT count(*)::int FROM work_items b WHERE b.parent_id = w.id AND b.type = 'bug' AND b.status <> 'done') AS open_bugs,
       (SELECT count(*)::int FROM work_items b WHERE b.parent_id = w.id AND b.type = 'bug' AND b.status <> 'done' AND b.severity = 'critical') AS critical_bugs
     FROM work_items w WHERE w.project_id = $1 AND w.type <> 'bug' ${scope}
     ORDER BY w.number`,
    releaseId ? [projectId, releaseId] : [projectId],
  );
  return rows.map((r) => {
    const criteria = (r.criteria as { id: string; text: string; cases: string[] }[]) ?? [];
    return {
      id: r.id, ref: formatRef('item', key, r.number), type: r.type, title: r.title, description: r.description ?? '',
      status: r.status, priority: r.priority, criteria,
      cases: [...new Set([...(r.mapped as string[]), ...criteria.flatMap((c) => c.cases)])],
      openBugs: r.open_bugs, criticalBugs: r.critical_bugs,
    };
  });
}

const itemText = (i: ItemRow) => [i.title, i.description, ...i.criteria.map((c) => c.text)].join('\n');
const riskOf = (i: ItemRow) => tierFor(itemText(i), { priority: i.priority, openBugs: i.openBugs, criticalBugs: i.criticalBugs });

/** The checks each criterion's wording owes, and whether a linked case makes them. */
function owedFor(item: ItemRow, byId: Map<string, CaseRow>) {
  const all = item.cases.map((id) => byId.get(id)).filter((c): c is CaseRow => !!c);
  return item.criteria
    .map((c) => {
      // A criterion's own cases first; the story's other cases count too, as they test the same thing.
      const own = c.cases.map((id) => byId.get(id)).filter((x): x is CaseRow => !!x);
      return { criterion: c.text, checks: owedChecks(c.text, [...own, ...all.filter((x) => !own.includes(x))]) };
    })
    .filter((c) => c.checks.length);
}

/**
 * Case review, the quality gate: weak cases (no steps, vague or two-outcome
 * expected results, nothing checked after data changes), near duplicates, and
 * the checks the criteria's wording owes that no case makes.
 */
export async function caseReview(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const cases = await loadCases(db, project.id, project.key);
  const byId = new Map(cases.map((c) => [c.id, c]));
  const weak = cases
    .map((c) => ({ ref: c.ref, title: c.title, feature: c.feature, findings: lintCase(c) }))
    .filter((c) => c.findings.length)
    .sort((a, b) => b.findings.filter((f) => f.severity === 'error').length - a.findings.filter((f) => f.severity === 'error').length);
  const dupes = duplicates(cases).slice(0, 50).map((d) => ({
    a: { ref: d.a.ref, title: d.a.title }, b: { ref: d.b.ref, title: d.b.title }, score: d.score,
  }));
  const items = await loadItems(db, project.id, project.key);
  const owed = items
    .map((i) => ({ ref: i.ref, title: i.title, tier: riskOf(i).tier, criteria: owedFor(i, byId) }))
    .filter((i) => i.criteria.length);
  const checks = owed.flatMap((i) => i.criteria.flatMap((c) => c.checks));
  return {
    summary: {
      cases: cases.length,
      clean: cases.length - weak.length,
      errors: weak.filter((c) => c.findings.some((f) => f.severity === 'error')).length,
      warnings: weak.filter((c) => c.findings.every((f) => f.severity === 'warning')).length,
      duplicates: dupes.length,
      owedChecks: checks.length,
      missingChecks: checks.filter((c) => !c.coveredBy).length,
    },
    weak,
    duplicates: dupes,
    owed,
  };
}

/** One milestone, checked to belong to the caller's project. */
async function release(db: Queryable, ctx: RequestContext, key: string, id: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  if (!UUID.test(id)) throw new BadRequestException('milestone must be a release id');
  const { rows } = await db.query('SELECT id, name, target_date, status FROM releases WHERE id = $1 AND project_id = $2', [id, project.id]);
  if (!rows[0]) throw new NotFoundException('no such milestone in this project');
  return { project, release: rows[0] as { id: string; name: string; target_date: string | null; status: string } };
}

const PLAN_FIELDS = ['scope', 'approach', 'environments', 'entry_criteria', 'exit_criteria', 'out_of_scope'] as const;

/** Suggested wording for a new plan, so nobody starts from a blank page. */
function defaultPlan(name: string) {
  return {
    scope: `The stories and epics in ${name}, with their acceptance criteria.`,
    approach: 'Scripted cases for every acceptance criterion, boundary and role checks where the criteria name limits or roles, ' +
      'automated regression in CI, and timed exploratory sessions for high-risk stories.',
    environments: 'Staging, on the release build.',
    entry_criteria: 'The build is deployed to staging. Every story in scope has acceptance criteria.',
    exit_criteria: 'Every acceptance criterion has a passing test. No open critical or major bugs. ' +
      'An exploratory session is recorded for every high-risk story. A QA engineer has signed off.',
    out_of_scope: '',
  };
}

/**
 * A milestone's test plan: what is in scope with its risk, the plan's text,
 * the known gaps (what is not tested, said plainly), the sign-off checklist
 * and the sign-off itself. A milestone stays a draft until a person signs it off.
 */
export async function plan(db: Queryable, ctx: RequestContext, key: string, releaseId: string) {
  const { project, release: rel } = await release(db, ctx, key, releaseId);
  const cases = await loadCases(db, project.id, project.key);
  const byId = new Map(cases.map((c) => [c.id, c]));
  const items = await loadItems(db, project.id, project.key, rel.id);
  const { rows: stored } = await db.query('SELECT * FROM test_plans WHERE release_id = $1', [rel.id]);
  const saved = stored[0];
  const { rows: charters } = await db.query(
    `SELECT work_item_id, status FROM test_charters WHERE project_id = $1 AND (release_id = $2 OR work_item_id = ANY($3))`,
    [project.id, rel.id, items.map((i) => i.id)],
  );

  const rows = items.map((i) => {
    const risk = riskOf(i);
    const mine = i.cases.map((id) => byId.get(id)).filter((c): c is CaseRow => !!c);
    const count = (s: string) => mine.filter((c) => c.status === s).length;
    const owed = owedFor(i, byId).flatMap((c) => c.checks.map((k) => ({ ...k, criterion: c.criterion })));
    const sessions = charters.filter((c) => c.work_item_id === i.id);
    return {
      ref: i.ref, type: i.type, title: i.title, status: i.status, tier: risk.tier, why: risk.why,
      rules: rulesFor(itemText(i)).map((r) => r.title),
      criteria: i.criteria.length,
      untestedCriteria: i.criteria.filter((c) => !c.cases.length).map((c) => c.text),
      cases: mine.length, passed: count('passed'), failed: count('failed'), blocked: count('blocked'), retest: count('retest'),
      notRun: count('untested'),
      owed: owed.length, missing: owed.filter((o) => !o.coveredBy),
      sessions: sessions.length, sessionsDone: sessions.filter((s) => s.status === 'done').length,
      openBugs: i.openBugs,
    };
  });

  // Known gaps, said plainly: what this milestone has not tested.
  const gaps: { kind: string; ref: string; text: string }[] = [];
  for (const r of rows) {
    if (r.type !== 'epic' && !r.criteria) gaps.push({ kind: 'no_criteria', ref: r.ref, text: `${r.title}: no acceptance criteria, so nothing decides what is right.` });
    for (const c of r.untestedCriteria) gaps.push({ kind: 'criterion_untested', ref: r.ref, text: `No test for "${c}".` });
    for (const m of r.missing) gaps.push({ kind: 'check_missing', ref: r.ref, text: `"${m.criterion}": no case checks ${m.label}.` });
    if (r.failed) gaps.push({ kind: 'failing', ref: r.ref, text: `${r.failed} failing test${r.failed === 1 ? '' : 's'} on ${r.title}.` });
    if (r.notRun) gaps.push({ kind: 'not_run', ref: r.ref, text: `${r.notRun} test${r.notRun === 1 ? '' : 's'} for ${r.title} never run.` });
    if (r.tier === 'high' && !r.sessionsDone) gaps.push({ kind: 'no_session', ref: r.ref, text: `High risk, and no exploratory session recorded for ${r.title}.` });
  }

  const { rows: runs } = await db.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE closed_by IS NULL AND (source IN ('manual', 'testrail') OR completed_at IS NULL))::int AS open
     FROM test_runs WHERE release_id = $1`,
    [rel.id],
  );
  const stories = rows.filter((r) => r.type !== 'epic');
  const high = rows.filter((r) => r.tier === 'high');
  const checklist = [
    { id: 'criteria', label: 'Every acceptance criterion has a test', ok: !gaps.some((g) => g.kind === 'criterion_untested' || g.kind === 'no_criteria'),
      detail: `${stories.reduce((n, r) => n + r.criteria - r.untestedCriteria.length, 0)} of ${stories.reduce((n, r) => n + r.criteria, 0)} criteria tested` },
    { id: 'owed', label: 'High-risk criteria have their boundary, role and repeat checks', ok: high.every((r) => !r.missing.length),
      detail: `${high.reduce((n, r) => n + r.missing.length, 0)} check(s) missing on high-risk stories` },
    { id: 'high_passed', label: 'Every high-risk story\'s tests ran and passed', ok: high.every((r) => r.cases > 0 && r.passed === r.cases),
      detail: `${high.filter((r) => r.cases > 0 && r.passed === r.cases).length} of ${high.length} high-risk stories` },
    { id: 'no_failures', label: 'No failing tests', ok: rows.every((r) => !r.failed), detail: `${rows.reduce((n, r) => n + r.failed, 0)} failing` },
    { id: 'sessions', label: 'An exploratory session is recorded for each high-risk story', ok: high.every((r) => r.sessionsDone > 0),
      detail: `${high.filter((r) => r.sessionsDone > 0).length} of ${high.length}` },
    { id: 'runs_closed', label: 'Every run for this milestone is closed', ok: runs[0].open === 0, detail: `${runs[0].open} of ${runs[0].total} still open` },
  ];

  let signoff = null;
  if (saved?.signed_off_at) {
    const { rows: changed } = await db.query(
      `SELECT count(*)::int AS n FROM test_results r JOIN test_runs tr ON tr.id = r.run_id
       WHERE tr.project_id = $1 AND r.status <> 'untested' AND r.recorded_at > $2
         AND (tr.release_id = $3 OR r.test_case_id = ANY($4))`,
      [project.id, saved.signed_off_at, rel.id, [...new Set(items.flatMap((i) => i.cases))]],
    );
    signoff = {
      by: saved.signed_off_by, name: saved.signed_off_name, at: saved.signed_off_at, note: saved.signoff_note,
      unmet: (saved.signoff_snapshot?.unmet as string[]) ?? [], resultsSince: changed[0].n,
    };
  }

  const text = saved ? Object.fromEntries(PLAN_FIELDS.map((f) => [f, saved[f]])) : defaultPlan(rel.name);
  return {
    release: rel,
    plan: { ...text, saved: !!saved, updatedBy: saved?.updated_by ?? null, updatedAt: saved?.updated_at ?? null },
    summary: {
      items: rows.length,
      high: high.length,
      medium: rows.filter((r) => r.tier === 'medium').length,
      low: rows.filter((r) => r.tier === 'low').length,
      cases: rows.reduce((n, r) => n + r.cases, 0),
      passed: rows.reduce((n, r) => n + r.passed, 0),
      failed: rows.reduce((n, r) => n + r.failed, 0),
      notRun: rows.reduce((n, r) => n + r.notRun, 0),
      gaps: gaps.length,
    },
    items: rows.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier]).map(({ untestedCriteria, ...r }) => ({ ...r, untestedCriteria: untestedCriteria.length })),
    gaps,
    checklist,
    status: signoff ? (signoff.resultsSince ? 'changed' : 'signed_off') : 'draft',
    signoff,
  };
}

const TIER_ORDER: Record<Tier, number> = { high: 0, medium: 1, low: 2 };

export async function savePlan(db: Queryable, ctx: RequestContext, key: string, releaseId: string, dto: Partial<Record<(typeof PLAN_FIELDS)[number], string>>) {
  const { project, release: rel } = await release(db, ctx, key, releaseId);
  const base = defaultPlan(rel.name);
  const { rows: stored } = await db.query('SELECT * FROM test_plans WHERE release_id = $1', [rel.id]);
  const values = PLAN_FIELDS.map((f) => (dto[f] ?? stored[0]?.[f] ?? base[f]).slice(0, 5000));
  await db.query(
    `INSERT INTO test_plans (release_id, ${PLAN_FIELDS.join(', ')}, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (release_id) DO UPDATE SET ${PLAN_FIELDS.map((f, i) => `${f} = $${i + 2}`).join(', ')}, updated_by = $8, updated_at = now()`,
    [rel.id, ...values, ctx.actor],
  );
  await recordHistory(db, { projectId: project.id, entityType: 'release', entityId: rel.id, actor: ctx.actor, action: 'test_plan_updated', changes: {} });
  return plan(db, ctx, key, releaseId);
}

/**
 * The QA sign-off: one named person says what they checked. Agents cannot sign
 * off, and unmet checklist items are kept with the sign-off, not hidden.
 */
export async function signOff(db: Queryable, ctx: RequestContext, key: string, releaseId: string, note: string) {
  if (ctx.actor.startsWith('agent:')) throw new ForbiddenException('only a person can sign off a milestone, not an agent');
  if (!note || note.trim().length < 10) throw new BadRequestException('say what you checked (at least 10 characters)');
  const current = await plan(db, ctx, key, releaseId);
  const { rows: me } = await db.query('SELECT name FROM users WHERE id = $1', [ctx.userId]);
  const unmet = current.checklist.filter((c) => !c.ok).map((c) => `${c.label} (${c.detail})`);
  const base = defaultPlan(current.release.name);
  await db.query(
    `INSERT INTO test_plans (release_id, ${PLAN_FIELDS.join(', ')}, signed_off_by, signed_off_name, signed_off_at, signoff_note, signoff_snapshot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10, $11)
     ON CONFLICT (release_id) DO UPDATE SET signed_off_by = $8, signed_off_name = $9, signed_off_at = now(), signoff_note = $10, signoff_snapshot = $11`,
    [current.release.id, ...PLAN_FIELDS.map((f) => base[f]), ctx.actor, me[0]?.name ?? ctx.actor, note.trim().slice(0, 2000),
      JSON.stringify({ unmet, summary: current.summary })],
  );
  const { project } = await release(db, ctx, key, releaseId);
  await recordHistory(db, { projectId: project.id, entityType: 'release', entityId: current.release.id, actor: ctx.actor, action: 'qa_signed_off', changes: { note: note.trim(), unmet } });
  return plan(db, ctx, key, releaseId);
}

export async function withdrawSignOff(db: Queryable, ctx: RequestContext, key: string, releaseId: string) {
  const { project, release: rel } = await release(db, ctx, key, releaseId);
  await db.query(
    'UPDATE test_plans SET signed_off_by = NULL, signed_off_name = NULL, signed_off_at = NULL, signoff_note = NULL, signoff_snapshot = NULL WHERE release_id = $1',
    [rel.id],
  );
  await recordHistory(db, { projectId: project.id, entityType: 'release', entityId: rel.id, actor: ctx.actor, action: 'qa_signoff_withdrawn', changes: {} });
  return plan(db, ctx, key, releaseId);
}

// ---- exploratory charters ----

const presentCharter = (key: string, r: any) => ({
  id: r.id, kind: r.kind, title: r.title, explore: r.explore, with: r.with_what, discover: r.discover, setup: r.setup,
  ideas: r.ideas, timeBox: r.time_box, status: r.status, notes: r.notes, startedAt: r.started_at, endedAt: r.ended_at,
  itemRef: r.item_number ? formatRef('item', key, r.item_number) : null, itemTitle: r.item_title ?? null,
  milestone: r.release_name ?? null, tester: r.tester_id ? { id: r.tester_id, name: r.tester_name } : null,
  createdBy: r.created_by, createdAt: r.created_at,
});

const CHARTER_SELECT = `SELECT c.*, w.number AS item_number, w.title AS item_title, rel.name AS release_name, u.name AS tester_name
  FROM test_charters c LEFT JOIN work_items w ON w.id = c.work_item_id LEFT JOIN releases rel ON rel.id = c.release_id
  LEFT JOIN users u ON u.id = c.tester_id`;

/** Charters already planned or run, and the ones the open stories' risk suggests. */
export async function charters(db: Queryable, ctx: RequestContext, key: string, releaseId?: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  if (releaseId && !UUID.test(releaseId)) throw new BadRequestException('release must be a release id');
  const { rows } = await db.query(
    `${CHARTER_SELECT} WHERE c.project_id = $1 ${releaseId ? 'AND (c.release_id = $2 OR w.release_id = $2)' : ''}
     ORDER BY c.status = 'done', c.status = 'planned', c.created_at DESC LIMIT 200`,
    releaseId ? [project.id, releaseId] : [project.id],
  );
  const sessions = rows.map((r) => presentCharter(project.key, r));
  const items = await loadItems(db, project.id, project.key, releaseId);
  const taken = new Set(sessions.map((s) => `${s.itemRef}|${s.kind}`));
  const suggestions = items
    .filter((i) => i.type !== 'epic' && i.status !== 'done')
    .map((i) => ({ i, risk: riskOf(i) }))
    .sort((a, b) => TIER_ORDER[a.risk.tier] - TIER_ORDER[b.risk.tier])
    .flatMap(({ i, risk }) =>
      suggestCharters(itemText(i), { noCriteria: !i.criteria.length })
        .filter((s) => !taken.has(`${i.ref}|${s.kind.kind}`))
        .map((s) => ({
          itemRef: i.ref, itemTitle: i.title, tier: risk.tier, kind: s.kind.kind, title: s.kind.title, why: s.why,
          timeBox: s.kind.box + (risk.tier === 'high' ? 15 : 0),
          charter: `Explore ${s.kind.explore} with ${s.kind.with} to discover ${s.kind.discover}.`,
        })),
    )
    .slice(0, 60);
  const minutes = sessions.filter((s) => s.status === 'done').reduce((n, s) => n + (s.startedAt && s.endedAt ? Math.round((+new Date(s.endedAt) - +new Date(s.startedAt)) / 60000) : s.timeBox), 0);
  return {
    summary: {
      planned: sessions.filter((s) => s.status === 'planned').length,
      inProgress: sessions.filter((s) => s.status === 'in_progress').length,
      done: sessions.filter((s) => s.status === 'done').length,
      minutes,
    },
    sessions,
    suggestions,
    kinds: CHARTER_KINDS.map((k) => ({ kind: k.kind, title: k.title })),
  };
}

export async function createCharter(
  db: Queryable, ctx: RequestContext, key: string,
  dto: { kind: string; itemRef?: string; releaseId?: string; testerId?: string; title?: string },
) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const kind = CHARTER_KINDS.find((k) => k.kind === dto.kind);
  if (!kind) throw new BadRequestException(`kind must be one of ${CHARTER_KINDS.map((k) => k.kind).join(', ')}`);
  let item: { id: string; release_id: string | null; title: string; text: string; priority: string } | null = null;
  if (dto.itemRef) {
    const { key: k, number } = parseRef('item', dto.itemRef);
    if (k !== project.key) throw new BadRequestException('the item must be in this project');
    const { rows } = await db.query(
      `SELECT w.id, w.release_id, w.title, w.priority, w.title || ' ' || w.description || ' ' ||
         coalesce((SELECT string_agg(text, ' ') FROM acceptance_criteria WHERE work_item_id = w.id), '') AS text
       FROM work_items w WHERE w.project_id = $1 AND w.number = $2`,
      [project.id, number],
    );
    if (!rows[0]) throw new NotFoundException(`${dto.itemRef} not found`);
    item = rows[0];
  }
  let releaseId = dto.releaseId ?? item?.release_id ?? null;
  if (dto.releaseId) releaseId = (await release(db, ctx, key, dto.releaseId)).release.id;
  if (dto.testerId) {
    if (!UUID.test(dto.testerId)) throw new BadRequestException('tester must be a member id');
    const { rows } = await db.query('SELECT id FROM users WHERE id = $1 AND workspace_id = $2', [dto.testerId, ctx.workspaceId]);
    if (!rows[0]) throw new BadRequestException('that person is not in this workspace');
  }
  const tier = item ? tierFor(item.text, { priority: item.priority }).tier : 'medium';
  const { rows } = await db.query(
    `INSERT INTO test_charters (project_id, release_id, work_item_id, kind, title, explore, with_what, discover, setup, ideas, time_box, tester_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [
      project.id, releaseId, item?.id ?? null, kind.kind, (dto.title || (item ? `${kind.title}: ${item.title}` : kind.title)).slice(0, 300),
      kind.explore, kind.with, kind.discover, kind.setup, JSON.stringify(kind.ideas), kind.box + (tier === 'high' ? 15 : 0),
      dto.testerId ?? null, ctx.actor,
    ],
  );
  return getCharter(db, ctx, rows[0].id);
}

async function getCharter(db: Queryable, ctx: RequestContext, id: string) {
  if (!UUID.test(id)) throw new BadRequestException('not a charter id');
  const { rows } = await db.query(
    `SELECT p.key AS project_key, ${CHARTER_SELECT.slice('SELECT '.length)} JOIN projects p ON p.id = c.project_id
     WHERE c.id = $1 AND p.workspace_id = $2`,
    [id, ctx.workspaceId],
  );
  if (!rows[0]) throw new NotFoundException('no such charter');
  return presentCharter(rows[0].project_key, rows[0]);
}

/** Start, record notes on, or finish a session. A done session can still get notes, but not be restarted. */
export async function updateCharter(db: Queryable, ctx: RequestContext, id: string, dto: { status?: string; notes?: string; testerId?: string | null }) {
  const current = await getCharter(db, ctx, id);
  const sets: string[] = [];
  const params: unknown[] = [id];
  const set = (sql: string, v: unknown) => {
    params.push(v);
    sets.push(sql.replace('?', `$${params.length}`));
  };
  if (dto.status && dto.status !== current.status) {
    if (current.status === 'done') throw new BadRequestException('this session is finished; plan a new one to explore again');
    if (dto.status === 'in_progress') {
      set('status = ?', 'in_progress');
      sets.push('started_at = coalesce(started_at, now())');
      if (!current.tester) set('tester_id = ?', ctx.userId);
    } else if (dto.status === 'done') {
      if (!(dto.notes ?? current.notes).trim()) throw new BadRequestException('write what you found before finishing the session');
      set('status = ?', 'done');
      sets.push('started_at = coalesce(started_at, now())', 'ended_at = now()');
      if (!current.tester) set('tester_id = ?', ctx.userId);
    } else throw new BadRequestException('status must be in_progress or done');
  }
  if (dto.notes !== undefined) set('notes = ?', dto.notes.slice(0, 20000));
  if (dto.testerId !== undefined) {
    if (dto.testerId !== null) {
      if (!UUID.test(dto.testerId)) throw new BadRequestException('tester must be a member id');
      const { rows } = await db.query('SELECT id FROM users WHERE id = $1 AND workspace_id = $2', [dto.testerId, ctx.workspaceId]);
      if (!rows[0]) throw new BadRequestException('that person is not in this workspace');
    }
    set('tester_id = ?', dto.testerId);
  }
  if (sets.length) await db.query(`UPDATE test_charters SET ${sets.join(', ')} WHERE id = $1`, params);
  return getCharter(db, ctx, id);
}
