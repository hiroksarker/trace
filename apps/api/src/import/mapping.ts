import { records, type CsvRecord } from './csv.js';
import type { JiraExtras } from './jira-extras.js';

/** One work item to create, in Trace's terms, from any source. */
export interface PlannedItem {
  externalKey: string;
  type: 'epic' | 'story' | 'task' | 'bug';
  /** The source's own issue type ("QA Subtask"); the import adds it to the project's types, based on `type`. */
  issueType?: { name: string; subtask: boolean } | null;
  title: string;
  description: string;
  status: 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done';
  /** The source's own status name ("Ready for QA"); the import adds it to the project's workflow in `status`'s stage. */
  state: string | null;
  priority: 'none' | 'low' | 'medium' | 'high' | 'urgent';
  severity: 'minor' | 'major' | 'critical' | null;
  criteria: string[];
  parentKey: string | null;
  release: string | null;
  sprint: string | null;
  /** The sprint's state and dates ("YYYY-MM-DD"), when the source says (Jira's API does, a CSV does not). */
  sprintInfo?: { state: 'future' | 'active' | 'closed' | null; start: string | null; end: string | null } | null;
  /** Sprints it was in before `sprint`. Without `info` (a CSV) only sprints the project already has are linked. */
  pastSprints?: { name: string; info: PlannedItem['sprintInfo'] }[];
  /** Story points; null when empty, undefined when the source has no such field. */
  points?: number | null;
  /** Name or email as the source wrote it; matched to members when imported. */
  assignee: string | null;
  /** Who raised it, as the source wrote it; new items take it as their reporter when it matches a member. */
  reporter?: string | null;
  labels: string[];
  /** The source's component names ("Payments"); the import adds missing ones to the project. */
  components: string[];
  /** ISO times from Jira, when known; Trace keeps them so age and recent-work views stay true. */
  created?: string | null;
  updated?: string | null;
  /** Due date, "YYYY-MM-DD"; it places epics on the roadmap. */
  due?: string | null;
  /** People, comments and links, when it came from Jira's API. */
  extras?: JiraExtras;
}

export interface PlannedCase {
  externalKey: string;
  title: string;
  preconditions: string;
  steps: { action: string; expected: string }[];
  tags: string[];
  /** The feature folder, TestRail's section path: "Checkout > Payments". */
  feature?: string;
  /** Work item keys the case says it tests (TestRail "References"). */
  references: string[];
}

export interface Plan<T> {
  items: T[];
  /** Things the person should know: unmapped values, skipped rows. */
  warnings: string[];
}

const norm = (s: string) => s.trim().toLowerCase();

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Reads a Jira date: ISO from the API, or the CSV export's "19/Dec/26 10:52 AM" (read as UTC,
 * since the export has no zone). Returns an ISO string, or null when it can't tell.
 */
