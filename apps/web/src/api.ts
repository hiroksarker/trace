import { tr } from './i18n';
import * as offline from './offline/client';
import { isRestarting, steadyFetch } from './engine/steady';
import type { LinkTarget } from './Markdown';

/** A story, epic or task as a picker lists it. */
/** What a picked item is for: any item to link to, or one that can hold an item of this kind. */
export type PickUse = 'link' | 'subtask' | 'epic' | 'story' | 'task' | 'bug';

export interface PickedItem {
  ref: string;
  title: string;
  type: string;
  status: string;
}

export interface WorkItem {
  ref: string;
  id: string;
  type: 'epic' | 'story' | 'task' | 'bug';
  title: string;
  status: Status;
  /** The project's own status ("Ready for QA"); `status` is its stage. */
  state_id?: string | null;
  state?: string | null;
  priority: string;
  severity: string | null;
  parent_ref: string | null;
  release_id: string | null;
  sprint_id?: string | null;
  claimed_by: string | null;
  labels?: string[];
  /** Roadmap dates, "YYYY-MM-DD". */
  start_date?: string | null;
  due_date?: string | null;
  /** The project's components this item is in, A to Z. */
  components?: string[];
  /** The project's own issue type ("QA Subtask"); `type` is its base. */
  item_type_id?: string | null;
  issue_type?: string | null;
  /** True when the issue type is a subtask type. */
  subtask?: boolean;
  subtasks_total?: number;
  subtasks_done?: number;
  /** The team's size for the item; null when not sized yet. */
  story_points?: number | null;
  /** Backlog order, smallest first. */
  rank?: number;
  assignee_id?: string | null;
  assignee?: string | null;
  /** Who raised it, and who tests it. */
  reporter_id?: string | null;
  reporter?: string | null;
  qa_assignee_id?: string | null;
  qa_assignee?: string | null;
  /** The epic above it, on backlog items. */
  epic?: { ref: string; title: string } | null;
  updated_at?: string;
  /** Why a finished item finished (Done, Won't Fix...); null while open. */
  resolution?: string | null;
  /** Custom field values, by field id. */
  fields?: Record<string, string | number | string[]>;
  /** Original estimate in minutes; a day is 8 hours. */
  estimate_minutes?: number | null;
  created_at?: string;
  /** The status it was in before a side status (Blocked, On Hold). */
  prev_state_id?: string | null;
  /** Done, or in a status the project counts as sprint-complete (such as UAT Complete). */
  sprint_done?: boolean;
  /** On backlog rows: what it still needs before the team can plan it; empty when it is ready. */
  refinement?: RefinementGap[];
  criteria_count?: number;
}

/** Why a backlog item isn't ready to plan yet. */
export type RefinementGap = 'points' | 'description' | 'criteria';
export const REFINEMENT_LABELS: Record<RefinementGap, string> = {
  points: tr('no story points'),
  description: tr('no description'),
  criteria: tr('no acceptance criteria'),
};

/** The long-term objective the backlog works toward (Scrum Guide 2020); one is active at a time. */
export interface ProductGoal {
  id: string;
  statement: string;
  /** How the team will know it is reached. */
  measure: string;
  state: 'active' | 'achieved' | 'abandoned';
  note: string;
  created_by: string;
  created_at: string;
  closed_at: string | null;
  /** Sprints started toward it. */
  sprints?: number;
}

/** The Sprint Review's verdict on the Sprint Goal. */
export type GoalOutcome = 'met' | 'partly' | 'not_met';
export const GOAL_OUTCOME_LABELS: Record<GoalOutcome, string> = { met: tr('Goal met'), partly: tr('Goal partly met'), not_met: tr('Goal not met') };

/** A completed sprint as the team's inspect-and-adapt record shows it. */
export interface SprintHistory {
  id: string;
  name: string;
  goal: string;
  goal_outcome: GoalOutcome | null;
  review_notes: string;
  starts_on: string | null;
  ends_on: string | null;
  completed_at: string | null;
  product_goal: string | null;
  committedPoints: number | null;
  completedPoints: number | null;
  completedItems: number | null;
  carriedItems: number | null;
  retro: {
    wentWell: string;
    improve: string;
    at: string | null;
    actions: { ref: string; title: string | null; status: Status | null; state: string | null }[];
  } | null;
}

/** The backlog page: unfinished sprints whole, and one page of the backlog with its totals. */
export interface BacklogPage {
  sprints: Record<string, WorkItem[]>;
  backlog: WorkItem[];
  /** Open backlog items in all, beyond this page too. */
  total: number;
  points: number;
  unsized: number;
  /** Open backlog items that still need refinement. */
  notReady?: number;
  doneHidden: number;
  /** What the quick filters offer, from the whole page before any filter. */
  facets?: BacklogFacets;
  limit: number;
  offset: number;
}

export interface BacklogFacets {
  assignees: string[];
  /** The assignees who aren't members, such as people whose tickets were copied from Jira. */
  former?: { id: string; name: string }[];
  types: string[];
  labels: string[];
  epics: { ref: string; title: string; done: boolean }[];
  releases: { id: string; name: string; released: boolean }[];
}

/** Jira's quick filters on the backlog: any value of a list, every list given. "none" picks empty. */
export interface BacklogFilters {
  assignee?: string[];
  epic?: string[];
  type?: string[];
  label?: string[];
  release?: string[];
  /** Backlog refinement: "yes" ready to plan, "no" still needs a size, a description or criteria. */
  ready?: ('yes' | 'no')[];
}

export type Status = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done';

export const STATUSES: { id: Status; label: string }[] = [
  { id: 'backlog', label: tr('Backlog') },
  { id: 'todo', label: tr('To do') },
  { id: 'in_progress', label: tr('In progress') },
  { id: 'in_review', label: tr('In review') },
  { id: 'done', label: tr('Done') },
];

/** One of a project's own statuses, in board order, tied to a stage. */
export interface WorkflowState {
  id: string;
  name: string;
  stage: Status;
  position: number;
  /** The issue types (ids) that use it; empty means every type. */
  item_types: string[];
  /** A side status: open from any status, and the item can go back where it came from. */
  side: boolean;
  items: number;
}

/** A status as a board column holds it. */
export interface BoardState {
  id: string;
  name: string;
  stage: Status;
}

/** A board column: one or more statuses. */
export interface BoardColumn {
  name: string;
  states: BoardState[];
  /** The most cards the column should hold; null for no limit. */
  wip?: number | null;
}

/** One of a project's boards, as in Jira: a filter and its own columns. */
export interface Board {
  id: string;
  name: string;
  /** TQL inside the project; '' shows all of its work. */
  query: string;
  /** scrum shows the running sprint; kanban shows open work whatever the sprint. */
  mode: 'scrum' | 'kanban';
  /** False while it has one column per status. */
  custom: boolean;
  columns: BoardColumn[];
  /** Statuses in no column; their items stay off the board. */
  unmapped: BoardState[];
  position: number;
  /** From `board()`: refs its filter lets in, or null for all. */
  refs?: string[] | null;
}

export interface BoardInput {
  name?: string;
  query?: string;
  mode?: 'scrum' | 'kanban';
  /** null for one column per status. */
  columns?: { name: string; states: string[]; wip?: number | null }[] | null;
  position?: number;
}

/** One of a project's own issue types, based on a built-in type. */
export interface IssueType {
  id: string;
  name: string;
  base: WorkItem['type'];
  subtask: boolean;
  /** An epic type that sits above epics, such as Initiative. */
  top?: boolean;
  position: number;
  items: number;
}

/** An item of a subtask type, as its parent lists it. */
export interface Subtask {
  ref: string;
  title: string;
  status: Status;
  state: string | null;
  issue_type: string;
  assignee: string | null;
  assignee_id?: string | null;
  state_id?: string | null;
  priority?: string;
  type?: WorkItem['type'];
  story_points?: number | null;
  item_type_id?: string | null;
}

/** One part of the product a project is split into, such as Payments. */
export interface Component {
  id: string;
  name: string;
  description: string;
  lead_id: string | null;
  lead_name: string | null;
  items: number;
  open: number;
}

export interface Member {
  id: string;
  email: string;
  name: string;
  role: string;
  /** Hasn't set a password or signed in yet. */
  invited?: boolean;
  has_password?: boolean;
  /** Signs in with a second step. */
  mfa?: boolean;
  /** Taken out of the workspace; only listed when asked for. */
  removed?: boolean;
}

/** A one-time link that lets its holder set the account's password. */
export interface MemberLink {
  reset: boolean;
  token: string;
  expiresAt: string;
  emailed: boolean;
}

export interface RoadmapEpic {
  ref: string;
  title: string;
  status: Status;
  state: string | null;
  owner: string | null;
  release: string | null;
  start: string;
  end: string | null;
  startFrom: 'set' | 'sprints' | 'created';
  endFrom: 'set' | 'release' | 'sprints' | null;
  progress: { done: number; inProgress: number; total: number };
  openBugs: number;
  health: 'done' | 'late' | 'at_risk' | 'on_track' | 'unscheduled';
  /** The day it was finished, for a done epic. */
  doneOn: string | null;
  /** Epics this one blocks ("FD-3 blocks FD-5"). */
  blocks: string[];
}

/** Done epics the roadmap keeps: none, those finished in the last 1, 3 or 6 months, or all. */
export type RoadmapCompleted = 'hide' | '1m' | '3m' | '6m' | 'all';

export interface RoadmapChild {
  ref: string;
  title: string;
  type: string;
  status: Status;
  state: string | null;
  assignee: string | null;
  sprint: string | null;
  start: string | null;
  end: string | null;
  from: 'set' | 'sprint' | null;
}

export interface Roadmap {
  today: string;
  from: string;
  to: string;
  projects: {
    key: string;
    name: string;
    epics: RoadmapEpic[];
    /** Done epics left out by the completed setting. */
    hiddenDone: number;
    releases: { name: string; date: string | null; status: string; items: number; done: number }[];
    sprints: { name: string; start: string; end: string; state: 'future' | 'active' | 'closed' }[];
  }[];
}

export interface Sprint {
  id: string;
  name: string;
  starts_on: string | null;
  ends_on: string | null;
  state: 'future' | 'active' | 'closed' | null;
  active: boolean;
  /** What the team committed to, in a sentence. */
  goal?: string;
  started_at?: string | null;
  completed_at?: string | null;
  /** The Sprint Review's verdict, once the sprint is complete. */
  goal_outcome?: GoalOutcome | null;
  product_goal_id?: string | null;
}

/** What a sprint did: kept when it completed, live while it runs. */
export interface SprintReport {
  committedPoints: number;
  completedPoints: number;
  carriedPoints: number;
  completed: { ref: string; title?: string; points: number | null }[];
  carried: { ref: string; title?: string; points: number | null }[];
  added: { ref: string; title?: string; points: number | null }[];
  removed: { ref: string; title?: string; points: number | null }[];
  unsized: number;
}

// ---- sprint reports ----

export type ReportSection = 'highlights' | 'velocity' | 'capacity' | 'last' | 'plan' | 'people' | 'notes';
export type ReportColumn = 'status' | 'assignee' | 'points' | 'priority' | 'component' | 'due';

export interface ReportSettings {
  /** Every section, in the order shown. */
  sections: { id: ReportSection; on: boolean }[];
  columns: ReportColumn[];
  velocityWindow: number;
  /** Which items are production bugs, as TQL. */
  bugQuery: string;
  bugTarget: number;
  unplannedTarget: number;
}

/** A team inside a project: its people's work, plus what its filter finds. */
export interface SprintTeam {
  id: string;
  name: string;
  matchBy: 'assignee' | 'qa';
  query: string;
  /** Null uses its velocity. */
  capacity: number | null;
  setAside: boolean;
  members: { id: string; name: string }[];
}
export interface SprintTeamInput extends Partial<Omit<SprintTeam, 'id' | 'members'>> {
  members?: string[];
}

export interface ReportEntry {
  ref: string;
  title: string;
  type: string;
  state: string | null;
  stage: string;
  points: number | null;
  priority: string;
  assignee: { id: string; name: string } | null;
  due: string | null;
  components: string[];
  outcome: 'done' | 'open' | 'carried' | 'removed';
  kind: 'carryover' | 'planned' | 'bug' | 'unplanned';
  committed: boolean;
  /** How many sprints before this one it was carried over from. */
  carriedTimes: number;
}

export interface ReportTeam {
  /** Null for work no team has, or for a whole project without teams. */
  teamId: string | null;
  name: string;
  committed: number;
  completed: number;
  velocity: { sprints: { id: string; name: string; committed: number; completed: number }[]; average: number | null };
  capacity: {
    points: number | null;
    source: 'sprint' | 'team' | 'velocity' | null;
    rows: { id: ReportEntry['kind']; planned: number; actual: number | null; taken: number; share: number | null; target: number | null; over: boolean }[];
    remaining: { planned: number | null; actual: number | null };
  };
  /** `running`: not closed yet, so `carried` is what is still open. */
  last: { id: string; name: string; running: boolean; committed: number; completed: number; carried: number; items: ReportEntry[] } | null;
  plan: { points: number; done: number; unsized: number; items: ReportEntry[] };
  people: { id: string | null; name: string; items: number; points: number; done: number }[];
  highlights: { tone: 'good' | 'warn' | 'info'; text: string }[];
  notes: string;
}

export interface SprintReportPage {
  sprints: { id: string; name: string; state: 'future' | 'active' | 'closed'; startsOn: string | null; endsOn: string | null }[];
  teams: SprintTeam[];
  settings: ReportSettings;
  /** Null while the project has no sprints. */
  report: {
    sprint: { id: string; name: string; goal: string; goalOutcome: GoalOutcome | null; state: 'future' | 'active' | 'closed'; startsOn: string | null; endsOn: string | null };
    teams: ReportTeam[];
    total: { committed: number; completed: number; points: number; items: number };
    /** Tickets that count for more than one team. */
    shared: string[];
  } | null;
  /** When the report was kept as it is, once its sprint closed; null while it follows the tickets. */
  kept: { at: string; by: string } | null;
}

/** Points completed in the last closed sprints, and their average over three. */
export interface Velocity {
  sprints: { name: string; committed: number; completed: number }[];
  average: number | null;
}

/**
 * The sprints the board shows by default: the active ones; when no sprint has a state or
 * dates to tell (a CSV import), the latest one. Empty when the project has none active.
 */
export function activeSprints(sprints: Sprint[]): Sprint[] {
  const active = sprints.filter((s) => s.active);
  if (active.length || sprints.some((s) => s.state || s.starts_on || s.ends_on)) return active;
  const byName = [...sprints].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return byName.slice(-1);
}

export interface Project {
  id: string;
  key: string;
  name: string;
  releases: { id: string; name: string; status: string; archived?: boolean }[];
  /** Sprints by start date; `active` when Jira says so or today is inside its dates. */
  sprints?: Sprint[];
  velocity?: Velocity;
  /** The active Product Goal, or null. */
  productGoal?: ProductGoal | null;
  /** The caller's project role ("QA", "Workspace admin") and what it lets them do. */
  role?: string | null;
  permissions?: Permission[];
}

/** What a project role can allow, like a Jira permission scheme. */
export type Permission =
  | 'browse' | 'create_items' | 'edit_items' | 'transition_items' | 'manage_releases' | 'manage_plan'
  | 'manage_tests' | 'approve_tests' | 'manage_runs' | 'execute_tests' | 'administer';

/** True when the open project lets the caller do this; true before the project has loaded its permissions. */
/** A part of Trace that a workspace can turn on and off. */
export interface FeatureSwitch {
  id: string;
  name: string;
  about: string;
  on: boolean;
  changedBy: string | null;
  changedAt: string | null;
}

export const can = (project: Project | null | undefined, p: Permission) => !project?.permissions || project.permissions.includes(p);

export interface ProjectRole {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  position: number;
  /** People, and groups, given this role. */
  members: number;
  groups: number;
}

export interface ProjectMember {
  user_id: string;
  name: string;
  email: string;
  workspace_role: string;
  /** Null when the person is blocked. */
  role_id: string | null;
  added_by: string;
  added_at: string;
  blocked: boolean;
  expires_at: string | null;
  ended: boolean;
}

export interface ProjectGroup {
  group_id: string;
  name: string;
  description: string;
  role_id: string;
  expires_at: string | null;
  ended: boolean;
  people: number;
}

/** A group of people in the workspace. Who is in it shows only to admins. */
export interface Group {
  id: string;
  name: string;
  description: string;
  people: number;
  members: { id: string; name: string; email: string }[] | null;
  canEdit: boolean;
}

/** The rule that lets someone into a project, or keeps them out. */
export type AccessVia = 'owner' | 'blocked' | 'ended' | 'person' | 'group' | 'everyone' | 'none';

export interface AccessCheck {
  person: { id: string; name: string; email: string; workspaceRole: string };
  canOpen: boolean;
  via: AccessVia;
  role: string;
  permissions: Permission[];
  expiresAt: string | null;
  reason: string;
}

export interface AccessOverview {
  projects: { key: string; name: string; access: 'open' | 'private' }[];
  people: {
    id: string; name: string; email: string; workspaceRole: string;
    access: Record<string, { via: AccessVia; role: string; canOpen: boolean; expiresAt: string | null }>;
  }[];
}

export interface ProjectAccess {
  key: string;
  access: 'open' | 'private';
  defaultRoleId: string | null;
  roles: ProjectRole[];
  members: ProjectMember[];
  groups: ProjectGroup[];
  permissions: { id: Permission; label: string; group: string; help: string }[];
  me: { role: string; permissions: Permission[] } | null;
}

export interface Readiness {
  score: number;
  verdict: 'go' | 'no-go';
  coverage: number;
  passRate: number;
  defectHealth: number;
  reasons: string[];
}

/** One entry in a person's notification inbox. */
export interface Notice {
  id: string;
  kind: 'assigned' | 'unassigned' | 'qa' | 'reported' | 'updated' | 'defect' | 'overdue' | string;
  title: string;
  ref: string | null;
  /** Set instead of `ref` when it is about a release. */
  releaseId?: string | null;
  projectKey: string | null;
  actor: string | null;
  at: string;
  read: boolean;
  /** Whether it was also emailed: none, pending (being retried), sent or failed. */
  email: 'none' | 'pending' | 'sent' | 'failed';
  emailError: string | null;
}

export interface NoticeSettings {
  email: boolean;
  timeZone: string | null;
  /** False when the server has no SMTP_URL, so nothing is emailed. */
  emailReady: boolean;
}

export interface Me {
  account: { id: string; email: string; name: string };
  authMethod: 'password' | 'google' | 'microsoft' | 'saml';
  workspaces: { id: string; name: string; role: string; user_id: string; sso_required: boolean; mfa_required: boolean; /** It requires two-step sign-in, and this person has none. */ mfa_missing: boolean }[];
}

export interface TwoStepStatus {
  /** False when the server has no TRACE_SECRET_KEY. */
  available: boolean;
  on: boolean;
  since: string | null;
  recoveryLeft: number;
}

/** Whether a sign-in failed only for want of the second step's code. */
export const needsCode = (e: unknown) => !!(e as { needsCode?: boolean }).needsCode;

/** Google, Microsoft and SAML sign-in buttons this server offers. */
export async function ssoProviders(): Promise<{ id: string; name: string }[]> {
  const res = await fetch('/v1/auth/sso');
  return res.ok ? (await res.json()).providers : [];
}

/** Calls a sign-in route that needs no session. */
async function publicPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/v1/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error([answer.message ?? res.statusText].flat().join(', ')), { needsCode: answer.needsCode });
  return answer as T;
}

/** True when the server can email a link to someone who forgot their password. */
export async function passwordEmail(): Promise<boolean> {
  const res = await fetch('/v1/auth/sso');
  return res.ok ? !!(await res.json()).passwordEmail : false;
}
export const forgotPassword = (email: string) => publicPost<{ ok: boolean }>('forgot', { email });
/** Whose invite or password link this is. */
export const linkOwner = (token: string) => publicPost<{ email: string; name: string; reset: boolean }>('link', { token });
/** Sets the password with an invite or password link and returns a session token. */
export const acceptInvite = (token: string, password: string, code?: string) =>
  publicPost<{ token: string }>('accept-invite', { token, password, code }).then((r) => r.token);

/** Swaps the one-time code from a Google, Microsoft or SAML sign-in for a session token. */
export async function ssoExchange(code: string): Promise<string> {
  const res = await fetch('/v1/auth/sso/exchange', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message ?? res.statusText);
  return body.token;
}

export interface AuditEvent {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  details: Record<string, unknown>;
  ip: string | null;
  user_agent: string | null;
  account_event: boolean;
}

/** Signs in and returns a session token. */
export const login = (email: string, password: string, code?: string) =>
  publicPost<{ token: string }>('login', { email, password, code }).then((r) => r.token);

export interface Criterion {
  id: string;
  text: string;
  covered_by: { ref: string; title: string }[];
}

export interface ItemLink {
  kind: 'pull_request' | 'commit' | 'branch' | 'build' | 'deployment';
  url: string;
  title: string;
  /** Pull requests: open, draft, merged, closed. Branches: open, deleted. Builds: running, passed, failed,
   * cancelled, skipped. Deployments: deploying, deployed, failed, inactive. Commits: pushed. */
  state: string;
  author: string | null;
  repo: string;
  updated_at?: string;
}

/** TestRail's statuses, plus Skipped from CI. */
export type ResultStatus = 'passed' | 'blocked' | 'retest' | 'failed' | 'untested' | 'skipped';

export interface FeatureNode {
  name: string;
  /** "" for cases with no feature. */
  path: string;
  own: number;
  total: number;
  children: FeatureNode[];
}

export type CaseStatus = 'draft' | 'review' | 'approved' | 'deprecated';
export type CasePriority = 'low' | 'medium' | 'high' | 'critical';
export type CaseTemplate = 'steps' | 'text';
export const CASE_TYPES = [
  'acceptance', 'accessibility', 'automated', 'compatibility', 'destructive', 'functional', 'other',
  'performance', 'regression', 'security', 'smoke', 'usability',
] as const;
export const CASE_STATUS_NAMES: Record<CaseStatus, string> = { draft: tr('Draft'), review: tr('In review'), approved: tr('Approved'), deprecated: tr('Deprecated') };

export interface TestStep {
  action: string;
  expected?: string;
  /** Test data for the step, as Zephyr has it. */
  data?: string;
  /** The shared set the step came from, and its place in it. */
  shared?: string;
  part?: number;
}

/** Steps that several test cases use, written once. */
export interface SharedSteps {
  id: string;
  title: string;
  steps: TestStep[];
  /** How many test cases use them. */
  cases: number;
  updated_by: string;
  updated_at: string;
}

/** Test data: the case's steps repeat for every row, with `{column}` replaced by the row's value. */
export interface DataTable {
  columns: string[];
  rows: string[][];
}

/** One row of a test's data in a run, with its own result. */
export interface DataRowResult {
  position: number;
  cells: [string, string][];
  status: ResultStatus;
  message: string | null;
  recorded_by: string | null;
  recorded_at: string | null;
}

export interface TestCaseRow {
  ref: string;
  title: string;
  feature: string;
  preconditions: string;
  steps: TestStep[];
  data_table: DataTable | null;
  automation_key: string | null;
  tags: string[];
  /** Stories and epics the case is mapped to. */
  items: string[];
  template: CaseTemplate;
  case_type: string;
  priority: CasePriority;
  estimate_minutes: number | null;
  objective: string;
  steps_text: string;
  expected_text: string;
  status: CaseStatus;
  created_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_at?: string;
  updated_at?: string;
  /** Deleted cases are hidden and can be restored, as TestRail's "Display Deleted Test Cases". */
  deleted_at?: string | null;
  deleted_by?: string | null;
}

/** A project's rules for writing test cases. */
export interface CaseRules {
  enforced: boolean;
  everyStepExpected: boolean;
  requireReference: boolean;
  requireReview: boolean;
  approvedOnlyInRuns: boolean;
  separateReviewer: boolean;
}

/** The writing fields a case form sends. */
export interface CaseFields {
  title?: string;
  feature?: string;
  preconditions?: string;
  steps?: TestStep[];
  template?: CaseTemplate;
  type?: string;
  priority?: CasePriority;
  estimate?: string;
  objective?: string;
  stepsText?: string;
  expectedText?: string;
  dataTable?: DataTable | null;
}

export interface TestCaseDetail extends Omit<TestCaseRow, 'items'> {
  items: { ref: string; title: string; type: string }[];
  covers: { ref: string; title: string; criterion: string }[];
}

/** A story's, epic's or task's tests, each with its latest result and where it came from. */
export interface ItemTests {
  item: string;
  tests: {
    ref: string;
    title: string;
    feature: string;
    mapped: boolean;
    /** Children (an epic's stories) the test reaches the item through. */
    via: string[];
    status: ResultStatus;
    last: { run: string; runName: string; source: string; commit: string | null; message: string | null; by: string; at: string } | null;
  }[];
  summary: { total: number; passed: number; failed: number; blocked: number; retest: number; untested: number };
}

export interface RunTest {
  run: string;
  case: TestCaseDetail;
  result: { status: ResultStatus; message: string | null; duration_ms: number | null; recorded_by: string | null; recorded_at: string | null };
  /** One for each row of the case's test data; none when it has no data. */
  rows: DataRowResult[];
  results: { status: ResultStatus; row: string | null; message: string | null; durationMs: number | null; by: string; at: string }[];
  otherRuns: { run: string; name: string; status: ResultStatus; at: string }[];
}

export type RiskLevel = 'high' | 'medium' | 'low';

/** What an item's linked commits and pull requests changed, and what to test. */
export interface CodeSummary {
  item: string;
  summary: string;
  level: RiskLevel;
  risks: { title: string; level: RiskLevel; evidence: string }[];
  areas: { name: string; files: number }[];
  files: { path: string; commits: number }[];
  testsToRun: { ref: string; title: string; reasons: string[] }[];
  untestedCriteria: string[];
  criteriaCheck: { criterion: string; status: 'addressed' | 'unclear' | 'not_seen'; note: string }[];
  testIdeas: { title: string; why: string }[];
  counts: { commits: number; pullRequests: number; merged: number; open: number; files: number };
  aiWritten: boolean;
  model: string | null;
  writtenBy: string;
  writtenAt: string;
  /** Code was linked or unlinked since this summary was written. */
  outdated: boolean;
}

export interface CommitSuggestion {
  ref: string;
  title: string;
  score: number;
  confidence: 'high' | 'medium' | 'low';
  reasons: string[];
}

/** A pushed commit that named no item, waiting for a person to link it. */
/** A commit that named no item but most likely belongs to this one, shown in its Development panel. */
export interface SuggestedCommit {
  id: string;
  sha: string;
  repo: string;
  branch: string | null;
  url: string;
  message: string;
  author: string | null;
  pushedAt: string;
  confidence: 'high' | 'medium' | 'low';
  reasons: string[];
  via: 'ai' | 'rules';
  /** Another item the rules rank higher, if any. */
  betterFit: string | null;
}

export interface UnlinkedCommit {
  id: string;
  sha: string;
  repo: string;
  branch: string | null;
  url: string;
  message: string;
  author: string | null;
  files: string[];
  pushedAt: string;
  resolution: 'linked' | 'ignored' | null;
  linkedRef: string | null;
  suggestions: CommitSuggestion[];
  ai: { ref: string | null; title: string | null; confidence: 'high' | 'medium' | 'low'; reason: string; model: string } | null;
}

export interface ItemDetail extends WorkItem {
  description: string;
  /** Whether the caller starred it, to find under For you. */
  starred?: boolean;
  criteria: Criterion[];
  links: ItemLink[];
  subtasks: Subtask[];
  /** Jira-style issue links, each read from this item's side ("is blocked by WEB-4"). */
  issue_links?: IssueLink[];
  /** Bugs found in this item: under it, or linked as "found in". */
  bugs?: BugRow[];
  /** An epic's child work items, each with its own subtask and bug progress. */
  children?: ChildRow[];
  /** The checklists its type has (Definition of Ready, Definition of Done), with what is ticked. */
  checklists?: ItemChecklist[];
}

export interface ItemChecklist {
  id: string;
  name: string;
  items: { text: string; done: boolean; by: string | null; at: string | null }[];
}

/** A project's custom field, such as "QA Task Type". */
export interface CustomField {
  id: string;
  name: string;
  /** `long` is a paragraph, and `multi` takes several of its options. */
  kind: 'text' | 'long' | 'select' | 'multi' | 'number' | 'url' | 'date' | 'user';
  options: string[];
  item_types: string[];
  position: number;
}

/** A field of the Create window. */
export interface FormField {
  /** A built-in field's name, or a custom field's id. */
  id: string;
  place: 'main' | 'more' | 'hidden';
  required: boolean;
  default?: string | number | string[];
}
export interface CreateForm { typeId: string; configured: boolean; fields: FormField[] }
export interface CreateForms {
  forms: CreateForm[];
  fields: CustomField[];
  /** Whether Jira is connected, so the forms can be copied from it. */
  jira: boolean;
}
export interface CopiedForms { projectKey: string; types: string[]; skippedTypes: string[]; added: string[]; updated: string[]; warnings: string[] }

/** Custom field values by field id or name; null clears one. */
export type FieldValues = Record<string, string | number | string[] | null>;

/** A new work item, as the API takes it. */
export interface ItemDraft {
  type?: string; issueType?: string; parentRef?: string; title: string; status?: Status; state?: string; priority?: string; severity?: string;
  assigneeId?: string; qaAssigneeId?: string; reporterId?: string; startDate?: string; dueDate?: string; description?: string; labels?: string[];
  components?: string[]; sprintId?: string; releaseId?: string; storyPoints?: number; estimate?: string; criteria?: string[]; fields?: FieldValues;
}

export interface Checklist {
  id: string;
  name: string;
  items: string[];
  item_types: string[];
  position: number;
}

export interface WorkSettings {
  resolutions: string[];
  personWipLimit: number | null;
  sprintDoneStates: string[];
}

export interface WipReport {
  personLimit: number | null;
  people: { id: string; name: string; email: string; open: number; refs: string[]; over: boolean }[];
}

export interface FlowReport {
  days: number;
  from: string;
  to: string;
  query: string;
  items: number;
  states: {
    state: string;
    stage: Status | null;
    side: boolean;
    items: number;
    entries: number;
    totalHours: number;
    avgHours: number;
    medianHours: number;
    now: number;
    reentered: number;
  }[];
  loops: { ref: string; title: string; state: string | null; loops: Record<string, number>; total: number; hours: Record<string, number> }[];
}

/** Settings for a status's entry checks; empty lists mean all or any. */
export interface CheckOptions {
  subtaskTypes?: string[];
  skipTitles?: string[];
  links?: string[];
  fields?: string[];
  checklists?: string[];
}

/** What a move adds: a note saying why, field values, a resolution. */
export interface MoveExtras {
  note?: string;
  resolution?: string;
  fields?: FieldValues;
  releaseId?: string;
  assigneeId?: string;
  storyPoints?: number;
  dueDate?: string;
  description?: string;
}

export interface IssueLink {
  id: string;
  link_type: string;
  label: string;
  outward: boolean;
  ref: string;
  title: string;
  type: WorkItem['type'];
  status: Status;
  state: string | null;
  issue_type: string | null;
  priority: string;
  state_id?: string | null;
  assignee?: string | null;
}

/** One status an item could move to, and why it can't now (Jira workflow conditions and validators). */
export interface ItemTransition {
  id: string;
  name: string;
  stage: Status;
  current: boolean;
  allowed: boolean;
  reason: string | null;
  /** A side status (Blocked, On Hold). */
  side?: boolean;
  /** Whether the item's issue type uses this status. */
  for_type?: boolean;
  /** The status the item came from, before a side status: it can go back. */
  back?: boolean;
  /** What the move will ask for: a note, and fields now empty (built-in names or custom field ids). */
  asks?: { note: boolean; fields: { id: string; name: string }[] };
}

export interface WorkflowMove {
  from: string;
  to: string;
  /** Only items with one of these labels may take it. */
  labels?: string[];
  /** Only items of these issue types (ids). */
  item_types?: string[];
  /** Only people in these project roles (ids). */
  roles?: string[];
}

export interface WorkflowTransitions {
  enforced: boolean;
  states: {
    id: string; name: string; stage: Status; enter_roles: string[]; enter_checks: string[];
    options: CheckOptions; item_types: string[]; side: boolean;
  }[];
  transitions: WorkflowMove[];
  checks: { id: string; label: string }[];
  /** What `fields_set` can ask for: built-in fields, then custom fields. */
  fields: { id: string; name: string }[];
  checklists: { id: string; name: string }[];
  linkLabels: string[];
}

export interface BugRow {
  ref: string;
  title: string;
  status: Status;
  state: string | null;
  severity: string | null;
  priority: string;
  assignee: string | null;
}

export interface ChildRow {
  ref: string;
  title: string;
  type: WorkItem['type'];
  status: Status;
  state: string | null;
  issue_type: string | null;
  assignee: string | null;
  subtasks_total: number;
  subtasks_done: number;
  open_bugs: number;
}