export function jiraDate(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  const csv = /^(\d{1,2})\/([A-Za-z]{3})\/(\d{2,4})\s+(\d{1,2}):(\d{2})\s*([AP]M)?$/i.exec(v);
  if (csv) {
    const month = MONTHS.indexOf(csv[2].toLowerCase());
    if (month < 0) return null;
    let year = Number(csv[3]);
    if (year < 100) year += 2000;
    const h = Number(csv[4]);
    const hour = csv[6] ? (h % 12) + (csv[6].toUpperCase() === 'PM' ? 12 : 0) : h;
    return new Date(Date.UTC(year, month, Number(csv[1]), hour, Number(csv[5]))).toISOString();
  }
  if (!/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  // Jira's API writes offsets without a colon (+0000), which Date can't always read.
  const d = new Date(v.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// ---- Jira ----

const JIRA_TYPES: Record<string, PlannedItem['type']> = {
  epic: 'epic', initiative: 'epic', feature: 'epic', story: 'story', 'user story': 'story', bug: 'bug', defect: 'bug',
};

/** Maps a Jira issue type, including the custom ones teams add ("Bug-subtask", "QA Subtask", "Idea"). */
export function jiraType(raw: string): { type: PlannedItem['type']; known: boolean } {
  const n = norm(raw);
  if (JIRA_TYPES[n]) return { type: JIRA_TYPES[n], known: true };
  if (/\b(bug|defect|incident)\b/.test(n)) return { type: 'bug', known: true };
  if (!n || /\b(task|sub-?task|chore)\b/.test(n) || n.includes('subtask')) return { type: 'task', known: true };
  return { type: 'task', known: false };
}

const CATEGORY: Record<string, PlannedItem['status']> = {
  'to do': 'todo', new: 'todo', todo: 'todo', 'in progress': 'in_progress', indeterminate: 'in_progress', done: 'done', complete: 'done',
};

/**
 * Maps a Jira status. Exact names first; then the words in custom workflow names
 * ("IN PROD", "Ready for UAT", "PROD - Backlog"); then Jira's status category, which
 * always wins when it says the issue is done.
 */
export function jiraStatus(raw: string, category: string): { status: PlannedItem['status']; exact: boolean } {
  const n = norm(raw);
  const cat = CATEGORY[norm(category)];
  if (JIRA_STATUS[n]) return { status: cat === 'done' ? 'done' : JIRA_STATUS[n], exact: true };
  let guess: PlannedItem['status'] | undefined;
  if (/backlog|requirement|idea|triage|new\b/.test(n)) guess = 'backlog';
  else if (/\b(in prod|production|deployed|released|live|obsolete|won'?t|cancel|duplicate|rejected|closed|resolved|done|complete)/.test(n)) guess = 'done';
  else if (/\b(qa|uat|test|review|verif|ready for (deploy|release|em|merge))/.test(n) && !/spec review/.test(n)) guess = 'in_review';
  else if (/progress|develop|block|hold|input needed|waiting|doing/.test(n)) guess = 'in_progress';
  else if (/to ?do|open|ready|spec|selected|planned|refine/.test(n)) guess = 'todo';
  if (cat === 'done') return { status: 'done', exact: false };
  return { status: guess ?? cat ?? 'backlog', exact: false };
}
const JIRA_STATUS: Record<string, PlannedItem['status']> = {
  backlog: 'backlog', open: 'todo', 'to do': 'todo', todo: 'todo', 'selected for development': 'todo', reopened: 'todo',
  'in progress': 'in_progress', 'in development': 'in_progress',
  'in review': 'in_review', 'code review': 'in_review', review: 'in_review', 'in qa': 'in_review', qa: 'in_review',
  testing: 'in_review', 'ready for qa': 'in_review',
  done: 'done', closed: 'done', resolved: 'done', released: 'done',
};
const JIRA_PRIORITY: Record<string, PlannedItem['priority']> = {
  highest: 'urgent', blocker: 'urgent', critical: 'urgent', high: 'high', major: 'high',
  medium: 'medium', low: 'low', minor: 'low', lowest: 'low', trivial: 'low',
};
const SEVERITY: Record<string, NonNullable<PlannedItem['severity']>> = {
  critical: 'critical', blocker: 'critical', 's1': 'critical', highest: 'critical',
  major: 'major', high: 'major', 's2': 'major',
  minor: 'minor', low: 'minor', trivial: 'minor', medium: 'minor', 's3': 'minor', 's4': 'minor',
};

/** Splits an acceptance criteria field into one criterion per line or bullet. */
export function splitCriteria(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[*\-•#]+|\d+[.)]|\[[ x]\])\s*/i, '').trim())
    .filter((l) => l.length > 1)
    .slice(0, 50);
}

/** Maps a Jira "Export > CSV (all fields)" file. */
export function planJira(csv: string): Plan<PlannedItem> {
  const { headers, rows } = records(csv);
  if (!headers.some((h) => norm(h) === 'summary') || !headers.some((h) => norm(h) === 'issue key')) {
    return { items: [], warnings: ['this does not look like a Jira CSV export: it needs Summary and Issue key columns'] };
  }
  return planJiraRecords(rows);
}

/** Maps Jira issues given as records: CSV rows, or API issues shaped like them. */
/** A sprint's state and dates from Jira's API columns; null when there are none (a CSV). */
function sprintInfo(state: string, start: string, end: string): PlannedItem['sprintInfo'] {
  const s = state.toLowerCase();
  const known = s === 'active' || s === 'future' || s === 'closed' ? s : null;
  const day = (v: string) => jiraDate(v)?.slice(0, 10) ?? null;
  if (!known && !start && !end) return null;
  return { state: known, start: day(start), end: day(end) };
}

const POINT_COLUMNS = ['Story Points', 'Custom field (Story Points)', 'Story point estimate', 'Custom field (Story point estimate)'];

/** Points as Trace keeps them: 0 to 999 with one decimal; undefined when the source has no such column. */
function storyPoints(r: CsvRecord): number | null | undefined {
  if (!POINT_COLUMNS.some((c) => r.has(c))) return undefined;
  const raw = r.get(...POINT_COLUMNS);
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 0 && n <= 999 ? Math.round(n * 10) / 10 : null;
}

function pastSprints(r: CsvRecord, latest: string | null): PlannedItem['pastSprints'] {
  const seen = new Set([latest]);
  return (r.pastSprints ?? r.all('Sprint').map((name) => ({ name, state: '', start: '', end: '' }))).flatMap((s) => {
    if (seen.has(s.name)) return [];
    seen.add(s.name);
    return [{ name: s.name, info: sprintInfo(s.state, s.start, s.end) }];
  });
}

export function planJiraRecords(rows: CsvRecord[]): Plan<PlannedItem> {
  const warnings: string[] = [];
  const unknown = { type: new Set<string>() };
  const guessed = new Map<string, PlannedItem['status']>();
  let lostParents = 0;
  const items: PlannedItem[] = [];
  for (const r of rows) {
    const key = r.get('Issue key');
    const title = r.get('Summary');
    if (!key || !title) {
      warnings.push(`skipped a row without ${key ? 'a summary' : 'an issue key'}`);
      continue;
    }
    const rawType = r.get('Issue Type');
    const { type, known } = jiraType(rawType);
    if (!known) unknown.type.add(rawType);
    const typeName = rawType.trim().replace(/\s+/g, ' ').slice(0, 60);
    // Jira's API says whether a type is a subtask; a CSV only has the name.
    const subtask = type !== 'epic' && (r.get('Issue Type Subtask') === 'true' || /\bsub-?\s?task/i.test(typeName));
    const rawStatus = r.get('Status');
    const { status, exact } = jiraStatus(rawStatus, r.get('Status Category'));
    const labels = r.all('Labels');
    const components: string[] = [];
    for (const c of r.all('Component/s', 'Components')) {
      const name = c.trim().replace(/\s+/g, ' ').slice(0, 80);
      if (name && !components.some((k) => k.toLowerCase() === name.toLowerCase())) components.push(name);
    }
    if (rawStatus && !exact) guessed.set(rawStatus, status);
    const sev = r.get('Custom field (Severity)', 'Severity');
    items.push({
      externalKey: key,
      type,
      issueType: typeName ? { name: typeName, subtask } : null,
      title: title.slice(0, 300),
      description: r.get('Description'),
      status,
      state: rawStatus ? rawStatus.trim().replace(/\s+/g, ' ').slice(0, 60) : null,
      priority: JIRA_PRIORITY[norm(r.get('Priority'))] ?? 'none',
      severity: type === 'bug' ? (SEVERITY[norm(sev)] ?? 'major') : null,
      criteria: splitCriteria(r.get('Custom field (Acceptance Criteria)', 'Acceptance Criteria')),
      parentKey: r.get('Parent', 'Parent key', 'Custom field (Epic Link)', 'Epic Link') || null,
      release: r.all('Fix Version/s', 'Fix versions').at(-1) ?? null,
      sprint: r.all('Sprint').at(-1) ?? null,
      sprintInfo: sprintInfo(r.get('Sprint state'), r.get('Sprint start'), r.get('Sprint end')),
      pastSprints: pastSprints(r, r.all('Sprint').at(-1) ?? null),
      points: storyPoints(r),
      assignee: r.get('Assignee') || null,
      reporter: r.get('Reporter') || null,
      labels,
      components: components.slice(0, 10),
      created: jiraDate(r.get('Created')),
      updated: jiraDate(r.get('Updated')),
      due: jiraDate(r.get('Due Date', 'Due date'))?.slice(0, 10) ?? null,
      ...(r.extras ? { extras: r.extras } : {}),
    });
  }
  if (unknown.type.size) warnings.push(`these issue types have no built-in match, so they are based on Task: ${[...unknown.type].join(', ')}`);
  if (guessed.size) {
    const names: Record<PlannedItem['status'], string> = { backlog: 'Backlog', todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done' };
    warnings.push(
      `placed these Jira statuses in stages by their names: ${[...guessed]
        .map(([from, to]) => `${from} → ${names[to]}`)
        .join(', ')}`,
    );
  }
  const keys = new Set(items.map((i) => i.externalKey));
  // A CSV may give the parent as Jira's internal id, which can't be matched later; drop those.
  // A parent key that isn't in this batch is kept: the import links it when the parent arrives.
  for (const i of items) {
    if (i.parentKey && !keys.has(i.parentKey) && !JIRA_KEY.test(i.parentKey)) (i.parentKey = null), lostParents++;
  }
  if (lostParents) {
    warnings.push(`${lostParents} issue(s) name their parent by Jira's internal id, so they were imported without it; export with the Parent key column to keep the links`);
  }
  return { items, warnings };
}

const JIRA_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d{1,9}$/;

/** The number in a Jira key when it belongs to this project ("PE-42" in PE gives 42), else null. */
export function jiraNumber(projectKey: string, externalKey: string): number | null {
  const m = /^([A-Za-z][A-Za-z0-9_]*)-(\d{1,9})$/.exec(externalKey.trim());
  return m && m[1].toUpperCase() === projectKey.toUpperCase() ? Number(m[2]) : null;
}

// ---- TestRail ----

/** Splits TestRail's numbered "1. Do this\n2. Then that" text into steps. */
function numbered(text: string): string[] {
  if (!text) return [];
  const parts = text.split(/\r?\n(?=\s*\d+[.)]\s)/).map((p) => p.replace(/^\s*\d+[.)]\s*/, '').trim());
  return parts.filter(Boolean);
}

/** Maps a TestRail "Export to CSV" file of test cases. */
export function planTestRail(csv: string): Plan<PlannedCase> {
  const { headers, rows } = records(csv);
  const warnings: string[] = [];
  if (!headers.some((h) => norm(h) === 'title') || !headers.some((h) => norm(h) === 'id')) {
    return { items: [], warnings: ['this does not look like a TestRail CSV export: it needs ID and Title columns'] };
  }
  const items: PlannedCase[] = [];
  for (const r of rows) {
    const id = r.get('ID');
    const title = r.get('Title');
    if (!id || !title) {
      warnings.push('skipped a row without an ID or title');
      continue;
    }
    let steps: PlannedCase['steps'];
    const sepSteps = numbered(r.get('Steps (Step)'));
    if (sepSteps.length) {
      const expected = numbered(r.get('Steps (Expected Result)'));
      steps = sepSteps.map((action, i) => ({ action, expected: expected[i] ?? '' }));
    } else {
      const action = r.get('Steps');
      steps = action ? [{ action, expected: r.get('Expected Result') }] : [];
    }
    const section = r.get('Section Hierarchy', 'Section');
    items.push({
      externalKey: id,
      title: title.slice(0, 300),
      preconditions: r.get('Preconditions'),
      steps,
      feature: section.split(/\s*>\s*/).filter(Boolean).join(' > '),
      tags: [
        'testrail',
        ...(section ? [section.replace(/\s*>\s*/g, '/').toLowerCase().replace(/\s+/g, '-')] : []),
        ...[r.get('Type'), r.get('Priority')].filter(Boolean).map((t) => t.toLowerCase().replace(/\s+/g, '-')),
      ],
      references: r
        .get('References')
        .split(/[\s,;]+/)
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z][A-Z0-9]*-\d+$/.test(s)),
    });
  }
  return { items, warnings };
}