export interface JiraSettings {
  serverReady: boolean;
  connected: boolean;
  site: string | null;
  email: string | null;
  tokenHint: string | null;
  accountName: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface TestRailSettings {
  serverReady: boolean;
  connected: boolean;
  site: string | null;
  email: string | null;
  keyHint: string | null;
  accountName: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface TestRailProject {
  id: number;
  name: string;
  suites: { id: number; name: string }[];
}

export interface SyncState {
  id: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  query: string;
  total: number | null;
  fetched: number;
  created: number;
  /** Issues copied before that changed in Jira since, brought up to date. */
  updated: number;
  skipped: number;
  cursor: string | null;
  /** On a later run: new issues are after this key, changed ones were updated since `since`. */
  afterKey: string | null;
  since: string | null;
  warnings: string[];
  error: string | null;
  startedBy: string;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface ImportReport {
  source: 'jira' | 'jira-api' | 'testrail' | 'testrail-api' | 'testrail-runs';
  /** TestRail runs: results brought in, and Jira bugs linked to the result that found them. */
  results?: number;
  linkedDefects?: number;
  fetched?: number;
  suites?: string[];
  dryRun: boolean;
  created: number;
  /** Jira issues copied before and changed in Jira since. */
  updated?: number;
  skipped: number;
  createdReleases: string[];
  createdSprints: string[];
  mapping: Record<string, string>;
  warnings: string[];
}

export interface GithubSettings {
  serverReady: boolean;
  configured: boolean;
  webhookPath: string;
  secret?: string;
  /** After a new secret: how many webhooks Trace made got it, and which it could not update. */
  repositories?: { updated: number; failed: string[] };
}

/** A GitHub repository connected to a project; Trace made its webhook and keeps it healthy. */
export interface ConnectedRepo {
  id: string;
  /** An organization webhook covers every repository in it. */
  kind: 'repo' | 'org';
  repo: string;
  htmlUrl: string;
  defaultBranch: string | null;
  webhookUrl: string;
  hookId: number;
  health: 'waiting' | 'healthy' | 'failing' | 'missing' | 'token';
  healthDetail: string | null;
  checkedAt: string | null;
  lastDeliveryAt: string | null;
  lastEvent: string | null;
  connectedBy: string;
  connectedAt: string;
  /** Bringing in past pull requests, branches and commits: how it went, once started. */
  backfill: { state: 'running' | 'done' | 'failed'; detail: string | null; at: string } | null;
}

/** A repository the token can see, offered when an organization webhook isn't possible. */
export interface BrowsedRepo {
  fullName: string;
  private: boolean;
  archived: boolean;
  /** False when the token has no admin rights there, so it can't add a webhook; null when GitHub didn't say. */
  admin: boolean | null;
  pushedAt: string | null;
  connectedTo: string | null;
  here: boolean;
}

/** Where to copy a project: signed in with a password, or with a token made there. */
export interface ConnectCopy {
  url: string; email?: string; password?: string; code?: string; session?: string; token?: string; workspace?: string; key?: string;
}

/** The other Trace a project is copied to, and how the last copy went. */
export interface CopyTo {
  serverReady: boolean;
  target: {
    url: string; tokenHint: string; workspace: string; account: string; key: string;
    status: 'ready' | 'running' | 'done' | 'failed' | 'stopped';
    total: number; sent: number; error: string | null; startedAt: string | null; finishedAt: string | null;
    report: {
      created: number; updated: number; removed: number; files: number; more: number;
      kept: string[]; renumbered: string[]; warnings: string[];
    } | null;
  } | null;
}

/** One of Trace's tunnels. `control`: it can be turned on and off in the app (Trace on a Mac, without Docker). */
export type Tunnel = { control?: boolean } & ({ state: 'off'; problem?: string } | { state: 'starting' } | { state: 'ready'; url: string });

export interface RepoSettings {
  serverReady: boolean;
  /** Where GitHub will post, from the server's PUBLIC_URL. */
  webhookUrl: string;
  /** False for localhost and private addresses, which GitHub cannot reach. */
  reachable: boolean;
  /** Trace's own tunnel (docker compose --profile tunnel): a public https address for GitHub. */
  tunnel: Tunnel;
  events: string[];
  repositories: ConnectedRepo[];
}

export interface TestDraft {
  id: string;
  status: 'pending' | 'accepted' | 'rejected';
  model: string;
  createdBy: string;
  title: string;
  preconditions: string;
  steps: { action: string; expected: string }[];
  criteria: number[];
  kind: 'happy_path' | 'negative' | 'edge_case' | 'boundary' | 'never';
}

/** Where a ticket's requirement was read from. */
export interface RequirementSource {
  kind: 'ticket' | 'parent' | 'linked_item' | 'page' | 'notes';
  label: string;
  ref?: string | null;
  chars: number;
  /** The start of the text, in a preview. */
  text?: string;
}

export interface RequirementPreview {
  item: string;
  title: string;
  type: string;
  criteria: string[];
  jiraKey: string | null;
  sources: RequirementSource[];
  skipped: { label: string; reason: string }[];
}

export interface GateFinding {
  level: 'fail' | 'warn';
  rule: string;
  message: string;
  case?: number;
}

/** A test design: the requirement as understood, and the gate's verdict on the cases. */
export interface TestDesign {
  id: string;
  item: string;
  model: string;
  createdBy: string;
  createdAt: string;
  sources: { read: RequirementSource[]; skipped: { label: string; reason: string }[]; surfaces: string[] };
  analysis: {
    summary: string;
    actor: string;
    acceptance_criteria: { id: string; text: string; derived: boolean; source: string }[];
    business_rules: { id: string; text: string; source: string }[];
    must_never_happen: { id: string; text: string; why: string }[];
    open_questions: string[];
    assumptions: string[];
  };
  gate: {
    verdict: 'PASS' | 'FAIL';
    findings: GateFinding[];
    coverage: { id: string; text: string; kind: 'ac' | 'br' | 'nv'; cases: number }[];
  };
}

export interface DesignedDraft extends TestDraft {
  designId: string;
  priority: 'high' | 'medium' | 'low';
  tracesTo: string[];
  oracle: { kind: 'ac' | 'br' | 'never' | 'observed'; ref: string; question: string };
  motivatingRisk: string;
  findings: { level: 'fail' | 'warn'; rule: string; message: string }[];
  caseRef?: string | null;
}

export interface DesignRequest {
  pages?: string[];
  notes?: string;
  surfaces?: string[];
}

export interface RecentDesign {
  item: string;
  title: string;
  type: string;
  at: string;
  by: string;
  verdict: 'PASS' | 'FAIL';
  pending: number;
  accepted: number;
}

export interface MarketApp {
  id: string;
  name: string;
  publisher: string;
  category: string;
  summary: string;
  description: string;
  docs?: string;
  kind: 'webhook' | 'builtin';
  format?: string;
  url?: { label: string; placeholder: string; hosts: string[] };
  defaultEvents: string[];
  setup: string[];
  opens?: 'project-settings' | 'test-runs' | 'ai-key' | 'docs';
  installs: number;
  status: { on: boolean; label: string } | null;
}

export interface AppEventType {
  type: string;
  group: string;
  label: string;
}

export interface AppInstall {
  id: string;
  appId: string;
  appName: string;
  name: string;
  urlHint: string;
  signed: boolean;
  events: string[];
  projects: string[];
  enabled: boolean;
  createdBy: string;
  createdAt: string;
  lastDelivery: { status: 'pending' | 'delivered' | 'failed'; code: number | null; at: string } | null;
  failing: number;
  signingSecret?: string | null;
}

export type RuleTrigger =
  | { on: 'item.created' | 'item.assigned' | 'item.claimed' | 'item.linked' | 'test.failed' }
  | { on: 'item.changed'; fields: string[] }
  | { on: 'item.transitioned'; to: string }
  | { on: 'run.completed'; onlyFailed: boolean }
  | { on: 'schedule'; every: '15m' | 'hour' | 'day'; query: string };

export interface RuleSetFields {
  state?: string;
  status?: string;
  priority?: string;
  severity?: string;
  assignee?: string;
  addLabels?: string[];
  removeLabels?: string[];
}

export type RuleAction =
  | { do: 'set'; target: 'item' | 'parent'; if: string; fields: RuleSetFields; forwardOnly?: boolean }
  | {
      do: 'create'; type: string; issueType?: string; title: string; description?: string; underItem: boolean;
      priority?: string; severity?: string; labels?: string[]; assignee?: string;
    }
  | { do: 'notify'; installId: string; message: string };

export interface RuleInput {
  name: string;
  description?: string;
  projects: string[];
  trigger: RuleTrigger;
  condition: string;
  actions: RuleAction[];
  enabled?: boolean;
}

export interface AutomationRule extends RuleInput {
  id: string;
  enabled: boolean;
  summary: string;
  runs: number;
  createdBy: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastRun: { status: 'done' | 'failed'; at: string; ref: string; error: string | null } | null;
}

export interface RuleRun {
  id: string;
  trigger: string;
  ref: string;
  status: 'done' | 'no_match' | 'failed';
  actions: { do: string; target: string; result: string }[];
  error: string | null;
  ms: number;
  at: string;
}

export interface RuleTemplate {
  id: string;
  group: string;
  summary: string;
  needsApp?: boolean;
  rule: Omit<RuleInput, 'projects'>;
}

export interface AppDelivery {
  id: string;
  event: string;
  ref: string;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  code: number | null;
  error: string | null;
  ms: number | null;
  createdAt: string;
  finishedAt: string | null;
  nextAt: string | null;
}

export interface SendResult {
  status: 'pending' | 'delivered' | 'failed';
  code: number | null;
  error: string | null;
  ms: number;
}

export interface AiSettings {
  serverReady: boolean;
  configured: boolean;
  model: string;
  keyHint: string | null;
  /** For admins: the most tokens the workspace may use in a month (null is no limit), and what it has used. */
  monthlyTokenLimit?: number | null;
  tokensThisMonth?: number;
}

/** Why a person turned an AI draft down. */
export type RejectReason = 'wrong' | 'vague' | 'duplicate' | 'not_needed' | 'other';

/** What became of a text Claude wrote for a person. */
export type AiOutcome = 'used' | 'edited' | 'not_used';

/** A text from Claude, and the request it came from; null when the request could not be recorded. */
export interface AiText {
  text: string;
  callId: string | null;
}

export interface AiUsageNumbers {
  calls: number;
  failed: number;
  retried: number;
  hidden: number;
  p50Ms: number | null;
  p95Ms: number | null;
  inputTokens: number;
  outputTokens: number;
  decisions: { unchanged: number; edited: number; rejected: number };
  /** Kept, changed or not, of everything decided; low and high are its 95% range. */
  kept: { value: number; low: number; high: number } | null;
}

export interface AiUsageFeature extends AiUsageNumbers {
  feature: string;
  errors: { error: string; count: number }[];
  reasons: { reason: RejectReason | 'none'; count: number }[];
  versions: (AiUsageNumbers & { promptVersion: string; model: string; since: string })[];
  comparison: 'better' | 'worse' | 'no_clear_difference' | 'too_few' | null;
}

export interface AiUsage {
  days: number;
  minDecisions: number;
  features: AiUsageFeature[];
  rejections: { item: string; title: string; reason: RejectReason; note: string | null; at: string }[];
}

export interface SearchHit {
  ref: string;
  type: WorkItem['type'];
  title: string;
  status: Status;
  state?: string | null;
  issue_type?: string | null;
  components?: string[];
  priority: string;
  severity: string | null;
  assignee: string | null;
  release: string | null;
  sprint: string | null;
  coverage: 'none' | 'partial' | 'full' | null;
  claimed_by: string | null;
}

export interface SavedQuery {
  id: string;
  name: string;
  query: string;
  shared: boolean;
  count?: number | null;
}

export interface RunPoint {
  ref: string;
  name: string;
  source: 'manual' | 'ci' | 'testrail';
  passed: number;
  failed: number;
  other: number;
  untested: number;
}

export interface Dashboard {
  project: { key: string; name: string };
  /** The running sprint; null when none runs, and then every list is empty. */
  sprint: {
    id: string; name: string; goal: string; startsOn: string | null; endsOn: string | null;
    items: number; doneItems: number; points: number; donePoints: number;
  } | null;
  /** The sprint's items that moved to done, changed, were added, or fall due, around today. */
  counts: { completed: number; updated: number; created: number; dueSoon: number };
  /** The project's own statuses in board order, with the sprint's items in each. */
  states: { name: string; stage: Status; n: number }[];
  priorities: Record<string, number>;
  types: { name: string; base: WorkItem['type']; subtask: boolean; n: number }[];
  /** Everyone with work in the sprint; `id` is null for unassigned work. */
  workload: { id: string | null; name: string; email: string | null; n: number }[];
  epics: { ref: string; title: string; done: number; inProgress: number; todo: number }[];
  activity: {
    actor: string; action: string; changes: Record<string, { from: unknown; to: unknown } | unknown>; at: string;
    ref: string; title: string; state: string | null; stage: Status | null;
  }[];
  openBugs: Record<string, number>;
  storyCoverage: Record<string, number>;
  runs: RunPoint[];
  mostFailing: { ref: string; title: string; failures: number; passes: number }[];
  possiblyFlaky: string[];
  claims: { holder: string; n: number }[];
}

export interface RunSummary {
  ref: string;
  name: string;
  source: 'manual' | 'ci' | 'testrail' | 'browser';
  commit_sha: string | null;
  created_at: string;
  passed: number;
  failed: number;
  other: number;
  untested: number;
  triaged: boolean;
}

/** Result counts of a run or a milestone, by TestRail status. */
export interface StatusCounts {
  total: number;
  passed: number;
  blocked: number;
  retest: number;
  failed: number;
  skipped: number;
  untested: number;
}

export interface RunRow extends StatusCounts {
  ref: string;
  name: string;
  source: 'manual' | 'ci' | 'testrail' | 'browser';
  open: boolean;
  milestone: string | null;
  created_at: string;
  /** The test plan the run belongs to, such as SHOP-PLAN-1. */
  plan?: string | null;
  created_by?: string | null;
}

/** A TestRail test plan: several runs started together, with their combined progress. */
export interface RunPlan extends StatusCounts {
  ref: string;
  name: string;
  description: string | null;
  milestone: string | null;
  release_id: string | null;
  created_by: string;
  created_at: string;
  open: boolean;
  closed_by: string | null;
  closed_at: string | null;
  runs: RunRow[];
}

/** A project's own result status, such as Flaky or N/A, counted as one of the built-in ones. */
export interface ResultStatusDef {
  id: string;
  name: string;
  color: string;
  counts_as: Exclude<ResultStatus, 'untested'>;
  position: number;
  active: boolean;
  used?: number;
}

export interface CaseTestRow {
  run: string; runName: string; source: string; closed: boolean; milestone: string | null; plan: string | null;
  status: ResultStatus; custom: { name: string; color: string } | null; message: string | null;
  by: string | null; at: string | null; durationMs: number | null; assignee: string | null;
}

export interface CaseResults {
  tests: CaseTestRow[];
  defects: { ref: string; title: string; status: string; severity: string | null; at: string; run: string }[];
}

export interface CaseHistoryRow {
  action: string; by: string; at: string; changes: Record<string, unknown>; run: string | null;
}

export interface ComparisonReport {
  runs: { ref: string; name: string; created_at: string; source: string }[];
  cases: {
    ref: string; title: string; feature: string; trend: 'regressed' | 'fixed' | 'changed' | 'same' | 'untested';
    results: Record<string, { status: ResultStatus; custom: { name: string; color: string } | null }>;
  }[];
  totals: { regressed: number; fixed: number; changed: number };
}

type Dist = { value: string; count: number }[];
export interface DistributionReport {
  cases: { type: Dist; priority: Dist; status: Dist; section: Dist; automated: Dist; latest: Dist };
  results: { assignee: Dist; custom: Dist };
}

export interface ActivityReport {
  days: number;
  perDay: { day: string; created: number; changed: number; results: number; failed: number }[];
  people: { actor: string; created: number; changed: number; results: number; passed: number; failed: number }[];
  cases: { ref: string; title: string; action: string; by: string; at: string }[];
}

export type BulkCaseAction = 'move' | 'copy' | 'update' | 'delete' | 'undelete';

export interface Milestone extends StatusCounts {
  id: string;
  name: string;
  target_date: string | null;
  status: 'planned' | 'released';
  openRuns: number;
  completedRuns: number;
  runs: RunRow[];
}

export interface TestOverview {
  totals: { cases: number; automated: number; features: number; open_runs: number; completed_runs: number };
  openRuns: RunRow[];
  completedRuns: RunRow[];
  milestones: Milestone[];
  activity: { day: string; passed: number; blocked: number; retest: number; failed: number }[];
  recent: { status: string; by: string; at: string; message: string | null; title: string; caseRef: string; runRef: string; runName: string }[];
}

export interface TodoList {
  userId: string;
  people: { id: string; name: string; email: string; untested: number; retest: number }[];
  unassigned: number;
  tests: { caseRef: string; title: string; feature: string; status: string; runRef: string; runName: string }[];
}

// ---- QA practice: case review, test plans and sign-off, exploratory charters ----

export type Tier = 'high' | 'medium' | 'low';

export interface CaseFinding {
  code: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface OwedCheck {
  rule: string;
  ruleTitle: string;
  check: string;
  label: string;
  coveredBy: string | null;
}

export interface CaseReview {
  summary: { cases: number; clean: number; errors: number; warnings: number; duplicates: number; owedChecks: number; missingChecks: number };
  weak: { ref: string; title: string; feature: string; findings: CaseFinding[] }[];
  duplicates: { a: { ref: string; title: string }; b: { ref: string; title: string }; score: number }[];
  owed: { ref: string; title: string; tier: Tier; criteria: { criterion: string; checks: OwedCheck[] }[] }[];
}

export interface PlanText {
  scope: string;
  approach: string;
  environments: string;
  entry_criteria: string;
  exit_criteria: string;
  out_of_scope: string;
}

export interface TestPlan {
  release: { id: string; name: string; target_date: string | null; status: string };
  plan: PlanText & { saved: boolean; updatedBy: string | null; updatedAt: string | null };
  summary: { items: number; high: number; medium: number; low: number; cases: number; passed: number; failed: number; notRun: number; gaps: number };
  items: {
    ref: string; type: string; title: string; status: string; tier: Tier; why: string[]; rules: string[];
    criteria: number; untestedCriteria: number; cases: number; passed: number; failed: number; blocked: number; retest: number; notRun: number;
    owed: number; missing: (OwedCheck & { criterion: string })[]; sessions: number; sessionsDone: number; openBugs: number;
  }[];
  gaps: { kind: string; ref: string; text: string }[];
  checklist: { id: string; label: string; ok: boolean; detail: string }[];
  status: 'draft' | 'signed_off' | 'changed';
  signoff: { by: string; name: string; at: string; note: string; unmet: string[]; resultsSince: number } | null;
}

export interface Charter {
  id: string;
  kind: string;
  title: string;
  explore: string;
  with: string;
  discover: string;
  setup: string;
  ideas: string[];
  timeBox: number;
  status: 'planned' | 'in_progress' | 'done';
  notes: string;
  startedAt: string | null;
  endedAt: string | null;
  itemRef: string | null;
  itemTitle: string | null;
  milestone: string | null;
  tester: { id: string; name: string } | null;
  createdBy: string;
  createdAt: string;
}

export interface CharterList {
  summary: { planned: number; inProgress: number; done: number; minutes: number };
  sessions: Charter[];
  suggestions: { itemRef: string; itemTitle: string; tier: Tier; kind: string; title: string; why: string; timeBox: number; charter: string }[];
  kinds: { kind: string; title: string }[];
}

/** What a run, or every run of a milestone, adds up to. Worked out by fixed rules, in the reader's time zone. */
export interface Insight {
  runs: (StatusCounts & { ref: string; name: string; source: string; open: boolean; created_at: string; rerunOf: string | null })[];
  counts: StatusCounts;
  /** Results a later rerun took the place of. */
  replaced: number;
  due: string | null;
  progress: {
    /** Tests left at the end of each day. The first point is the start. */
    points: { day: string; left: number }[];
    startedOn: string;
    left: number;
    done: number;
    perDay: number | null;
    idleDays: number;
    forecast: {
      state: 'empty' | 'not_started' | 'closed' | 'done' | 'stalled' | 'late' | 'on_track' | 'unknown';
      date: string | null;
      daysNeeded: number | null;
    };
    effort: { ms: number; known: number; of: number };
  };
  custom: { name: string; color: string; count: number }[];
  activity: { days: ActivityDay[]; total: number; recent: RecentResult[] };
  defects: TestDefect[];
  testers: { people: { name: string; results: number; failed: number; assigned: number; left: number }[]; unassigned: number };
  sections: ({ section: string } & StatusCounts)[];
  attention: Record<'failed' | 'blocked' | 'left', { total: number; list: AttentionTest[] }>;
}
export type ActivityDay = { day: string } & Record<'passed' | 'failed' | 'blocked' | 'retest' | 'skipped', number>;
export interface RecentResult {
  caseRef: string; title: string; status: ResultStatus; at: string; by: string; run: string;
  row: string | null; custom: { name: string; color: string } | null; message: string | null;
}
export interface TestDefect {
  ref: string; title: string; open: boolean; state: string; severity: string | null; assignee: string | null; release: string | null;
  created_at: string; caseRef: string; caseTitle: string; feature: string; run: string; runName: string;
}
export interface AttentionTest {
  ref: string; title: string; feature: string; run: string; status: ResultStatus; message: string | null;
  by: string | null; assignee: string | null; custom: { name: string; color: string } | null;
}
export interface MilestoneTickets {
  total: number; passing: number; failing: number; notTested: number; noTests: number;
  list: {
    ref: string; title: string; type: string; status: string; state: string; cases: number; passed: number; failed: number;
    result: 'failing' | 'no_tests' | 'not_tested' | 'passing';
  }[];
}
export interface MilestoneInsight extends Insight {
  milestone: { id: string; name: string; status: string; due: string | null };
  tickets: MilestoneTickets;
}
export type TestFirstReason =
  | { kind: 'fixed' | 'open_bug'; ref: string }
  | { kind: 'failed_last' | 'never' }
  | { kind: 'failures'; failed: number; of: number }
  | { kind: 'flaky'; flips: number }
  | { kind: 'stale'; days: number }
  | { kind: 'priority'; priority: string };
/** A test that still needs a result, the likeliest to fail first. */
export interface TestFirst { caseRef: string; score: number; level: 'high' | 'medium' | 'low'; reasons: TestFirstReason[] }

export interface ReleaseReportData extends Omit<Insight, 'activity'> {
  project: { key: string; name: string };
  milestone: { id: string; name: string; status: string; due: string | null } | null;
  madeAt: string;
  activity: { days: ActivityDay[]; total: number };
  tickets: MilestoneTickets | null;
}
export type ReportScope = { milestone: string; runs?: undefined } | { runs: string[]; milestone?: undefined };
export interface SavedReportRow {
  id: string; name: string; note: string; shared: boolean; owner: string; mine: boolean; made_at: string; created_at: string;
  counts: StatusCounts; milestone: string | null; runs: number;
}
export interface SavedReport extends Omit<SavedReportRow, 'counts' | 'milestone' | 'runs'> { data: ReleaseReportData }
export interface DefectsReport {
  days: number; open: number; closed: number; severity: Record<'critical' | 'major' | 'minor' | 'none', number>;
  sections: { section: string; open: number; closed: number }[]; list: TestDefect[];
}
export interface TestersReport {
  days: number; unassigned: number;
  people: { name: string; results: number; passed: number; failed: number; ms: number; days: number; bugs: number; left: number; runs: number }[];
}
export interface FailingReport {
  days: number;
  cases: {
    ref: string; title: string; feature: string; runs: number; failed: number; flips: number; last_failed: string;
    message: string | null; run: string; last: ('passed' | 'failed')[]; bugs: string[];
  }[];
}

export interface TestReports {
  byFeature: ({ feature: string } & StatusCounts)[];
  coverage: { items: number; tested: number; untested: { ref: string; type: string; title: string; status: string }[] };
  defects: { ref: string; title: string; status: string; severity: string | null; caseRef: string; runRef: string }[];
  runs: RunRow[];
  /** Zephyr-style traceability: ticket → linked tests and their latest result → bugs those tests found. */
  traceability: {
    ref: string; type: string; title: string; status: string;
    tests: { ref: string; title: string; status: string }[];
    bugs: { ref: string; status: string }[];
  }[];
}

export interface RunDetail {
  ref: string;
  name: string;
  /** The milestone (release) the run tests. */
  milestone?: string | null;
  source: 'manual' | 'ci' | 'testrail' | 'browser';
  /** Browser runs: where the app under test ran. */
  base_url?: string | null;
  completed_at?: string | null;
  created_at?: string;
  description?: string | null;
  /** Closed runs can't change, as in TestRail. */
  closed?: boolean;
  closed_by?: string | null;
  summary: Record<string, number>;
  /** Results counted under a project status, by its id. */
  custom?: Record<string, number>;
  plan?: { ref: string; name: string } | null;
  rerunOf?: string | null;
  createdBy?: string | null;
  release_id?: string | null;
  /** attempts: how many results TestRail had for the test; the latest is the one kept. */
  results: {
    caseRef: string; title: string; status: string; message: string | null; recorded_by: string; attempts?: number;
    feature?: string; recorded_at?: string | null; defect?: string | null;
    assigned_to?: string | null; assignee?: string | null; custom_status_id?: string | null;
    duration_ms?: number | null; evidence?: StepEvidence[];
    /** Rows of test data tested so far; none when the case has no data. */
    rows?: { total: number; done: number } | null;
  }[];
}

/** One step of a browser run, as the runner reported it. */
export interface StepEvidence {
  step: number;
  action: string;
  expected: string;
  /** How the team's model rewrote a step the runner couldn't read. */
  readAs: string | null;
  status: 'passed' | 'failed' | 'skipped';
  note: string | null;
  ms: number | null;
  /** Screenshot id, for api.shot. */
  shot: string | null;
  /** What an API call answered. */
  info?: string;
  /** Buttons and fields found under another name. */
  healed?: { from: string; to: string }[];
  /** Pages compared with their approved pictures; `picture` opens the comparison. */
  looks?: { picture: string; name: string; state: 'new' | 'same' | 'changed'; changed: number }[];
  /** What went wrong behind the page during the step. */
  problems?: { kind: 'script' | 'console' | 'request'; text: string; status?: number }[];
  /** When it began, in ms from the start of the video. */
  at?: number;
}

export interface RunFailure {
  caseRef: string;
  title: string;
  cause: 'product_bug' | 'test_bug' | 'environment' | 'flaky';
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  /** new: it passed the time before. first: it never ran here before. */
  change: 'new' | 'still' | 'first';
  /** How many times in a row it failed, this one included. */
  times: number;
  lastPassed: string | null;
  /** To paste into a coding agent. */
  prompt: string;
}

/** A browser run's failures, compared with the time before. */
export interface RunFailures {
  run: string;
  failures: RunFailure[];
  fixed: { caseRef: string; title: string }[];
  /** The id of each test's video, by case. */
  videos: Record<string, string>;
  prompt: string | null;
}

/** What a test did on a page. `box` is x, y, width and height, as parts of the window. */
export interface RunMapMove {
  step: number;
  kind: 'open' | 'click' | 'fill' | 'select' | 'check' | 'press' | 'hover' | 'upload' | 'see' | 'arrive' | 'stop';
  path: string;
  target: string | null;
  box: number[] | null;
}

/** The pages a browser run went to, the ways between them, and where each test is now. */
export interface RunMap {
  run: string;
  finished: boolean;
  tookMs: number;
  pages: { path: string; picture: string | null; tests: string[]; touches: number; failed: string[]; marks: { kind: RunMapMove['kind']; target: string | null; box: number[]; tests: string[] }[] }[];
  lines: { from: string; to: string; tests: string[] }[];
  starts: { path: string; tests: string[] }[];
  tests: { caseRef: string; title: string; feature: string; status: string; steps: number; web: boolean; /** For a test in someone's code: what runs it. */ tool: string | null; shot: string | null; route: string[]; now: RunMapMove | null; /** What stopped it. */ why: string | null;
    /** Its result, which its video and its live screen go by. */ id: string; /** Counts up with each new picture of its screen. */ live: number | null; filmed: boolean; tookMs: number | null; /** Its steps, while it runs. */ doing: { step: number; text: string }[] | null }[];
}

/** How a page should look, and what a runner saw instead. */
export interface TestPicture {
  id: string;
  caseRef: string;
  title: string;
  name: string;
  /** new: nobody approved one yet. changed: waits for a person. bug: a person said the change is a mistake. */
  status: 'new' | 'same' | 'changed' | 'bug';
  /** 0 to 1. */
  changed: number;
  areas: { x: number; y: number; width: number; height: number }[];
  step: number;
  seenAt: string;
  runRef: string | null;
  approvedVersion: string | null;
  approvedFrom: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  latestVersion: string | null;
  latestFrom: string | null;
}

/** Where an app under test runs, and the values its tests use as {{name}}. */
export interface TestEnvironment {
  id: string;
  name: string;
  baseUrl: string;
  /** What the browser is asked for before the site opens. The password is never sent back. */
  login: { user: string } | null;
  /** A secret's value is never sent back. */
  variables: { name: string; secret: boolean; value: string | null }[];
  updatedBy: string;
  updatedAt: string;
}
export interface AutoRun {
  ref: string;
  at: string;
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  untested: number;
}
export interface TestSuite {
  id: string;
  name: string;
  description: string;
  tag: string | null;
  heal: boolean;
  environmentId: string | null;
  environment: string | null;
  /** The test that signs in before the others. */
  firstCaseRef: string | null;
  cases: number;
  schedules: number;
  runs: AutoRun[];
}
export interface TestSuiteDetail {
  id: string;
  name: string;
  description: string;
  tag: string | null;
  heal: boolean;
  environmentId: string | null;
  firstCaseRef: string | null;
  cases: { ref: string; title: string; status: CaseStatus; picked: boolean }[];
}
export interface SuiteBody {
  name: string;
  description: string;
  tag: string | null;
  caseRefs: string[];
  environmentId: string | null;
  heal: boolean;
  firstCaseRef: string | null;
}
export interface ScheduleBody {
  suiteId: string;
  every: 'hour' | 'day' | 'week' | 'month';
  step: number;
  atTime: string;
  weekdays: number[];
  monthDay: number;
  timezone: string;
  startsOn: string;
  endsOn: string | null;
}
export interface SuiteSchedule extends ScheduleBody {
  id: string;
  suite: string;
  enabled: boolean;
  /** Why Trace paused it, when it did. */
  pausedWhy: string | null;
  note: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdBy: string;
  runs: AutoRun[];
}
/** A git project on someone's computer, and what tests it. */
export interface FoundProject {
  path: string;
  name: string;
  branch: string;
  tools: { tool: 'playwright' | 'jest' | 'vitest' | 'cypress'; dir: string }[];
}

export interface CodeProject extends Omit<FoundProject, 'path'> {
  id: string;
  /** Only its owner sees where it is. */
  path: string | null;
  runner: string;
  owner: string;
  mine: boolean;
  /** Its runner is connected now. */
  awake: boolean;
  /** Where its app most likely answers. */
  site: string | null;
  status: 'waiting' | 'reading' | 'ready' | 'failed';
  problems: string[];
  readAt: string | null;
  tests: number;
  /** Its runner is new enough to make a test plan from the code. */
  canPlan: boolean;
  /** Where its test plan stands; null when nobody asked for one. */
  plan: 'waiting' | 'reading' | 'ready' | 'failed' | null;
  /** Tests in that plan. */
  planned: number;
}

/** One line of a planned test, and the line of code that says so. */
export interface PlanStep { kind: 'do' | 'check'; text: string; at?: string }

export interface PlanTest {
  id: string;
  useCase: string;
  title: string;
  goal: string;
  steps: PlanStep[];
  /** The pages it goes over, as routes. */
  pages: string[];
  priority: 1 | 2 | 3;
  /** False while someone still has to say what the page should show at the end. */
  ready: boolean;
  edited: boolean;
  leftOut: boolean;
  /** The code no longer calls for it. */
  gone: boolean;
  /** Why a runner can't follow it as it is written. */
  problem: string | null;
  caseRef: string | null;
  /** Someone changed the steps in the test case; those are the ones that run. */
  caseChanged: boolean;
  /** The last five times, newest first. The first says which line of the plan stopped it. */
  last: { status: string; run: string; message?: string | null; line?: number | null }[];
}

/** A page as the code has it. */
export interface PlanPage {
  route: string;
  name: string;
  file: string;
  files: string[];
  headings: string[];
  fields: { name: string; type: string; required?: true; at: string; rules: { value: string; says?: string; at: string }[] }[];
  acts: { name: string; at: string; shared?: true; says: string[]; goes?: string }[];
  links: { name: string; to: string; at: string }[];
  signIn?: string;
  tests: string[];
}

export interface CodePlan {
  status: 'waiting' | 'reading' | 'ready' | 'failed';
  error: string | null;
  map: { app: string; framework: string; files: number; pages: PlanPage[]; notes: string[] } | null;
  baseUrl: string | null;
  environmentId: string | null;
  readAt: string | null;
  /** How pages looked when one of its tests last opened them. */
  pictures: { id: string; path: string }[];
  tests: PlanTest[];
}

export interface CodeProjects {
  projects: CodeProject[];
  /** The person's own runners that were given a folder. */
  runners: { name: string; projects: (FoundProject & { added: boolean })[] }[];
}

/** A test in someone's code. */
export interface CodeTest {
  id: string;
  projectId: string;
  tool: 'playwright' | 'jest' | 'vitest';
  file: string;
  line: number | null;
  titles: string[];
  variant: string;
  caseRef: string | null;
  /** The last five times, newest first. */
  last: { status: string; run: string }[];
}

export interface AutomationOverview {
  runners: { name: string; version: number; seenAt: string; awake: boolean }[];
  queue: { queued: number; running: number; outdated: number };
  runs: (AutoRun & { name: string; suite: string | null; scheduled: boolean; completedAt: string | null })[];
  flaky: { ref: string; title: string; history: ('passed' | 'failed')[]; flips: number }[];
  heals: number;
  /** Pages that are new or look different. */
  pictures: number;
  suites: number;
  environments: number;
  drafts: number;
  next: SuiteSchedule[];
  paused: number;
}
export interface StepHeal {
  id: string;
  caseRef: string;
  title: string;
  step: number;
  was: string;
  found: string;
  times: number;
  status: 'waiting' | 'accepted' | 'dismissed';
  decidedBy: string | null;
  decidedAt: string | null;
  lastAt: string;
  runRef: string | null;
  shot: string | null;
}
export interface ExplorationRow {
  id: string;
  baseUrl: string;
  startPath: string;
  maxPages: number;
  goal: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  error: string | null;
  createdBy: string;
  createdAt: string;
  finishedAt: string | null;
  environment: string | null;
  pageCount: number;
  problemCount: number;
  /** Drafts nobody has decided on. */
  waiting: number;
  /** Pages with links that were not opened. */
  pagesLeft: number;
  environmentId: string | null;
}
export interface ExplorationDraft {
  id: string;
  title: string;
  why: string;
  steps: { action: string; expected: string }[];
  writtenBy: 'rules' | 'ai';
  status: 'waiting' | 'accepted' | 'rejected';
  decidedBy: string | null;
  caseRef: string | null;
  /** A test case that already has this title. */
  had: string | null;
  /** Null for a flow over several pages. */
  page: string | null;
  /** Its place in the page's sections; null for the whole page. */
  section: number | null;
  kind: 'works' | 'refused' | 'moves' | 'looks' | 'flow';
  priority: 1 | 2 | 3;
  /** False until a person says what the page should show at the end. */
  ready: boolean;
  /** The pages it goes over, and what it touches on each. */
  route: { path: string; marks: PageMark[] }[];
}
export interface PageMark { do: 'click' | 'fill' | 'see'; name: string; box: number[] }
export interface PageSection {
  kind: 'top' | 'menu' | 'side' | 'footer' | 'form' | 'search' | 'dialog' | 'table' | 'list' | 'content';
  name: string;
  /** x, y, width and height in the picture's pixels; empty when a runner didn't say. */
  box: number[];
  things: { kind: 'link' | 'button' | 'field'; name: string }[];
  rows?: number;
  /** The page that already has the same one, such as a menu on every page. */
  sameAs: string | null;
}
export interface ExploredPage {
  path: string;
  name: string;
  sections: PageSection[];
  size: number[];
  from?: string;
  by?: string;
  picture: string | null;
}
export interface Exploration extends ExplorationRow {
  /** Steps followed before exploring; they come first in every accepted test. */
  stepsBefore: number;
  pages: ExploredPage[];
  problems: { path: string; kind: 'broken' | 'error' | 'request'; message: string; from?: string }[];
  drafts: ExplorationDraft[];
}

export interface BrowserPlan {
  dryRun: boolean;
  run: string | null;
  runnable: number;
  blocked: number;
  model: string | null;
  cases: {
    caseRef: string;
    title: string;
    runnable: boolean;
    blocked: string | null;
    steps: { index: number; actions: { do: string }[]; rewritten: { action: string; expected: string } | null }[];
    problems: { index: number; action: string; expected: string; reason: string }[];
  }[];
}

export type Cause = 'product_bug' | 'test_bug' | 'environment' | 'flaky';

export interface TriageGroup {
  id: number;
  cause: Cause;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  signature: string;
  results: { caseRef: string; title: string; message: string | null; storyRef: string | null; flips: number; passedBefore: boolean }[];
  draft: { title: string; description: string; severity: 'minor' | 'major' | 'critical' };
  filedRef?: string | null;
  aiReviewed?: boolean;
}

export interface TriageReport {
  run: string;
  failed: number;
  summary: string | null;
  groups: TriageGroup[];
  model: string | null;
  triagedBy: string;
  triagedAt: string;
}

export interface TestPick {
  ref: string;
  title: string;
  automationKey: string | null;
  score: number;
  reasons: string[];
}

export interface TestPicks {
  files: number;
  totalCases: number;
  picks: TestPick[];
  unmatchedFiles: string[];
}

export interface CoverageGaps {
  uncoveredStories: { ref: string; title: string; status: Status; criteria: { id: string; text: string }[] }[];
  storiesWithoutCriteria: { ref: string; title: string; status: Status }[];
  untestedCode: { area: string; files: string[]; commits: number }[];
  staleTests: { ref: string; title: string; lastRun: string | null }[];
}

/** AI quality: one evaluation of an AI feature or agent over many tries, with the gate and a person's decision. */
export type AiEvalStatus = 'blocked' | 'awaiting_approval' | 'approved' | 'approved_with_override' | 'rejected';
export interface AiGateCheck { metric: string; k?: number; op: '>=' | '<='; value: number; label: string }
export interface AiGateResult {
  verdict: 'blocked' | 'awaiting_approval';
  checks: (AiGateCheck & { actual: number | null; status: 'met' | 'failed' | 'not_measured' })[];
}
export type AiMetrics = Record<string, number | string | null | Record<string, number> | undefined> & {
  pass_at_k?: Record<string, number>;
  pass_hat_k?: Record<string, number>;
};
export interface AiTaskRow { task: string; trials: number; passes: number; pass_hat_k?: number | null; variants?: string[]; failures?: Record<string, number> }
export interface AiEval {
  id: string;
  name: string;
  agent: string | null;
  model: string | null;
  source: string;
  release_id: string | null;
  release: string | null;
  k: number[];
  metrics: AiMetrics;
  failures: Record<string, number>;
  tasks?: AiTaskRow[];
  gate: AiGateResult;
  status: AiEvalStatus;
  decision: 'approved' | 'rejected' | null;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_by: string;
  created_at: string;
}
export interface AiEvalList { gate: AiGateCheck[]; customGate: boolean; evals: AiEval[] }

/** A release as the Releases page lists it, the way Jira lists a version. */
export interface ReleaseRow {
  id: string;
  name: string;
  status: 'unreleased' | 'released' | 'archived';
  released: boolean;
  archived: boolean;
  start_date: string | null;
  release_date: string | null;
  description: string;
  driver: { id: string; name: string; email: string } | null;
  /** The driver's name in Jira, when that person isn't a member here. */
  jira_driver: string | null;
  progress: { todo: number; inProgress: number; done: number; total: number };
  overdue: boolean;
}

export interface ReleaseFields {
  name?: string;
  startDate?: string | null;
  targetDate?: string | null;
  description?: string;
  driverId?: string | null;
  released?: boolean;
  archived?: boolean;
  stage?: ReleaseStage;
  sectionTitle?: string;
  sectionBody?: string;
  /** With `released: true`: the release its unfinished work items move to. */
  moveUnfinishedTo?: string;
}

export type ReleaseStage = 'planned' | 'in_progress' | 'testing' | 'ready';
export type StatusCategory = 'todo' | 'in_progress' | 'done';

export interface ReleaseApprover {
  id: string;
  name: string;
  status: 'pending' | 'approved' | 'declined';
  note: string;
  decided_at: string | null;
}

/** Work a release needs that isn't a ticket: a design, notes, a dashboard. */
export interface ReleaseLink { id: string; title: string; url: string; category: string; status: StatusCategory }

/** One release's own page. */
export interface ReleaseDetail extends ReleaseRow {
  project: { key: string; name: string };
  stage: ReleaseStage;
  section: { title: string; body: string };
  approvers: ReleaseApprover[];
  links: ReleaseLink[];
  contributors: { id: string; name: string; items: number }[];
  /** What the section mentions, as it is now, and where its Atlassian links go in Trace. */
  refs: DocRef[];
  targets: TicketActivity['links'];
}

export interface ReleaseItem {
  ref: string;
  title: string;
  type: string;
  issue_type: string;
  subtask: boolean;
  priority: string;
  status: Status;
  state: string;
  category: StatusCategory;
  assignee_id: string | null;
  assignee: string | null;
  created_at: string;
  updated_at: string;
  epic: { ref: string; title: string } | null;
  /** Code linked to it, by kind, with the newest one's state. */
  dev: { kind: 'pull_request' | 'commit' | 'branch' | 'build' | 'deployment'; count: number; state: string }[];
}

export interface ReleaseEvent {
  id: string;
  actor: string;
  at: string;
  text: string;
  ref: string | null;
  title: string | null;
  changes: { field: string; from: string | null; to: string | null }[];
}

export interface ReleaseBrief {
  release: string;
  verdict: 'go' | 'no-go';
  score: number;
  headline: string;
  risks: { title: string; level: 'high' | 'medium' | 'low'; evidence: string }[];
  mustFix: string[];
  recommendation: string;
  aiWritten: boolean;
  model: string | null;
  writtenBy: string;
  writtenAt: string;
  markdown: string;
}

export type Tone = 'open' | 'progress' | 'critical' | 'good';
export type GroupBy = 'status' | 'type' | 'priority' | 'severity' | 'assignee' | 'project' | 'release' | 'sprint' | 'coverage' | 'component' | 'issuetype';

/** A widget as saved: its type, title, width (1 half row, 2 whole row) and settings. */
export type WidgetSpec = { id: string; title: string; width?: 1 | 2 } & (
  | { type: 'count'; query: string; tone?: Tone }
  | { type: 'breakdown'; query: string; groupBy: GroupBy }
  | { type: 'trend'; query: string; days?: number }
  | { type: 'list'; query: string; limit?: number }
  | { type: 'runs'; project: string; limit?: number }
  | { type: 'readiness'; releaseId: string }
);

export interface TrendPoint {
  day: string;
  open: number;
  created: number;
  done: number;
}

export interface WidgetData {
  count?: number;
  total?: number;
  groups?: { key: string; n: number }[];
  points?: TrendPoint[];
  items?: { ref: string; title: string; type: string; status: Status; priority: string; assignee: string | null }[];
  runs?: RunPoint[];
  release?: string;
  score?: number;
  verdict?: 'go' | 'no-go';
  reasons?: string[];
}

export type RenderedWidget = WidgetSpec & { data?: WidgetData; error?: string };

export interface DashboardSummary {
  id: string;
  name: string;
  shared: boolean;
  widgets: number;
  owner: string;
  mine: boolean;
}

export interface CustomDashboard {
  id: string;
  name: string;
  shared: boolean;
  owner: string;
  mine: boolean;
  canEdit: boolean;
  widgets: RenderedWidget[];
}

/** Where a PMBOK process is carried out: tickets, pages or tests. */
export type PlanArea = 'work' | 'docs' | 'tests';
export type ProcessState = 'done' | 'partly' | 'missing' | 'not_needed' | 'elsewhere';
export interface PlanTally { done: number; partly: number; missing: number; leftOut: number; total: number; percent: number }

export interface PlanProcess {
  id: string;
  name: string;
  domain: string;
  focus: string;
  area: PlanArea;
  about: string;
  view: 'plan' | 'registers' | 'budget' | 'backlog' | 'board' | 'roadmap' | 'release' | 'summary' | 'flow' | 'docs' | 'runs' | 'cases' | 'plans' | 'reports';
  register?: RecordKind;
  doc?: string;
  state: ProcessState;
  /** What Trace found, and what to do next. */
  have: string[];
  next: string[];
  tailoring: { reason: string; by: string; at: string } | null;
}

export interface PlanPageRow { kind: string; name: string; about: string; page: { ref: string; title: string; status: string; updatedAt: string } | null }

export interface PlanBaseline {
  number: number;
  note: string;
  created_by: string;
  created_at: string;
  items: number;
  points: number;
  since: {
    added: { count: number; refs: string[] };
    removed: { count: number; refs: string[] };
    points: number;
    dates: { name: string; from: string | null; to: string | null }[];
    endsOn: { from: string | null; to: string | null } | null;
    /** Null when it hasn't moved, or when the reader may not see money. */
    budget: { from: number; to: number } | null;
  };
}

export interface ProjectPlan {
  total: PlanTally;
  domains: ({ id: string; name: string; about: string } & PlanTally)[];
  focusAreas: ({ name: string } & PlanTally)[];
  processes: PlanProcess[];
  pages: PlanPageRow[];
  baseline: PlanBaseline | null;
}

export type RecordKind = 'risk' | 'change' | 'stakeholder' | 'supplier' | 'decision' | 'assumption' | 'lesson';

/** One register entry, such as risk R-3. */
export interface PlanRecord {
  id: string;
  kind: RecordKind;
  number: number;
  label: string;
  title: string;
  description: string;
  status: string;
  owner_id: string | null;
  owner: string | null;
  review_on: string | null;
  overdue: boolean;
  details: Record<string, string | number>;
  /** The change costs something, and the reader may not see how much. */
  costHidden: boolean;
  score: number | null;
  level: 'high' | 'medium' | 'low' | null;
  items: { ref: string; title: string; type: string; status: Status }[];
  tests: { total: number; passed: number; failed: number };
  created_by: string;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

export interface RecordInput {
  title?: string;
  description?: string;
  status?: string;
  ownerId?: string | null;
  reviewOn?: string | null;
  details?: Record<string, string | number | null>;
  items?: string[];
}

export interface PlanCost { id: string; kind: 'planned' | 'actual'; category: string; title: string; amount: number; spent_on: string | null; created_by: string }

export interface BudgetSettings { currency: string; hourlyRate: number; contingency: number; startsOn: string | null; endsOn: string | null }

export interface ProjectBudget {
  settings: BudgetSettings;
  planned: number;
  /** What approved change requests added. */
  changes: number;
  budget: number;
  recorded: number;
  hours: number;
  /** Logged hours at the hourly rate. */
  people: number;
  actual: number;
  estimatedHours: number;
  progress: { total: number; done: number; points: number; pointsDone: number; by: 'points' | 'items'; complete: number };
  costs: PlanCost[];
  value: {
    budget: number; actual: number; earned: number; planned: number | null; costIndex: number | null; scheduleIndex: number | null;
    forecast: number | null; variance: number | null; verdict: 'no_budget' | 'not_started' | 'on_track' | 'watch' | 'over'; reasons: string[];
  };
}

/** Something the model proposed for the plan; it is nothing until a person accepts it. */
export type PlanDraft = { id: string; area: PlanArea; model: string; created_by: string; created_at: string; canAccept: boolean } & (
  | { kind: 'record'; payload: { record: RecordKind; title: string; description: string; details: Record<string, string | number>; why: string } }
  | { kind: 'item'; payload: { type: string; title: string; description: string; criteria: string[]; parent: string | null; why: string } }
  | { kind: 'page'; payload: { page: string; title: string; markdown: string; why: string } }
  | { kind: 'case'; payload: { title: string; preconditions: string; steps: { action: string; expected: string }[]; risk: string | null; item: string | null; priority: string; why: string } }
);

/** The reader's time zone, for days that start at their midnight. */
const zone = () => encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');

export class Api {
  constructor(
    private readonly token: string,
    private readonly workspaceId: string,
    /** Reading ahead for later, which doesn't count as looking at something. */
    private readonly quiet = false,
  ) {}

  private get who(): offline.Who {
    return { account: offline.account(), workspace: this.workspaceId };
  }

  private call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const reading = !init.method || init.method === 'GET';
    return reading ? offline.read<T>(this.who, path, this.send) : offline.write<T>(this.who, path, init, this.send);
  }

  /** One request to the server, with nothing kept and nothing waiting. */
  readonly send = async (path: string, init: RequestInit, workspaceId: string) => {
    const reading = !init.method || init.method === 'GET';
    const res = await steadyFetch(`/v1${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.token}`,
        ...(workspaceId ? { 'x-trace-workspace': workspaceId } : {}),
        ...(this.quiet ? { 'x-trace-quiet': '1' } : {}),
        ...init.headers,
      },
    }).catch((err: Error) => {
      throw new offline.Unreachable(tr(reading ? 'Trace can’t be reached. Check your connection.' : 'Trace can’t be reached. Your change may not be saved: check when you are back.'), { cause: err });
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (isRestarting(res)) throw new offline.Unreachable(tr("Trace isn't answering, maybe because it is being updated. Your change may not be saved: check in a minute, and try again if it isn't there."));
      const message = Array.isArray(body.message) ? body.message.join(', ') : body.message ?? res.statusText;
      // The response body rides along, for pages that act on extra fields (such as `pickRepos`).
      throw Object.assign(new Error(Array.isArray(body.errors) ? `${message}: ${body.errors.join('; ')}` : message), { body, status: res.status });
    }
    return body;
  };

  /** A file as an object URL: files need the auth header, so no plain src. It stays on this device once shown. */
  private async fileUrl(path: string, missing: (status: number) => string): Promise<string> {
    const blob = await offline.file(this.who, path, async (p) => {
      const res = await fetch(`/v1${p}`, {
        headers: { authorization: `Bearer ${this.token}`, ...(this.workspaceId ? { 'x-trace-workspace': this.workspaceId } : {}) },
      }).catch((err: Error) => {
        throw new offline.Unreachable(err.message);
      });
      if (isRestarting(res)) throw new offline.Unreachable('');
      if (!res.ok) throw new Error(missing(res.status));
      return res.blob();
    });
    return URL.createObjectURL(blob);
  }

  me = () => this.call<Me>('/me');
  /** The parts of Trace this workspace can turn on and off. */
  featureSwitches = () => this.call<FeatureSwitch[]>('/features');
  setFeature = (id: string, on: boolean) => this.call<FeatureSwitch[]>(`/features/${id}`, { method: 'PUT', body: JSON.stringify({ on }) });
  projects = () => this.call<{ id: string; key: string; name: string }[]>('/projects');
  createProject = (body: { key: string; name: string; access: 'open' | 'private' }) =>
    this.call<{ key: string }>('/projects', { method: 'POST', body: JSON.stringify(body) });
  /** Copying a project to another Trace; admins only. */
  copyTo = (key: string) => this.call<CopyTo>(`/projects/${key}/copy-to`);
  connectCopy = (key: string, body: ConnectCopy) =>
    this.call<CopyTo | { choose: { id: string; name: string }[]; session?: string } | { needsCode: true; message: string }>(`/projects/${key}/copy-to`, { method: 'PUT', body: JSON.stringify(body) });
  disconnectCopy = (key: string) => this.call<CopyTo>(`/projects/${key}/copy-to`, { method: 'DELETE' });
  startCopy = (key: string) => this.call<CopyTo>(`/projects/${key}/copy-to/start`, { method: 'POST' });
  stopCopy = (key: string) => this.call<CopyTo>(`/projects/${key}/copy-to/stop`, { method: 'POST' });
  /** Epics and releases on a timeline, for these projects (all, when none). */
  roadmap = (keys: string[], completed: RoadmapCompleted = 'hide') =>
    this.call<Roadmap>(`/roadmap?projects=${encodeURIComponent(keys.join(','))}&completed=${completed}`);
  /** An epic's child items, for the rows under it on the roadmap. */
  roadmapChildren = (ref: string) => this.call<RoadmapChild[]>(`/roadmap/epics/${ref}/children`);
  /** Sets an item's roadmap dates; null clears one. */
  setDates = (ref: string, dates: { startDate?: string | null; dueDate?: string | null }) =>
    this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify(dates) });
  createItem = (key: string, body: ItemDraft) =>
    this.call<WorkItem>(`/projects/${key}/items`, { method: 'POST', body: JSON.stringify(body) });
  logout = () => this.call('/auth/logout', { method: 'POST' });
  project = (key: string) => this.call<Project>(`/projects/${key}`);
  items = (key: string) => this.call<WorkItem[]>(`/projects/${key}/items`);
  /** A few stories, epics or tasks matching some words, for pickers. */
  pickItems = (key: string, text = '', limit = 20, use?: PickUse) =>
    this.call<PickedItem[]>(`/projects/${key}/items/pick?${new URLSearchParams({ text, limit: String(limit), ...(use ? { use } : {}) })}`);
  /** What the board shows: the running sprint's items, newest first unless ranked. */
  boardItems = (key: string, kanban = false) => this.call<WorkItem[]>(`/projects/${key}/items?board=true${kanban ? '&kanban=true' : ''}`);
  /** Every unfinished sprint's items and one page of the backlog, newest first unless ranked. */
  backlog = (key: string, q: { limit?: number; offset?: number; text?: string } & BacklogFilters = {}) => {
    const p = new URLSearchParams({ limit: String(q.limit ?? 100), offset: String(q.offset ?? 0) });
    if (q.text) p.set('text', q.text);
    for (const f of ['assignee', 'epic', 'type', 'label', 'release', 'ready'] as const) if (q[f]?.length) p.set(f, q[f]!.join(','));
    return this.call<BacklogPage>(`/projects/${key}/backlog?${p}`);
  };
  createSprint = (key: string, body: { name: string; goal?: string; startsOn?: string; endsOn?: string; future?: boolean }) =>
    this.call<Sprint>(`/projects/${key}/sprints`, { method: 'POST', body: JSON.stringify(body) });
  updateSprint = (key: string, id: string, body: { name?: string; goal?: string; startsOn?: string | null; endsOn?: string | null }) =>
    this.call<Sprint>(`/projects/${key}/sprints/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  startSprint = (key: string, id: string, body: { goal?: string; startsOn?: string; endsOn?: string }) =>
    this.call<Sprint>(`/projects/${key}/sprints/${id}/start`, { method: 'POST', body: JSON.stringify(body) });
  /** Completes a sprint; open work goes to "backlog", "new" (a new sprint) or a sprint's id. */
  completeSprint = (key: string, id: string, moveTo: string, review: { goalOutcome?: GoalOutcome; reviewNotes?: string } = {}) =>
    this.call<{ sprint: Sprint; movedTo: { id: string; name: string } | null; moved: number; report: SprintReport }>(
      `/projects/${key}/sprints/${id}/complete`, { method: 'POST', body: JSON.stringify({ moveTo, ...review }) },
    );
  /** Holds a completed sprint's retrospective; each improvement line becomes a task in the next sprint or the backlog. */
  sprintRetro = (key: string, id: string, body: { wentWell?: string; improve?: string; actions?: string; actionsTo?: 'next' | 'backlog' }) =>
    this.call<{ created: { ref: string; title: string }[]; movedTo: string | null }>(
      `/projects/${key}/sprints/${id}/retro`, { method: 'POST', body: JSON.stringify(body) },
    );
  sprintHistory = (key: string) => this.call<SprintHistory[]>(`/projects/${key}/sprints-history`);
  productGoals = (key: string) => this.call<{ active: ProductGoal | null; history: ProductGoal[] }>(`/projects/${key}/product-goals`);
  createProductGoal = (key: string, body: { statement: string; measure?: string }) =>
    this.call<ProductGoal>(`/projects/${key}/product-goals`, { method: 'POST', body: JSON.stringify(body) });
  updateProductGoal = (key: string, id: string, body: { statement?: string; measure?: string; state?: 'achieved' | 'abandoned'; note?: string }) =>
    this.call<ProductGoal>(`/projects/${key}/product-goals/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  sprintReport = (key: string, id: string) => this.call<{ sprint: Sprint; report: SprintReport }>(`/projects/${key}/sprints/${id}/report`);
  /** Every team's report for a sprint; without one, for the running sprint. */
  sprintReports = (key: string, sprint?: string) => this.call<SprintReportPage>(`/projects/${key}/sprint-reports${sprint ? `?sprint=${sprint}` : ''}`);
  saveReportSettings = (key: string, body: Partial<ReportSettings>) =>
    this.call<ReportSettings>(`/projects/${key}/sprint-reports/settings`, { method: 'PUT', body: JSON.stringify(body) });
  /** A team's capacity in one sprint (null: its usual one) and its notes. */
  planSprintTeam = (key: string, sprint: string, team: string, body: { capacity?: number | null; notes?: string }) =>
    this.call<SprintReportPage>(`/projects/${key}/sprint-reports/${sprint}/teams/${team}`, { method: 'PUT', body: JSON.stringify(body) });
  rebuildSprintReport = (key: string, sprint: string) => this.call<SprintReportPage>(`/projects/${key}/sprint-reports/${sprint}/rebuild`, { method: 'POST' });
  createTeam = (key: string, body: SprintTeamInput) => this.call<SprintTeam>(`/projects/${key}/teams`, { method: 'POST', body: JSON.stringify(body) });
  updateTeam = (key: string, id: string, body: SprintTeamInput) =>
    this.call<SprintTeam>(`/projects/${key}/teams/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  removeTeam = (key: string, id: string) => this.call(`/projects/${key}/teams/${id}`, { method: 'DELETE' });
  /** Moves an item in the backlog order (between `after` and `before`), and into a sprint (or null: the backlog) when given. */
  rankItem = (key: string, body: { ref: string; after?: string; before?: string; sprintId?: string | null }) =>
    this.call<{ ref: string; rank: number; sprintId: string | null }>(`/projects/${key}/backlog/rank`, { method: 'POST', body: JSON.stringify(body) });
  setPoints = (ref: string, storyPoints: number | null) =>
    this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify({ storyPoints }) });
  releases = (key: string) => this.call<ReleaseRow[]>(`/projects/${key}/releases`);
  createRelease = (key: string, body: ReleaseFields & { name: string }) =>
    this.call<{ id: string }>(`/projects/${key}/releases`, {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null && v !== '' && v !== undefined))),
    });
  updateRelease = (key: string, id: string, body: ReleaseFields) =>
    this.call<ReleaseRow>(`/projects/${key}/releases/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  release = (id: string) => this.call<ReleaseDetail>(`/releases/${id}`);
  releaseItems = (id: string) => this.call<ReleaseItem[]>(`/releases/${id}/items`);
  releaseHistory = (id: string) => this.call<ReleaseEvent[]>(`/releases/${id}/history`);
  addApprover = (id: string, userId: string) =>
    this.call<ReleaseApprover[]>(`/releases/${id}/approvers`, { method: 'POST', body: JSON.stringify({ userId }) });
  removeApprover = (id: string, userId: string) => this.call<ReleaseApprover[]>(`/releases/${id}/approvers/${userId}`, { method: 'DELETE' });
  /** The caller's own answer; "pending" takes it back. */
  decideRelease = (id: string, status: ReleaseApprover['status'], note = '') =>
    this.call<ReleaseApprover[]>(`/releases/${id}/approval`, { method: 'PUT', body: JSON.stringify({ status, note }) });
  addReleaseLink = (id: string, body: { url: string; title?: string; category: string }) =>
    this.call<ReleaseLink[]>(`/releases/${id}/links`, { method: 'POST', body: JSON.stringify(body) });
  updateReleaseLink = (id: string, linkId: string, body: Partial<Omit<ReleaseLink, 'id'>>) =>
    this.call<ReleaseLink[]>(`/releases/${id}/links/${linkId}`, { method: 'PATCH', body: JSON.stringify(body) });
  removeReleaseLink = (id: string, linkId: string) => this.call<ReleaseLink[]>(`/releases/${id}/links/${linkId}`, { method: 'DELETE' });
  summarizeRelease = (id: string, useAi: boolean) =>
    this.call<{ text: string; model: string | null }>(`/releases/${id}/summary`, { method: 'POST', body: JSON.stringify({ useAi }) });
  readiness = (releaseId: string) => this.call<Readiness>(`/releases/${releaseId}/readiness`);
  item = (ref: string) => this.call<ItemDetail>(`/items/${ref}`);
  star = (ref: string, on: boolean) => this.call<{ starred: boolean }>(`/items/${ref}/star`, { method: on ? 'PUT' : 'DELETE' });
  /** The For you page: recommended projects, tab counts and where the caller lands after signing in. */
  home = () => this.call<HomeSummary>('/home');
  homeItems = (tab: HomeTab) => this.call<HomeItem[]>(`/home/items?tab=${tab}`);
  /** My work: the caller's items as assignee, QA assignee or reporter, soonest due first. */
  myWork = (done = false) => this.call<MyWorkItem[]>(`/home/mine?done=${done}`);
  /** How many of the caller's open items are overdue, due today and due soon, on their own date. */
  /** The caller's notifications, newest first; `before` pages back. */
  notifications = (opts: { unread?: boolean; before?: string; limit?: number } = {}) =>
    this.call<{ notifications: Notice[]; next: string | null; unread: number }>(
      `/notifications?unread=${!!opts.unread}&limit=${opts.limit ?? 30}${opts.before ? `&before=${encodeURIComponent(opts.before)}` : ''}`,
    );
  unreadNotifications = () => this.call<{ unread: number }>('/notifications/unread');
  readNotification = (id: string, read = true) =>
    this.call<{ unread: number }>(`/notifications/${id}/${read ? 'read' : 'unread'}`, { method: 'POST' });
  /** Marks every notification read, or only one item's. */
  readAllNotifications = (ref?: string) =>
    this.call<{ unread: number }>('/notifications/read-all', { method: 'POST', body: JSON.stringify(ref ? { ref } : {}) });
  notificationSettings = () => this.call<NoticeSettings>('/notifications/settings');
  setNotificationSettings = (s: { email?: boolean; timeZone?: string }) =>
    this.call<NoticeSettings>('/notifications/settings', { method: 'PUT', body: JSON.stringify(s) });
  myWorkDue = (today: string) => this.call<MyWorkDue>(`/home/mine/due?today=${today}`);
  /** Sets the people on an item; null clears one. */
  setPeople = (ref: string, people: { assigneeId?: string | null; qaAssigneeId?: string | null; reporterId?: string | null }) =>
    this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify(people) });
  /** Lands the caller on a dashboard after signing in, or on For you (null). */
  setLanding = (dashboardId: string | null) => this.call<{ landing: string | null }>('/home/landing', { method: 'PUT', body: JSON.stringify({ dashboardId }) });
  itemTransitions = (ref: string) => this.call<ItemTransition[]>(`/items/${ref}/transitions`);
  transitions = (key: string) => this.call<WorkflowTransitions>(`/projects/${key}/workflow/transitions`);
  setTransitions = (
    key: string,
    body: {
      enforced: boolean;
      transitions: { from: string; to: string; labels?: string[]; itemTypes?: string[]; roles?: string[] }[];
      rules: Record<string, { roles: string[]; checks: string[]; options?: CheckOptions }>;
    },
  ) =>
    this.call<WorkflowTransitions>(`/projects/${key}/workflow/transitions`, { method: 'PUT', body: JSON.stringify(body) });
  linkTypes = () => this.call<{ label: string; type: string; outward: boolean }[]>('/link-types');
  addLink = (ref: string, label: string, other: string) =>
    this.call<IssueLink[]>(`/items/${ref}/links`, { method: 'POST', body: JSON.stringify({ label, ref: other }) });
  removeLink = (ref: string, id: string) => this.call<IssueLink[]>(`/items/${ref}/links/${id}`, { method: 'DELETE' });
  aiSettings = () => this.call<AiSettings>('/ai/settings');
  setAiKey = (apiKey: string) =>
    this.call<AiSettings>('/ai/settings', { method: 'PUT', body: JSON.stringify({ apiKey }) });
  setAiLimit = (monthlyTokenLimit: number | null) =>
    this.call<AiSettings>('/ai/settings', { method: 'PUT', body: JSON.stringify({ monthlyTokenLimit }) });
  aiUsage = (key: string, days: number) => this.call<AiUsage>(`/projects/${key}/ai-usage?days=${days}`);
  /** Says what became of a text Claude wrote. Best effort: it must never get in the way of the person's own work. */
  aiOutcome = (callId: string | null | undefined, outcome: AiOutcome) => {
    if (callId) this.call(`/ai/calls/${callId}/feedback`, { method: 'POST', body: JSON.stringify({ outcome }) }).catch(() => undefined);
  };
  drafts = (ref: string) => this.call<TestDraft[]>(`/items/${ref}/test-drafts`);
  draftTests = (ref: string) =>
    this.call<{ questions: string[]; drafts: TestDraft[] }>(`/items/${ref}/test-drafts`, { method: 'POST' });
  acceptDraft = (id: string, title: string) =>
    this.call(`/ai/drafts/${id}/accept`, { method: 'POST', body: JSON.stringify({ title }) });
  rejectDraft = (id: string, why: { reason?: RejectReason; note?: string } = {}) =>
    this.call(`/ai/drafts/${id}/reject`, { method: 'POST', body: JSON.stringify(why) });
  requirementSources = (ref: string, req: DesignRequest) =>
    this.call<RequirementPreview>(`/items/${ref}/requirements`, { method: 'POST', body: JSON.stringify(req) });
  designTests = (ref: string, req: DesignRequest) =>
    this.call<{ design: TestDesign; drafts: DesignedDraft[] }>(`/items/${ref}/test-design`, { method: 'POST', body: JSON.stringify(req) });
  testDesign = (ref: string) => this.call<{ design: TestDesign | null; drafts: DesignedDraft[] }>(`/items/${ref}/test-design`);
  recentDesigns = (key: string) => this.call<RecentDesign[]>(`/projects/${key}/test-designs`);
  aiEvals = (key: string) => this.call<AiEvalList>(`/projects/${key}/ai-evals`);
  aiEval = (key: string, id: string) => this.call<AiEval>(`/projects/${key}/ai-evals/${id}`);
  importAiEval = (key: string, body: { name?: string; agent?: string; model?: string; releaseId?: string; evaluation: unknown }) =>
    this.call<AiEval>(`/projects/${key}/ai-evals`, { method: 'POST', body: JSON.stringify(body) });
  decideAiEval = (key: string, id: string, decision: 'approved' | 'rejected', note: string) =>
    this.call<AiEval>(`/projects/${key}/ai-evals/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision, note }) });
  setAiGate = (key: string, checks: AiGateCheck[]) =>
    this.call<{ gate: AiGateCheck[]; customGate: boolean }>(`/projects/${key}/ai-gate`, { method: 'PUT', body: JSON.stringify({ checks }) });
  resetAiGate = (key: string) => this.call<{ gate: AiGateCheck[]; customGate: boolean }>(`/projects/${key}/ai-gate`, { method: 'DELETE' });
  search = (q: string) => this.call<{ total: number; items: SearchHit[] }>(`/search?q=${encodeURIComponent(q)}`);
  savedQueries = () => this.call<SavedQuery[]>('/queries');
  saveQuery = (name: string, query: string, shared: boolean) =>
    this.call<SavedQuery>('/queries', { method: 'POST', body: JSON.stringify({ name, query, shared }) });
  deleteQuery = (id: string) => this.call(`/queries/${id}`, { method: 'DELETE' });
  /** `assignee` narrows the sprint's items to one person: a user id, or "none" for unassigned. */
  dashboard = (key: string, assignee?: string) =>
    this.call<Dashboard>(`/projects/${key}/dashboard${assignee ? `?assignee=${encodeURIComponent(assignee)}` : ''}`);
  importCsv = (key: string, source: 'jira' | 'testrail', csv: string, dryRun: boolean) =>
    this.call<ImportReport>(`/projects/${key}/import/${source}?dryRun=${dryRun}`, {
      method: 'POST',
      body: csv,
      headers: { 'content-type': 'text/csv' },
    });
  jira = () => this.call<JiraSettings>('/jira/settings');
  connectJira = (body: { site: string; email: string; token: string }) =>
    this.call<JiraSettings>('/jira/settings', { method: 'PUT', body: JSON.stringify(body) });
  disconnectJira = () => this.call<JiraSettings>('/jira/settings', { method: 'DELETE' });
  importFromJira = (key: string, jql: string, limit: number, dryRun: boolean) =>
    this.call<ImportReport>(`/projects/${key}/import/jira-api?dryRun=${dryRun}`, {
      method: 'POST',
      body: JSON.stringify({ jql, limit }),
    });
  /** The project's latest whole-project sync; the API sends an empty body when there is none. */
  jiraSync = async (key: string) => {
    const s = await this.call<Partial<SyncState>>(`/projects/${key}/import/jira-api/sync`);
    return s.id ? (s as SyncState) : null;
  };
  startJiraSync = (key: string, jql: string) =>
    this.call<SyncState>(`/projects/${key}/import/jira-api/sync`, { method: 'POST', body: JSON.stringify({ jql }) });
  stopJiraSync = (key: string) => this.call<SyncState>(`/projects/${key}/import/jira-api/sync`, { method: 'DELETE' });
  testrail = () => this.call<TestRailSettings>('/testrail/settings');
  connectTestRail = (body: { site: string; email: string; key: string }) =>
    this.call<TestRailSettings>('/testrail/settings', { method: 'PUT', body: JSON.stringify(body) });
  disconnectTestRail = () => this.call<TestRailSettings>('/testrail/settings', { method: 'DELETE' });
  testrailProjects = () => this.call<TestRailProject[]>('/testrail/projects');
  /** TestRail runs and results, newest first; pull the cases first. */
  importTestRailRuns = (key: string, body: { project: number; suite?: number; days?: number; limit?: number }, dryRun: boolean) =>
    this.call<ImportReport>(`/projects/${key}/import/testrail-runs?dryRun=${dryRun}`, { method: 'POST', body: JSON.stringify(body) });
  importFromTestRail = (key: string, project: number, suite: number | undefined, dryRun: boolean) =>
    this.call<ImportReport>(`/projects/${key}/import/testrail-api?dryRun=${dryRun}`, {
      method: 'POST',
      body: JSON.stringify(suite ? { project, suite } : { project }),
    });
  github = () => this.call<GithubSettings>('/integrations/github');
  connectGithub = () => this.call<GithubSettings>('/integrations/github', { method: 'PUT' });
  cases = (key: string) => this.call<{ ref: string; title: string }[]>(`/projects/${key}/cases`);
  cover = (criterionId: string, testCaseRef: string) =>
    this.call(`/criteria/${criterionId}/coverage`, { method: 'POST', body: JSON.stringify({ testCaseRef }) });
  runs = (key: string) => this.call<RunSummary[]>(`/projects/${key}/runs`);
  /** Plans plain-English cases for a browser runner; dryRun only shows the plan. */
  /** ai: let the team's model rewrite steps the runner can't read. Off unless asked for. */
  startBrowserRun = (key: string, body: { baseUrl?: string; environmentId?: string; name?: string; tag?: string; caseRefs?: string[] }, dryRun: boolean, ai = false) =>
    this.call<BrowserPlan>(`/projects/${key}/browser-runs?dryRun=${dryRun}&ai=${ai}`, { method: 'POST', body: JSON.stringify(body) });
  browserQueue = (ref: string) => this.call<{ queued: number; running: number; done: number }>(`/runs/${ref}/browser-queue`);
  testAutomation = (key: string) => this.call<AutomationOverview>(`/projects/${key}/test-automation`);
  /** A token of its own for a browser runner. It is shown once and can be ended like any other. */
  runnerToken = async () => {
    const { token } = await this.call<{ token: string }>('/tokens', { method: 'POST', body: JSON.stringify({ kind: 'agent', name: 'Browser runner', workspaceId: this.workspaceId }) });
    return { token, workspace: this.workspaceId };
  };
  environments = (key: string) => this.call<TestEnvironment[]>(`/projects/${key}/environments`);
  saveEnvironment = (key: string, body: { name: string; baseUrl: string; variables: { name: string; value?: string; secret: boolean }[]; login?: { user: string; password?: string } | null }, id?: string) =>
    this.call<TestEnvironment>(`/projects/${key}/environments${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  deleteEnvironment = (key: string, id: string) => this.call(`/projects/${key}/environments/${id}`, { method: 'DELETE' });
  suites = (key: string) => this.call<TestSuite[]>(`/projects/${key}/suites`);
  suite = (key: string, id: string) => this.call<TestSuiteDetail>(`/projects/${key}/suites/${id}`);
  saveSuite = (key: string, body: SuiteBody, id?: string) =>
    this.call<TestSuiteDetail>(`/projects/${key}/suites${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  deleteSuite = (key: string, id: string) => this.call(`/projects/${key}/suites/${id}`, { method: 'DELETE' });
  runSuite = (key: string, id: string, dryRun: boolean) =>
    this.call<BrowserPlan>(`/projects/${key}/suites/${id}/run?dryRun=${dryRun}`, { method: 'POST', body: '{}' });
  suitePlaywright = (key: string, id: string) => this.call<{ name: string; code: string }>(`/projects/${key}/suites/${id}/playwright`);
  suiteSchedules = (key: string) => this.call<SuiteSchedule[]>(`/projects/${key}/suite-schedules`);
  saveSuiteSchedule = (key: string, body: ScheduleBody, id?: string) =>
    this.call<SuiteSchedule>(`/projects/${key}/suite-schedules${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  switchSuiteSchedule = (key: string, id: string, on: boolean) =>
    this.call<SuiteSchedule>(`/projects/${key}/suite-schedules/${id}/${on ? 'resume' : 'pause'}`, { method: 'POST' });
  deleteSuiteSchedule = (key: string, id: string) => this.call(`/projects/${key}/suite-schedules/${id}`, { method: 'DELETE' });
  codeProjects = (key: string) => this.call<CodeProjects>(`/projects/${key}/code-projects`);
  addCodeProjects = (key: string, projects: { runner: string; path: string }[]) =>
    this.call<CodeProjects>(`/projects/${key}/code-projects`, { method: 'POST', body: JSON.stringify({ projects }) });
  readCodeProject = (key: string, id: string) => this.call<CodeProjects>(`/projects/${key}/code-projects/${id}/read`, { method: 'POST' });
  removeCodeProject = (key: string, id: string) => this.call<CodeProjects>(`/projects/${key}/code-projects/${id}`, { method: 'DELETE' });
  codePlan = (key: string, id: string) => this.call<CodePlan | null>(`/projects/${key}/code-projects/${id}/plan`);
  makeCodePlan = (key: string, id: string) => this.call<CodePlan>(`/projects/${key}/code-projects/${id}/plan`, { method: 'POST' });
  changePlanTest = (key: string, id: string, testId: string, body: { title?: string; goal?: string; useCase?: string; steps?: PlanStep[]; leftOut?: boolean }) =>
    this.call<CodePlan>(`/projects/${key}/code-projects/${id}/plan/tests/${testId}`, { method: 'PATCH', body: JSON.stringify(body) });
  runCodePlan = (key: string, id: string, body: { ids: string[]; baseUrl?: string; environmentId?: string }) =>
    this.call<{ run: string }>(`/projects/${key}/code-projects/${id}/plan/run`, { method: 'POST', body: JSON.stringify(body) });
  codeTests = (key: string) => this.call<CodeTest[]>(`/projects/${key}/code-tests`);
  runCodeTests = (key: string, ids: string[]) => this.call<{ run: string }>(`/projects/${key}/code-runs`, { method: 'POST', body: JSON.stringify({ ids }) });
  explorations = (key: string) => this.call<ExplorationRow[]>(`/projects/${key}/explorations`);
  exploration = (key: string, id: string) => this.call<Exploration>(`/projects/${key}/explorations/${id}`);
  explore = (key: string, body: { baseUrl?: string; environmentId?: string; startPath?: string; maxPages?: number; goal?: string; firstCaseRef?: string }) =>
    this.call<Exploration>(`/projects/${key}/explorations`, { method: 'POST', body: JSON.stringify(body) });
  aiExplorationDrafts = (key: string, id: string) =>
    this.call<{ added: number; dropped: number }>(`/projects/${key}/explorations/${id}/ai-drafts`, { method: 'POST' });
  acceptExplorationDrafts = (key: string, id: string, ids: string[], suiteId?: string) =>
    this.call<{ accepted: string[]; runnable: string[]; failed: { title: string; reason: string }[] }>(`/projects/${key}/explorations/${id}/accept`, {
      method: 'POST', body: JSON.stringify({ ids, ...(suiteId ? { suiteId } : {}) }),
    });
  answerExplorationDraft = (key: string, id: string, draftId: string, sees: string) =>
    this.call(`/projects/${key}/explorations/${id}/drafts/${draftId}`, { method: 'PUT', body: JSON.stringify({ sees }) });
  explorationPicture = (id: string) => this.fileUrl(`/exploration-pictures/${id}`, (status) => tr(`screenshot ${status}`));
  rejectExplorationDrafts = (key: string, id: string, ids: string[]) =>
    this.call<{ rejected: number }>(`/projects/${key}/explorations/${id}/reject`, { method: 'POST', body: JSON.stringify({ ids }) });
  heals = (key: string) => this.call<StepHeal[]>(`/projects/${key}/heals`);
  decideHeal = (key: string, id: string, accept: boolean) =>
    this.call<{ caseRef: string }>(`/projects/${key}/heals/${id}/${accept ? 'accept' : 'dismiss'}`, { method: 'POST' });
  pictures = (key: string) => this.call<TestPicture[]>(`/projects/${key}/pictures`);
  picture = (key: string, id: string) => this.call<TestPicture>(`/projects/${key}/pictures/${id}`);
  /** A picture as an object URL. The version is in the address, so one kept on this device is never an old one. */
  pictureFile = (key: string, id: string, which: 'approved' | 'latest', version: string) =>
    this.fileUrl(`/projects/${key}/pictures/${id}/${which}?v=${version}`, (status) => tr(`picture ${status}`));
  decidePicture = (key: string, id: string, version: string, approve: boolean) =>
    this.call<TestPicture>(`/projects/${key}/pictures/${id}/${approve ? 'approve' : 'bug'}`, { method: 'POST', body: JSON.stringify({ version }) });
  removePicture = (key: string, id: string) => this.call(`/projects/${key}/pictures/${id}`, { method: 'DELETE' });
  /** A runner's screenshot as an object URL (images need the auth header, so no plain src). */
  shot = (id: string) => this.fileUrl(`/shots/${id}`, (status) => tr(`screenshot ${status}`));
  video = (id: string) => this.fileUrl(`/videos/${id}`, (status) => tr(`video ${status}`));
  runMap = (ref: string) => this.call<RunMap>(`/runs/${ref}/map`);
  pagePicture = (id: string) => this.fileUrl(`/run-pages/${id}`, (status) => tr(`screenshot ${status}`));
  /** What a running test shows right now. It is never kept on this device. */
  liveScreen = async (id: string): Promise<string> => {
    const res = await fetch(`/v1/live-screens/${id}`, { headers: { authorization: `Bearer ${this.token}`, ...(this.workspaceId ? { 'x-trace-workspace': this.workspaceId } : {}) } });
    if (!res.ok) throw new Error(tr(`screenshot ${res.status}`));
    return URL.createObjectURL(await res.blob());
  };
  runFailures = (ref: string) => this.call<RunFailures>(`/runs/${ref}/failures`);
  run = (ref: string) => this.call<RunDetail>(`/runs/${ref}`);
  triage = (ref: string) => this.call<TriageReport>(`/runs/${ref}/triage`);
  runTriage = (ref: string, useAi: boolean) =>
    this.call<TriageReport>(`/runs/${ref}/triage`, { method: 'POST', body: JSON.stringify({ useAi }) });
  fileGroup = (ref: string, id: number, title: string) =>
    this.call<{ filed: WorkItem }>(`/runs/${ref}/triage/groups/${id}/file`, { method: 'POST', body: JSON.stringify({ title }) });
  codeSummary = (ref: string) => this.call<CodeSummary>(`/items/${ref}/code-summary`);
  summarizeCode = (ref: string, useAi: boolean) =>
    this.call<CodeSummary>(`/items/${ref}/code-summary`, { method: 'POST', body: JSON.stringify({ useAi }) });
  suggestedCommits = (ref: string) => this.call<{ ref: string; commits: SuggestedCommit[] }>(`/items/${ref}/suggested-commits`);
  unlinkedCommits = (key: string) => this.call<{ project: string; commits: UnlinkedCommit[] }>(`/projects/${key}/unlinked-commits`);
  suggestCommits = (key: string, ids?: string[]) =>
    this.call<{ commits: UnlinkedCommit[]; model: string; matched: number }>(`/projects/${key}/unlinked-commits/suggest`, {
      method: 'POST',
      body: JSON.stringify(ids ? { ids } : {}),
    });
  linkCommit = (id: string, ref: string, via?: 'ai' | 'rules') =>
    this.call<{ linkedTo: string }>(`/unlinked-commits/${id}/link`, { method: 'POST', body: JSON.stringify({ ref, via }) });
  ignoreCommit = (id: string) => this.call(`/unlinked-commits/${id}/ignore`, { method: 'POST' });
  pickTests = (key: string, files: string[]) =>
    this.call<TestPicks>(`/projects/${key}/test-picks`, { method: 'POST', body: JSON.stringify({ files }) });
  features = (key: string) => this.call<FeatureNode[]>(`/projects/${key}/features`);
  caseList = (key: string, deleted = false) => this.call<TestCaseRow[]>(`/projects/${key}/cases${deleted ? '?deleted=true' : ''}`);
  testCase = (ref: string) => this.call<TestCaseDetail>(`/cases/${ref}`);
  createCase = (key: string, body: CaseFields & { title: string; itemRefs?: string[] }) =>
    this.call<TestCaseRow>(`/projects/${key}/cases`, { method: 'POST', body: JSON.stringify(body) });
  updateCase = (ref: string, body: CaseFields) =>
    this.call<TestCaseDetail>(`/cases/${ref}`, { method: 'PATCH', body: JSON.stringify(body) });
  caseRules = (key: string) => this.call<CaseRules>(`/projects/${key}/case-rules`);
  setCaseRules = (key: string, rules: Partial<CaseRules>) =>
    this.call<CaseRules>(`/projects/${key}/case-rules`, { method: 'PUT', body: JSON.stringify(rules) });
  /** Sends a draft for review; the answer carries the test design findings. */
  sharedSteps = (key: string) => this.call<SharedSteps[]>(`/projects/${key}/shared-steps`);
  sharedStepsUses = (key: string, id: string) => this.call<{ ref: string; title: string; status: CaseStatus }[]>(`/projects/${key}/shared-steps/${id}/cases`);
  saveSharedSteps = (key: string, body: { title: string; steps: TestStep[] }, id?: string) =>
    this.call<SharedSteps & { updated: { cases: number; drafts: number } }>(`/projects/${key}/shared-steps${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST', body: JSON.stringify(body),
    });
  deleteSharedSteps = (key: string, id: string) => this.call<{ id: string; cases: number }>(`/projects/${key}/shared-steps/${id}`, { method: 'DELETE' });
  submitCase = (ref: string) => this.call<TestCaseDetail & { findings: CaseFinding[] }>(`/cases/${ref}/submit`, { method: 'POST' });
  approveCase = (ref: string, note?: string) =>
    this.call<TestCaseDetail>(`/cases/${ref}/approve`, { method: 'POST', body: JSON.stringify({ note }) });
  rejectCase = (ref: string, note: string) =>
    this.call<TestCaseDetail>(`/cases/${ref}/reject`, { method: 'POST', body: JSON.stringify({ note }) });
  deprecateCase = (ref: string) => this.call<TestCaseDetail>(`/cases/${ref}/deprecate`, { method: 'POST' });
  restoreCase = (ref: string) => this.call<TestCaseDetail>(`/cases/${ref}/restore`, { method: 'POST' });
  mapCase = (ref: string, itemRef: string) =>
    this.call<TestCaseDetail>(`/cases/${ref}/items`, { method: 'POST', body: JSON.stringify({ ref: itemRef }) });
  unmapCase = (ref: string, itemRef: string) => this.call<TestCaseDetail>(`/cases/${ref}/items/${itemRef}`, { method: 'DELETE' });
  itemTests = (ref: string) => this.call<ItemTests>(`/items/${ref}/tests`);
  createRun = (
    key: string,
    body: {
      name: string; description?: string; releaseId?: string; assignTo?: string; caseRefs?: string[];
      scope?: 'all' | 'feature' | 'item'; feature?: string; itemRef?: string;
    },
  ) => this.call<RunDetail>(`/projects/${key}/runs`, { method: 'POST', body: JSON.stringify(body) });
  testOverview = (key: string) => this.call<TestOverview>(`/projects/${key}/test-overview`);
  milestones = (key: string) => this.call<Milestone[]>(`/projects/${key}/milestones`);
  createMilestone = (key: string, name: string, targetDate?: string) =>
    this.call<{ id: string }>(`/projects/${key}/releases`, { method: 'POST', body: JSON.stringify({ name, ...(targetDate ? { targetDate } : {}) }) });
  testRuns = (key: string) => this.call<{ open: RunRow[]; completed: RunRow[]; plans: RunPlan[] }>(`/projects/${key}/test-runs`);
  // ---- TestRail parity ----
  createPlan = (
    key: string,
    body: { name: string; description?: string; releaseId?: string; runs: Parameters<Api['createRun']>[1][] },
  ) => this.call<RunPlan>(`/projects/${key}/plans`, { method: 'POST', body: JSON.stringify(body) });
  plan = (ref: string) => this.call<RunPlan>(`/plans/${ref}`);
  updatePlan = (ref: string, body: { name?: string; description?: string | null; releaseId?: string | null }) =>
    this.call<RunPlan>(`/plans/${ref}`, { method: 'PATCH', body: JSON.stringify(body) });
  addPlanRun = (ref: string, body: Parameters<Api['createRun']>[1]) =>
    this.call<RunPlan>(`/plans/${ref}/runs`, { method: 'POST', body: JSON.stringify(body) });
  closePlan = (ref: string) => this.call<RunPlan>(`/plans/${ref}/close`, { method: 'POST' });
  updateRun = (ref: string, body: { name?: string; description?: string | null; releaseId?: string | null }) =>
    this.call<RunDetail>(`/runs/${ref}`, { method: 'PATCH', body: JSON.stringify(body) });
  rerun = (ref: string, body: { name?: string; only?: ResultStatus[] }) =>
    this.call<RunDetail>(`/runs/${ref}/rerun`, { method: 'POST', body: JSON.stringify(body) });
  addTests = (ref: string, caseRefs: string[]) =>
    this.call<RunDetail>(`/runs/${ref}/tests`, { method: 'POST', body: JSON.stringify({ caseRefs }) });
  removeTests = (ref: string, caseRefs: string[]) =>
    this.call<RunDetail>(`/runs/${ref}/tests/remove`, { method: 'POST', body: JSON.stringify({ caseRefs }) });
  bulkResult = (ref: string, body: { caseRefs: string[]; status: ResultStatus; customStatusId?: string; message?: string }) =>
    this.call<RunDetail>(`/runs/${ref}/results/bulk`, { method: 'POST', body: JSON.stringify(body) });
  resultStatuses = (key: string) => this.call<ResultStatusDef[]>(`/projects/${key}/result-statuses`);
  addResultStatus = (key: string, body: { name: string; color?: string; countsAs: string }) =>
    this.call<ResultStatusDef>(`/projects/${key}/result-statuses`, { method: 'POST', body: JSON.stringify(body) });
  updateResultStatus = (key: string, id: string, body: { name?: string; color?: string; countsAs?: string; active?: boolean }) =>
    this.call<ResultStatusDef>(`/projects/${key}/result-statuses/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  bulkCases = (key: string, body: { caseRefs: string[]; action: BulkCaseAction; feature?: string; type?: string; priority?: string }) =>
    this.call<{ action: BulkCaseAction; cases: number; created: string[] }>(`/projects/${key}/cases/bulk`, { method: 'POST', body: JSON.stringify(body) });
  deleteCase = (ref: string) => this.call<TestCaseDetail>(`/cases/${ref}`, { method: 'DELETE' });
  undeleteCase = (ref: string) => this.call<TestCaseDetail>(`/cases/${ref}/undelete`, { method: 'POST' });
  caseResults = (ref: string) => this.call<CaseResults>(`/cases/${ref}/results`);
  caseHistory = (ref: string) => this.call<CaseHistoryRow[]>(`/cases/${ref}/history`);
  comparisonReport = (key: string, runs?: string[]) =>
    this.call<ComparisonReport>(`/projects/${key}/reports/comparison${runs?.length ? `?runs=${encodeURIComponent(runs.join(','))}` : ''}`);
  distributionReport = (key: string) => this.call<DistributionReport>(`/projects/${key}/reports/distribution`);
  activityReport = (key: string, days = 14) => this.call<ActivityReport>(`/projects/${key}/reports/activity?days=${days}`);
  runInsight = (ref: string) => this.call<Insight>(`/runs/${ref}/insight?tz=${zone()}`);
  testFirst = (ref: string) => this.call<TestFirst[]>(`/runs/${ref}/test-first`);
  milestoneInsight = (key: string, id: string) => this.call<MilestoneInsight>(`/projects/${key}/milestones/${id}/insight?tz=${zone()}`);
  defectsReport = (key: string, days: number) => this.call<DefectsReport>(`/projects/${key}/reports/defects?days=${days}`);
  testersReport = (key: string, days: number) => this.call<TestersReport>(`/projects/${key}/reports/testers?days=${days}`);
  failingReport = (key: string, days: number) => this.call<FailingReport>(`/projects/${key}/reports/failing?days=${days}`);
  releaseReport = (key: string, scope: ReportScope) =>
    this.call<ReleaseReportData>(`/projects/${key}/release-report?${scope.milestone ? `milestone=${scope.milestone}` : `runs=${scope.runs!.join(',')}`}&tz=${zone()}`);
  savedReports = (key: string) => this.call<SavedReportRow[]>(`/projects/${key}/saved-reports`);
  savedReport = (key: string, id: string) => this.call<SavedReport>(`/projects/${key}/saved-reports/${id}`);
  saveReport = (key: string, body: ReportScope & { name: string; note?: string; shared?: boolean }) =>
    this.call<SavedReport>(`/projects/${key}/saved-reports`, { method: 'POST', body: JSON.stringify({ ...body, tz: decodeURIComponent(zone()) }) });
  updateReport = (key: string, id: string, body: { name?: string; note?: string; shared?: boolean }) =>
    this.call<SavedReport>(`/projects/${key}/saved-reports/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  refreshReport = (key: string, id: string) =>
    this.call<SavedReport>(`/projects/${key}/saved-reports/${id}/refresh?tz=${zone()}`, { method: 'POST' });
  deleteReport = (key: string, id: string) => this.call<{ id: string }>(`/projects/${key}/saved-reports/${id}`, { method: 'DELETE' });
  /** Downloads a CSV the API makes: the case repository or one run's results. */
  csv = async (path: string) => {
    const res = await fetch(`/v1${path}`, {
      headers: { authorization: `Bearer ${this.token}`, ...(this.workspaceId ? { 'x-trace-workspace': this.workspaceId } : {}) },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? res.statusText);
    return res.blob();
  };
  todo = (key: string, user?: string) => this.call<TodoList>(`/projects/${key}/todo${user ? `?user=${encodeURIComponent(user)}` : ''}`);
  testReports = (key: string) => this.call<TestReports>(`/projects/${key}/test-reports`);
  caseReview = (key: string) => this.call<CaseReview>(`/projects/${key}/case-review`);
  testPlan = (key: string, releaseId: string) => this.call<TestPlan>(`/projects/${key}/milestones/${releaseId}/plan`);
  saveTestPlan = (key: string, releaseId: string, text: Partial<PlanText>) =>
    this.call<TestPlan>(`/projects/${key}/milestones/${releaseId}/plan`, { method: 'PUT', body: JSON.stringify(text) });
  signOff = (key: string, releaseId: string, note: string) =>
    this.call<TestPlan>(`/projects/${key}/milestones/${releaseId}/signoff`, { method: 'POST', body: JSON.stringify({ note }) });
  withdrawSignOff = (key: string, releaseId: string) =>
    this.call<TestPlan>(`/projects/${key}/milestones/${releaseId}/signoff`, { method: 'DELETE' });
  charters = (key: string, releaseId?: string) =>
    this.call<CharterList>(`/projects/${key}/charters${releaseId ? `?release=${releaseId}` : ''}`);
  createCharter = (key: string, body: { kind: string; itemRef?: string; releaseId?: string; testerId?: string }) =>
    this.call<Charter>(`/projects/${key}/charters`, { method: 'POST', body: JSON.stringify(body) });
  updateCharter = (id: string, body: { status?: 'in_progress' | 'done'; notes?: string; testerId?: string | null }) =>
    this.call<Charter>(`/charters/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  assignTests = (run: string, userId: string | null, caseRefs?: string[]) =>
    this.call<RunDetail>(`/runs/${run}/assign`, { method: 'POST', body: JSON.stringify({ userId, ...(caseRefs ? { caseRefs } : {}) }) });
  runTest = (ref: string, caseRef: string) => this.call<RunTest>(`/runs/${ref}/tests/${caseRef}`);
  addRowResult = (ref: string, caseRef: string, row: number, body: { status: ResultStatus; message?: string }) =>
    this.call<RunDetail>(`/runs/${ref}/results/${caseRef}/rows/${row}`, { method: 'POST', body: JSON.stringify(body) });
  addResult = (ref: string, body: { caseRef: string; status: ResultStatus; message?: string; durationMs?: number; customStatusId?: string }) =>
    this.call<RunDetail>(`/runs/${ref}/results`, { method: 'POST', body: JSON.stringify(body) });
  closeRun = (ref: string) => this.call<RunDetail>(`/runs/${ref}/close`, { method: 'POST' });
  fileDefect = (ref: string, caseRef: string) =>
    this.call<WorkItem>(`/runs/${ref}/results/${caseRef}/defect`, { method: 'POST', body: JSON.stringify({}) });
  startRun = (key: string, name: string, caseRefs: string[]) =>
    this.call<RunDetail>(`/projects/${key}/runs`, { method: 'POST', body: JSON.stringify({ name, caseRefs }) });
  gaps = (key: string, releaseId: string) =>
    this.call<CoverageGaps>(`/projects/${key}/coverage-gaps${releaseId ? `?releaseId=${releaseId}` : ''}`);
  brief = (releaseId: string) => this.call<ReleaseBrief>(`/releases/${releaseId}/brief`);
  writeBrief = (releaseId: string, useAi: boolean) =>
    this.call<ReleaseBrief>(`/releases/${releaseId}/brief`, { method: 'POST', body: JSON.stringify({ useAi }) });
  dashboards = () => this.call<DashboardSummary[]>('/dashboards');
  customDashboard = (id: string) => this.call<CustomDashboard>(`/dashboards/${id}`);
  saveDashboard = (id: string | null, body: { name: string; shared: boolean; widgets: WidgetSpec[] }) =>
    this.call<CustomDashboard>(id ? `/dashboards/${id}` : '/dashboards', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  deleteDashboard = (id: string) => this.call<{ deleted: string }>(`/dashboards/${id}`, { method: 'DELETE' });
  previewWidget = (widget: WidgetSpec) =>
    this.call<RenderedWidget>('/dashboards/preview', { method: 'POST', body: JSON.stringify({ widget }) });
  audit = (q: { action?: string; actor?: string; before?: number }) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '') as [string, string][]);
    return this.call<{ events: AuditEvent[]; next: number | null }>(`/audit?${p}`);
  };
  auditCsv = async (q: { action?: string; actor?: string }) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]);
    const res = await fetch(`/v1/audit/export.csv?${p}`, {
      headers: { authorization: `Bearer ${this.token}`, 'x-trace-workspace': this.workspaceId },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? res.statusText);
    return res.blob();
  };
  /** Trace's share tunnel: the public address that opens Trace from another computer. */
  share = () => this.call<Tunnel>('/server/share');
  /** Only where the tunnel says `control`: Trace's Mac app opens it itself. */
  setShare = (on: boolean) => this.call('/server/share', { method: 'PUT', body: JSON.stringify({ on }) });
  setWebhookTunnel = (on: boolean) => this.call('/server/webhook-tunnel', { method: 'PUT', body: JSON.stringify({ on }) });
  setSsoRequired = (required: boolean) =>
    this.call<{ ssoRequired: boolean }>('/workspace/sso', { method: 'PUT', body: JSON.stringify({ required }) });
  move = (ref: string, status: Status) =>
    this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify({ status }) });
  /** Moves an item to one of its project's own statuses, by id or name. */
  setState = (ref: string, state: string, extras: MoveExtras = {}) =>
    this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify({ state, ...extras }) });
  /** Sets custom field values by field id or name; null clears one. */
  setFields = (ref: string, fields: FieldValues) =>
    this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify({ fields }) });
  setResolution = (ref: string, resolution: string) =>
    this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify({ resolution }) });
  tick = (ref: string, checklist: string, text: string, done: boolean) =>
    this.call<ItemChecklist[]>(`/items/${ref}/checks`, { method: 'PUT', body: JSON.stringify({ checklist, text, done }) });
  workSettings = (key: string) => this.call<WorkSettings>(`/projects/${key}/work-settings`);
  setWorkSettings = (key: string, body: Partial<WorkSettings>) =>
    this.call<WorkSettings>(`/projects/${key}/work-settings`, { method: 'PUT', body: JSON.stringify(body) });
  fields = (key: string) => this.call<CustomField[]>(`/projects/${key}/fields`);
  setFieldsConfig = (key: string, fields: { id?: string; name: string; kind: CustomField['kind']; options?: string[]; itemTypes?: string[] }[]) =>
    this.call<CustomField[]>(`/projects/${key}/fields`, { method: 'PUT', body: JSON.stringify({ fields }) });
  /** What the Create window asks for, per issue type. */
  createForms = (key: string) => this.call<CreateForms>(`/projects/${key}/create-forms`);
  setCreateForm = (key: string, type: string, fields: FormField[]) =>
    this.call<CreateForms>(`/projects/${key}/create-forms/${encodeURIComponent(type)}`, { method: 'PUT', body: JSON.stringify({ fields }) });
  resetCreateForm = (key: string, type: string) => this.call<CreateForms>(`/projects/${key}/create-forms/${encodeURIComponent(type)}`, { method: 'DELETE' });
  /** Takes over the create screens of a Jira project, with their custom fields. */
  copyCreateForms = (key: string, projectKey: string) =>
    this.call<CopiedForms>(`/projects/${key}/create-forms/from-jira`, { method: 'POST', body: JSON.stringify({ projectKey }) });
  checklists = (key: string) => this.call<Checklist[]>(`/projects/${key}/checklists`);
  setChecklists = (key: string, checklists: { id?: string; name: string; items: string[]; itemTypes?: string[] }[]) =>
    this.call<Checklist[]>(`/projects/${key}/checklists`, { method: 'PUT', body: JSON.stringify({ checklists }) });
  wip = (key: string) => this.call<WipReport>(`/projects/${key}/wip`);
  flow = (key: string, days: number, query = '') =>
    this.call<FlowReport>(`/projects/${key}/flow?days=${days}${query ? `&query=${encodeURIComponent(query)}` : ''}`);
  boards = (key: string) => this.call<Board[]>(`/projects/${key}/boards`);
  board = (key: string, id: string) => this.call<Board>(`/projects/${key}/boards/${encodeURIComponent(id)}`);
  createBoard = (key: string, body: BoardInput & { name: string }) =>
    this.call<Board>(`/projects/${key}/boards`, { method: 'POST', body: JSON.stringify(body) });
  updateBoard = (key: string, id: string, body: BoardInput) =>
    this.call<Board>(`/projects/${key}/boards/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
  removeBoard = (key: string, id: string) =>
    this.call<{ removed: string }>(`/projects/${key}/boards/${encodeURIComponent(id)}`, { method: 'DELETE' });
  issueTypes = (key: string) => this.call<IssueType[]>(`/projects/${key}/issue-types`);
  setIssueTypes = (key: string, types: { id?: string; name: string; base: string; subtask: boolean; top?: boolean }[], moves: Record<string, string> = {}) =>
    this.call<IssueType[]>(`/projects/${key}/issue-types`, { method: 'PUT', body: JSON.stringify({ types, moves }) });
  /** Changes an item's issue type, by id or name; its base type follows. */
  setIssueType = (ref: string, issueType: string) =>
    this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify({ issueType }) });
  /** Puts an item in exactly these components, by name. */
  setComponents = (ref: string, components: string[]) =>
    this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify({ components }) });
  repositories = (key: string) => this.call<RepoSettings>(`/projects/${key}/repositories`);
  connectRepo = (key: string, body: { repo: string; token: string; baseUrl?: string }) =>
    this.call<ConnectedRepo>(`/projects/${key}/repositories`, { method: 'POST', body: JSON.stringify(body) });
  backfillRepo = (key: string, id: string, days = 90) =>
    this.call<ConnectedRepo>(`/projects/${key}/repositories/${id}/backfill`, { method: 'POST', body: JSON.stringify({ days }) });
  checkRepo = (key: string, id: string, ping = false) =>
    this.call<ConnectedRepo>(`/projects/${key}/repositories/${id}/${ping ? 'test' : 'check'}`, { method: 'POST' });
  browseRepos = (key: string, owner: string, token: string) =>
    this.call<{ owner: string; repositories: BrowsedRepo[] }>(`/projects/${key}/repositories/browse`, { method: 'POST', body: JSON.stringify({ owner, token }) });
  disconnectRepo = (key: string, id: string) =>
    this.call<{ ok: boolean; removedFromGithub: boolean }>(`/projects/${key}/repositories/${id}`, { method: 'DELETE' });
  components = (key: string) => this.call<Component[]>(`/projects/${key}/components`);
  addComponent = (key: string, c: { name: string; description?: string; leadId?: string | null }) =>
    this.call<Component>(`/projects/${key}/components`, { method: 'POST', body: JSON.stringify(c) });
  updateComponent = (key: string, id: string, c: { name?: string; description?: string; leadId?: string | null }) =>
    this.call<Component>(`/projects/${key}/components/${id}`, { method: 'PATCH', body: JSON.stringify(c) });
  removeComponent = (key: string, id: string, moveTo?: string) =>
    this.call<{ removed: string; items: number; movedTo: string | null }>(
      `/projects/${key}/components/${id}${moveTo ? `?moveTo=${encodeURIComponent(moveTo)}` : ''}`,
      { method: 'DELETE' },
    );
  // The project plan: PMBOK processes, registers, budget, baselines and AI drafts.
  projectPlan = (key: string) => this.call<ProjectPlan>(`/projects/${key}/plan`);
  tailorProcess = (key: string, process: string, choice: 'not_needed' | 'elsewhere' | 'needed', reason?: string) =>
    this.call<ProjectPlan>(`/projects/${key}/plan/processes/${process}`, { method: 'PUT', body: JSON.stringify({ choice, ...(reason ? { reason } : {}) }) });
  writePlanPage = (key: string, kind: string) =>
    this.call<{ ref: string; title: string }>(`/projects/${key}/plan/pages`, { method: 'POST', body: JSON.stringify({ kind }) });
  saveBaseline = (key: string, note: string) => this.call<ProjectPlan>(`/projects/${key}/plan/baselines`, { method: 'POST', body: JSON.stringify({ note }) });
  planRecords = (key: string) => this.call<PlanRecord[]>(`/projects/${key}/plan/records`);
  createRecord = (key: string, body: RecordInput & { kind: RecordKind; title: string }) =>
    this.call<PlanRecord>(`/projects/${key}/plan/records`, { method: 'POST', body: JSON.stringify(body) });
  updateRecord = (key: string, id: string, body: RecordInput) =>
    this.call<PlanRecord>(`/projects/${key}/plan/records/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  removeRecord = (key: string, id: string) => this.call(`/projects/${key}/plan/records/${id}`, { method: 'DELETE' });
  decideChange = (key: string, id: string, approve: boolean, note: string) =>
    this.call<PlanRecord>(`/projects/${key}/plan/records/${id}/decision`, { method: 'POST', body: JSON.stringify({ approve, note }) });
  recordWork = (key: string, id: string, title: string) =>
    this.call<PlanRecord>(`/projects/${key}/plan/records/${id}/work`, { method: 'POST', body: JSON.stringify({ title }) });
  budget = (key: string) => this.call<ProjectBudget>(`/projects/${key}/plan/budget`);
  setBudget = (key: string, body: Partial<BudgetSettings>) => this.call<ProjectBudget>(`/projects/${key}/plan/budget`, { method: 'PUT', body: JSON.stringify(body) });
  addCost = (key: string, body: { kind: 'planned' | 'actual'; category: string; title: string; amount: number; spentOn?: string }) =>
    this.call<ProjectBudget>(`/projects/${key}/plan/costs`, { method: 'POST', body: JSON.stringify(body) });
  removeCost = (key: string, id: string) => this.call<ProjectBudget>(`/projects/${key}/plan/costs/${id}`, { method: 'DELETE' });
  planDrafts = (key: string) => this.call<{ drafts: PlanDraft[] }>(`/projects/${key}/plan/drafts`);
  draftPlan = (key: string, body: { areas: PlanArea[]; processes?: string[]; notes?: string }) =>
    this.call<{ drafts: PlanDraft[]; questions: string[]; failed: { area: PlanArea; message: string }[] }>(`/projects/${key}/plan/drafts`, { method: 'POST', body: JSON.stringify(body) });
  acceptPlanDraft = (key: string, id: string, title?: string) =>
    this.call<{ id: string; kind: PlanDraft['kind']; result: string }>(`/projects/${key}/plan/drafts/${id}/accept`, { method: 'POST', body: JSON.stringify(title ? { title } : {}) });
  rejectPlanDraft = (key: string, id: string) => this.call(`/projects/${key}/plan/drafts/${id}/reject`, { method: 'POST' });
  members = () => this.call<Member[]>('/members');
  /** Everyone, with the people taken out of the workspace too. */
  allMembers = () => this.call<Member[]>('/members?all=true');
  /** Refused with status 409 and `unproved` when the email has an account that may be someone else's, unless `unproved` is sent. */
  inviteMember = (body: { email: string; name: string; role: string; unproved?: boolean }) =>
    this.call<Member & { inviteToken: string | null; emailed: boolean }>('/members', { method: 'POST', body: JSON.stringify(body) });
  setMemberRole = (id: string, role: string) => this.call<Member>(`/members/${id}`, { method: 'PATCH', body: JSON.stringify({ role }) });
  memberLink = (id: string) => this.call<MemberLink>(`/members/${id}/link`, { method: 'POST' });
  removeMember = (id: string) => this.call(`/members/${id}`, { method: 'DELETE' });
  // About the person, not a workspace: a workspace that requires two-step sign-in must not stop someone from turning it on.
  private account = <T>(path: string, body?: unknown) =>
    this.call<T>(`/auth/mfa${path}`, { headers: { 'x-trace-workspace': '' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  twoStep = () => this.account<TwoStepStatus>('');
  startTwoStep = (password: string) => this.account<{ secret: string; link: string }>('/start', { password });
  confirmTwoStep = (code: string) => this.account<{ recoveryCodes: string[] }>('/confirm', { code });
  renewRecoveryCodes = (code: string) => this.account<{ recoveryCodes: string[] }>('/recovery-codes', { code });
  turnOffTwoStep = (password: string, code: string) => this.account('/off', { password, code });
  resetMemberTwoStep = (id: string) => this.call(`/members/${id}/mfa`, { method: 'DELETE' });
  setTwoStepRequired = (required: boolean) => this.call<{ mfaRequired: boolean }>('/workspace/mfa', { method: 'PUT', body: JSON.stringify({ required }) });
  changePassword = (current: string, password: string, endTokens: boolean) =>
    this.call('/auth/password', { method: 'POST', body: JSON.stringify({ current, password, endTokens }) });
  projectAccess = (key: string) => this.call<ProjectAccess>(`/projects/${key}/access`);
  setProjectAccess = (key: string, body: { access?: 'open' | 'private'; defaultRoleId?: string }) =>
    this.call<ProjectAccess>(`/projects/${key}/access`, { method: 'PUT', body: JSON.stringify(body) });
  setProjectMember = (key: string, userId: string, body: { roleId: string; expiresAt?: string | null }) =>
    this.call<ProjectAccess>(`/projects/${key}/access/members/${userId}`, { method: 'PUT', body: JSON.stringify(body) });
  blockProjectMember = (key: string, userId: string) =>
    this.call<ProjectAccess>(`/projects/${key}/access/members/${userId}/block`, { method: 'PUT' });
  setProjectGroup = (key: string, groupId: string, body: { roleId: string; expiresAt?: string | null }) =>
    this.call<ProjectAccess>(`/projects/${key}/access/groups/${groupId}`, { method: 'PUT', body: JSON.stringify(body) });
  removeProjectGroup = (key: string, groupId: string) =>
    this.call<ProjectAccess>(`/projects/${key}/access/groups/${groupId}`, { method: 'DELETE' });
  copyProjectAccess = (key: string, from: string) =>
    this.call<ProjectAccess>(`/projects/${key}/access/copy`, { method: 'POST', body: JSON.stringify({ from }) });
  checkAccess = (key: string, userId: string) => this.call<AccessCheck>(`/projects/${key}/access/check?userId=${userId}`);
  accessOverview = () => this.call<AccessOverview>('/access');
  groups = () => this.call<Group[]>('/groups');
  createGroup = (name: string) => this.call<Group[]>('/groups', { method: 'POST', body: JSON.stringify({ name }) });
  renameGroup = (id: string, name: string) => this.call<Group[]>(`/groups/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
  removeGroup = (id: string) => this.call<Group[]>(`/groups/${id}`, { method: 'DELETE' });
  addToGroup = (id: string, userId: string) => this.call<Group[]>(`/groups/${id}/members/${userId}`, { method: 'PUT' });
  removeFromGroup = (id: string, userId: string) => this.call<Group[]>(`/groups/${id}/members/${userId}`, { method: 'DELETE' });
  removeProjectMember = (key: string, userId: string) =>
    this.call<ProjectAccess>(`/projects/${key}/access/members/${userId}`, { method: 'DELETE' });
  createProjectRole = (key: string, body: { name: string; description?: string; permissions: Permission[] }) =>
    this.call<ProjectAccess>(`/projects/${key}/access/roles`, { method: 'POST', body: JSON.stringify(body) });
  updateProjectRole = (key: string, id: string, body: Partial<{ name: string; description: string; permissions: Permission[] }>) =>
    this.call<ProjectAccess>(`/projects/${key}/access/roles/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  removeProjectRole = (key: string, id: string, moveTo?: string) =>
    this.call<ProjectAccess>(`/projects/${key}/access/roles/${id}${moveTo ? `?moveTo=${moveTo}` : ''}`, { method: 'DELETE' });
  workflow = (key: string) => this.call<WorkflowState[]>(`/projects/${key}/workflow`);
  setWorkflow = (key: string, states: { id?: string; name: string; stage: Status; itemTypes?: string[]; side?: boolean }[], moves: Record<string, string> = {}) =>
    this.call<WorkflowState[]>(`/projects/${key}/workflow`, { method: 'PUT', body: JSON.stringify({ states, moves }) });
  apps = () => this.call<{ serverReady: boolean; events: AppEventType[]; apps: MarketApp[] }>('/apps');
  appInstalls = (app?: string) => this.call<AppInstall[]>(`/apps/installs${app ? `?app=${encodeURIComponent(app)}` : ''}`);
  installApp = (body: { appId: string; name?: string; url: string; events: string[]; projects: string[] }) =>
    this.call<AppInstall>('/apps/installs', { method: 'POST', body: JSON.stringify(body) });
  updateInstall = (id: string, body: Partial<{ name: string; url: string; events: string[]; projects: string[]; enabled: boolean }>) =>
    this.call<AppInstall>(`/apps/installs/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  removeInstall = (id: string) => this.call(`/apps/installs/${id}`, { method: 'DELETE' });
  testInstall = (id: string) => this.call<SendResult>(`/apps/installs/${id}/test`, { method: 'POST' });
  appDeliveries = (id: string) => this.call<AppDelivery[]>(`/apps/installs/${id}/deliveries?limit=30`);
  retryDelivery = (id: string) => this.call<SendResult>(`/apps/deliveries/${id}/retry`, { method: 'POST' });

  // ---- automation ----
  ruleLibrary = () => this.call<{ rules: RuleTemplate[]; variables: string[] }>('/automation/library');
  rules = () => this.call<AutomationRule[]>('/automation/rules');
  createRule = (body: RuleInput) => this.call<AutomationRule>('/automation/rules', { method: 'POST', body: JSON.stringify(body) });
  updateRule = (id: string, body: Partial<RuleInput>) =>
    this.call<AutomationRule>(`/automation/rules/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  removeRule = (id: string) => this.call(`/automation/rules/${id}`, { method: 'DELETE' });
  ruleRuns = (id: string) => this.call<RuleRun[]>(`/automation/rules/${id}/runs?limit=30`);
  runRule = (id: string, ref?: string) =>
    this.call<RuleRun | { acted: number; runs: RuleRun[] }>(`/automation/rules/${id}/run`, { method: 'POST', body: JSON.stringify(ref ? { ref } : {}) });

  // ---- docs ----
  docTemplates = () => this.call<DocTemplate[]>('/docs/templates');
  docTree = (key: string) => this.call<DocNode[]>(`/projects/${key}/docs`);
  docHome = (key: string) => this.call<DocHome>(`/projects/${key}/docs/home`);
  docSpace = (key: string, space: string) => this.call<DocSpaceHome>(`/projects/${key}/docs/spaces/${encodeURIComponent(space)}`);
  starDocSpace = (key: string, space: string, on: boolean) =>
    this.call<DocSpace[]>(`/projects/${key}/docs/spaces/${encodeURIComponent(space)}/star`, { method: 'PUT', body: JSON.stringify({ on }) });
  addDocShortcut = (key: string, space: string, s: { title: string; url: string }) =>
    this.call<DocShortcut[]>(`/projects/${key}/docs/spaces/${encodeURIComponent(space)}/shortcuts`, { method: 'POST', body: JSON.stringify(s) });
  removeDocShortcut = (key: string, space: string, id: string) =>
    this.call<DocShortcut[]>(`/projects/${key}/docs/spaces/${encodeURIComponent(space)}/shortcuts/${id}`, { method: 'DELETE' });
  docSummaries = (key: string, numbers: number[]) =>
    this.call<{ number: number; summary: string }[]>(`/projects/${key}/docs/summaries`, { method: 'POST', body: JSON.stringify({ numbers }) });
  docRecent = (key: string) => this.call<(DocNode & { version: number; expired: boolean })[]>(`/projects/${key}/docs/recent`);
  doc = (key: string, n: number) => this.call<DocPage>(`/projects/${key}/docs/${n}`);
  createDoc = (key: string, body: { title: string; body?: string; emoji?: string; parent?: number | null; template?: string; release?: string }) =>
    this.call<DocPage>(`/projects/${key}/docs`, { method: 'POST', body: JSON.stringify(body) });
  saveDoc = (
    key: string, n: number,
    body: { title?: string; body?: string; content?: PageContent | null; emoji?: string; baseVersion?: number; note?: string; status?: DocStatus; verifiedUntil?: string | null; ownerId?: string | null; live?: boolean },
  ) => this.call<DocPage>(`/projects/${key}/docs/${n}`, { method: 'PATCH', body: JSON.stringify(body) });
  /** Starts a page's live draft (a Yjs update, base64) unless someone already did. */
  startLive = (key: string, n: number, body: { state: string; version: number }) =>
    this.call<{ id: string; started: boolean }>(`/projects/${key}/docs/${n}/live`, { method: 'PUT', body: JSON.stringify(body) });
  /** The session token, for the live editing socket (which can't send headers). */
  liveToken = () => this.token;
  moveDoc = (key: string, n: number, body: { parent: number | null; before?: number | null }) =>
    this.call<DocNode[]>(`/projects/${key}/docs/${n}/move`, { method: 'POST', body: JSON.stringify(body) });
  deleteDoc = (key: string, n: number) =>
    this.call<{ removed: string; title: string; movedUp: number }>(`/projects/${key}/docs/${n}`, { method: 'DELETE' });
  docVersions = (key: string, n: number) => this.call<DocVersionRow[]>(`/projects/${key}/docs/${n}/versions`);
  docVersion = (key: string, n: number, v: number) => this.call<DocVersion>(`/projects/${key}/docs/${n}/versions/${v}`);
  restoreDoc = (key: string, n: number, v: number) =>
    this.call<DocPage>(`/projects/${key}/docs/${n}/versions/${v}/restore`, { method: 'POST' });
  docComments = (key: string, n: number) => this.call<DocComment[]>(`/projects/${key}/docs/${n}/comments`);
  addDocComment = (key: string, n: number, body: { body: string; quote?: string }) =>
    this.call<DocComment[]>(`/projects/${key}/docs/${n}/comments`, { method: 'POST', body: JSON.stringify(body) });
  resolveDocComment = (key: string, n: number, id: string, resolved: boolean) =>
    this.call<DocComment[]>(`/projects/${key}/docs/${n}/comments/${id}`, { method: 'PATCH', body: JSON.stringify({ resolved }) });
  docToItems = (key: string, n: number, body: { type?: 'story' | 'task' | 'bug'; lines?: number[]; parentRef?: string; baseVersion?: number }) =>
    this.call<{ created: { line: number; ref: string; title: string }[]; page: DocPage }>(`/projects/${key}/docs/${n}/items`, { method: 'POST', body: JSON.stringify(body) });
  confluenceSpaces = (key: string) => this.call<{ site: string; spaces: ConfluenceSpace[] }>(`/projects/${key}/confluence/spaces`);
  confluenceLinks = (key: string) => this.call<ConfluenceLink[]>(`/projects/${key}/confluence/links`);
  linkConfluence = (key: string, body: { spaces?: string[]; all?: boolean; auto?: boolean }) =>
    this.call<ConfluenceLink[]>(`/projects/${key}/confluence/links`, { method: 'POST', body: JSON.stringify(body) });
  syncConfluence = (key: string, linkId?: string) =>
    this.call<ConfluenceLink[]>(linkId ? `/projects/${key}/confluence/links/${linkId}/sync` : `/projects/${key}/confluence/sync`, { method: 'POST' });
  stopConfluence = (key: string, linkId: string) =>
    this.call<ConfluenceLink[]>(`/projects/${key}/confluence/links/${linkId}/sync`, { method: 'DELETE' });
  setConfluenceAuto = (key: string, linkId: string, auto: boolean) =>
    this.call<ConfluenceLink[]>(`/projects/${key}/confluence/links/${linkId}`, { method: 'PATCH', body: JSON.stringify({ auto }) });
  unlinkConfluence = (key: string, linkId: string) =>
    this.call<ConfluenceLink[]>(`/projects/${key}/confluence/links/${linkId}`, { method: 'DELETE' });
  docAttachments = (key: string, n: number) => this.call<DocAttachment[]>(`/projects/${key}/docs/${n}/attachments`);
  /** A file on a page as an object URL (files need the auth header, so no plain src). */
  docFile = (id: string) => this.fileUrl(`/docs/files/${id}`, (status) => tr(status === 404 ? 'this file is not in Trace' : `file ${status}`));
  importConfluence = (key: string, body: { url: string; parent?: number | null }) =>
    this.call<DocPage>(`/projects/${key}/docs/import/confluence`, { method: 'POST', body: JSON.stringify(body) });
  searchDocs = (q: string, key?: string) =>
    this.call<DocHit[]>(`/docs/search?q=${encodeURIComponent(q)}${key ? `&project=${key}` : ''}`);
  itemDocs = (ref: string) => this.call<DocHit[]>(`/items/${ref}/docs`);

  // ---- a ticket: its fields, and everything that happens on it ----

  /** Changes any of a ticket's fields; null clears one. */
  patchItem = (ref: string, change: ItemChange) => this.call<WorkItem>(`/items/${ref}`, { method: 'PATCH', body: JSON.stringify(change) });
  activity = (ref: string) => this.call<TicketActivity>(`/items/${ref}/activity`);
  undoChange = (ref: string, historyId: string) => this.call<WorkItem>(`/items/${ref}/history/${historyId}/undo`, { method: 'POST' });
  addComment = (ref: string, body: string, parentId?: string) =>
    this.call<{ id: string }>(`/items/${ref}/comments`, { method: 'POST', body: JSON.stringify({ body, parentId }) });
  editComment = (ref: string, id: string, body: string) =>
    this.call<{ id: string }>(`/items/${ref}/comments/${id}`, { method: 'PATCH', body: JSON.stringify({ body }) });
  removeComment = (ref: string, id: string) => this.call<{ id: string }>(`/items/${ref}/comments/${id}`, { method: 'DELETE' });
  react = (ref: string, id: string, emoji: string, on: boolean) =>
    this.call<{ id: string }>(`/items/${ref}/comments/${id}/reactions`, { method: 'PUT', body: JSON.stringify({ emoji, on }) });
  attach = (ref: string, file: File) =>
    this.call<TicketFile>(`/items/${ref}/attachments?${new URLSearchParams({ name: file.name || 'picture.png', type: file.type })}`, {
      method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' },
    });
  /** A ticket's file as an object URL (files need the auth header, so no plain src). */
  ticketFile = (ref: string, id: string) => this.fileUrl(`/items/${ref}/attachments/${id}`, (status) => tr(status === 404 ? 'this file was removed' : `file ${status}`));
  removeAttachment = (ref: string, id: string) => this.call<{ id: string }>(`/items/${ref}/attachments/${id}`, { method: 'DELETE' });
  logWork = (ref: string, body: { time: string; workedOn?: string; note?: string }) =>
    this.call<{ id: string }>(`/items/${ref}/worklogs`, { method: 'POST', body: JSON.stringify(body) });
  removeWork = (ref: string, id: string) => this.call<{ id: string }>(`/items/${ref}/worklogs/${id}`, { method: 'DELETE' });
  watch = (ref: string, on: boolean) => this.call<unknown>(`/items/${ref}/watch`, { method: on ? 'PUT' : 'DELETE' });
  pinFields = (key: string, fields: string[]) =>
    this.call<unknown>(`/projects/${key}/pinned-fields`, { method: 'PUT', body: JSON.stringify({ fields }) });
  /** Text Claude writes from the ticket, with the workspace's own key. Nothing is saved. */
  assist = (ref: string, kind: 'reply' | 'status' | 'summary' | 'improve') =>
    this.call<AiText & { model: string }>(`/items/${ref}/assist`, { method: 'POST', body: JSON.stringify({ kind }) });
}

/** Changes to a ticket; null clears a field. */
export interface ItemChange {
  title?: string;
  description?: string;
  priority?: string;
  severity?: string;
  parentRef?: string | null;
  releaseId?: string | null;
  assigneeId?: string | null;
  /** One of the project's own statuses, by id or name. */
  state?: string;
  status?: Status;
  labels?: string[];
  /** Such as "2h 30m". */
  estimate?: string | null;
  resolution?: string | null;
}

export interface TicketComment {
  id: string;
  /** The comment this answers; replies are one level deep. */
  parent_id: string | null;
  author_id: string | null;
  author: string;
  body: string;
  created_at: string;
  edited_at: string | null;
  /** Removed, but kept as a gap because it has replies. */
  deleted: boolean;
  reactions: { emoji: string; people: string[]; mine: boolean }[];
}

export interface TicketHistory {
  id: string | null;
  /** Whether the change can be set back to what it was before. */
  undoable: boolean;
  actor: string;
  at: string;
  text: string | null;
  changes: { field: string; kind: 'status' | 'person' | 'text'; from: string | null; to: string | null }[];
  note: string | null;
}

export interface TicketWork {
  id: string;
  author_id: string | null;
  author: string;
  minutes: number;
  worked_on: string;
  note: string;
  created_at: string;
}

export interface TicketFile {
  id: string;
  file_name: string;
  mime: string;
  size: number;
  author_id: string | null;
  author: string;
  created_at: string;
}

/** Everything on a ticket besides its fields. */
export interface TicketActivity {
  comments: TicketComment[];
  /** Newest first. */
  history: TicketHistory[];
  worklogs: TicketWork[];
  attachments: TicketFile[];
  watchers: { id: string; name: string }[];
  watching: boolean;
  time: { estimate: number | null; spent: number; remaining: number | null };
  /** The fields the caller keeps on top, by id. */
  pinned: string[];
  /** Sprints that ended with this ticket unfinished, newest first. */
  pastSprints: string[];
  ruleRuns: { id: string; rule: string; status: string; error: string | null; at: string }[];
  /** What its text mentions, as it is now. */
  refs: DocRef[];
  /** Where its Atlassian links go in Trace. */
  links: Record<string, { kind: 'page' | 'item' | 'file'; ref: string; title: string }>;
}

/** The roles a person can have on an item, as My work lists them. */
export type MyRole = 'assignee' | 'qa' | 'reporter';

export interface MyWorkItem {
  ref: string;
  title: string;
  type: string;
  status: Status;
  priority: string;
  issue_type: string | null;
  state: string | null;
  project_key: string;
  project_name: string;
  updated_at: string;
  /** "YYYY-MM-DD", or null. */
  due_date: string | null;
  start_date: string | null;
  sprint: string | null;
  sprint_ends: string | null;
  /** The caller's roles on it. */
  roles: MyRole[];
  assignee: string | null;
  qa_assignee: string | null;
  reporter: string | null;
  starred: boolean;
}

export interface MyWorkDue {
  overdue: number;
  today: number;
  soon: number;
}

export type HomeTab = 'worked' | 'viewed' | 'assigned' | 'starred';

export interface HomeSummary {
  projects: { key: string; name: string; at: string | null; assigned: number }[];
  counts: { assigned: number; starred: number };
  /** The dashboard the caller lands on after signing in, or null for For you. */
  landing: string | null;
}

export interface HomeItem {
  ref: string;
  title: string;
  type: string;
  status: Status;
  priority: string;
  issue_type: string | null;
  state: string | null;
  project_key: string;
  project_name: string;
  /** When it joined this tab: last changed by the caller, last opened, starred or updated. */
  at: string;
  assignee: string | null;
  starred: boolean;
  /** Up to five people who worked on it, most recent first, and how many there are in all. */
  people: string[];
  people_total: number;
}


// ---- docs ----

export type DocStatus = 'draft' | 'in_review' | 'verified';

/** A page as the space tree lists it. */
export interface DocNode {
  id: string;
  number: number;
  ref: string;
  parent_id: string | null;
  position: number;
  title: string;
  emoji: string;
  status: DocStatus;
  updated_at: string;
  updated_by: string;
  /** The Confluence space it was synced from, if any. */
  space?: string | null;
  /** That space's Confluence link. */
  link?: string | null;
}

/** A space in a project's Docs: 'own' for the project's own pages, or a synced Confluence space. */
export interface DocSpace {
  id: string;
  name: string;
  key: string;
  homepage: number | null;
  pages: number;
  starred: boolean;
  confluence: boolean;
}

/** A page in the Docs home's lists and feed. */
export interface DocCard {
  number: number;
  title: string;
  emoji: string;
  status: DocStatus;
  updated_at: string;
  updated_by: string;
  parent_id: string | null;
  space: string;
  space_name: string;
  owner: string | null;
  comments: number;
  version: number;
  excerpt: string;
  /** The AI summary, when one was written for this version. */
  summary: string | null;
  viewed_at?: string;
  viewers?: number;
  views?: number;
}

export interface DocHome {
  spaces: DocSpace[];
  recent: DocCard[];
  following: DocCard[];
  /** True while the caller follows no space, so Following shows every space. */
  followingAll: boolean;
  popular: DocCard[];
}

export interface DocShortcut {
  id: string;
  title: string;
  url: string;
}

export interface DocSpaceHome {
  space: DocSpace;
  quick: { number: number; title: string; emoji: string; depth: number }[];
  shortcuts: DocShortcut[];
}

/** Something a page mentions, as it is now. */
export interface DocRef {
  ref: string;
  kind: 'item' | 'case' | 'page';
  title: string;
  status: string | null;
  state?: string | null;
  type?: string | null;
  assignee?: string | null;
  updated_at?: string;
}

/** A page as the editor's document (ProseMirror JSON). */
export interface PageContent {
  type: string;
  attrs?: Record<string, any>;
  content?: PageContent[];
  marks?: { type: string; attrs?: Record<string, any> }[];
  text?: string;
}

export interface DocPage {
  id: string;
  number: number;
  ref: string;
  project_key: string;
  parent_id: string | null;
  title: string;
  emoji: string;
  body: string;
  /** The editor's document, when the page holds more than Markdown can (such as a Confluence page); body is then its Markdown copy. */
  content?: PageContent | null;
  /** Whether the page has a live draft that people edit together. */
  live?: boolean;
  /** Where the page's Atlassian links go in Trace, by address: copied Confluence pages, imported Jira issues, copied files. */
  links?: Record<string, LinkTarget>;
  status: DocStatus;
  verified_until: string | null;
  version: number;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  breadcrumbs: { number: number; title: string; emoji: string }[];
  owner: { id: string; name: string; email: string } | null;
  refs: DocRef[];
  backlinks: { ref: string; number: number; title: string; emoji: string; project_key: string }[];
  children: DocNode[];
  open_comments: number;
  open_tasks: number;
  /** Linked work that changed since the page was last edited or checked, and whether its verification ran out. */
  freshness: { changed: { ref: string; title: string; state: string; updated_at: string }[]; expired: boolean };
  /** Set on a page kept in step with Confluence. */
  source?: 'confluence' | null;
  source_kind?: 'page' | 'blogpost' | 'folder' | 'blog' | null;
  source_url?: string | null;
  source_version?: number | null;
  synced_at?: string | null;
  source_removed_at?: string | null;
}

export interface ConfluenceSpace {
  id: string;
  key: string;
  name: string;
  type: string;
  /** Kept in step with this project already. */
  linked: boolean;
  /** Projects that keep it in step. */
  linkedTo: string[];
}

export interface ConfluenceSync {
  id: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  phase: 'listing' | 'copying';
  since: string | null;
  listed: number;
  due: number;
  copied: number;
  created: number;
  updated: number;
  removed: number;
  attachments: number;
  comments: number;
  warnings: string[];
  error: string | null;
  startedBy: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface ConfluenceLink {
  id: string;
  spaceId: string;
  spaceKey: string;
  spaceName: string;
  auto: boolean;
  createdBy: string;
  createdAt: string;
  pages: number;
  home: number | null;
  sync: ConfluenceSync | null;
}

export interface DocAttachment {
  id: string;
  file_name: string;
  mime: string;
  size: number;
  /** False when the file is larger than Trace keeps; open it in Confluence. */
  stored: boolean;
  source_url: string | null;
  created_by: string;
  updated_at: string;
}

export interface DocTemplate {
  id: string;
  name: string;
  emoji: string;
  description: string;
}

export interface DocVersionRow {
  version: number;
  title: string;
  note: string;
  actor: string;
  created_at: string;
  size: number;
}

export interface DocVersion extends Omit<DocVersionRow, 'size'> {
  body: string;
  against: number | null;
  diff: { op: 'same' | 'add' | 'del'; text: string }[];
}

export interface DocComment {
  id: string;
  body: string;
  quote: string;
  actor: string;
  author: string | null;
  author_id: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  created_at: string;
}

export interface DocHit {
  ref: string;
  project_key: string;
  number: number;
  title: string;
  emoji: string;
  status: DocStatus;
  updated_at: string;
  updated_by: string;
  snippet?: string;
}
