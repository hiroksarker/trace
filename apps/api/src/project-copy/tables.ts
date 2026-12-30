/** How one table of a project is copied to another Trace. */
export interface CopyTable {
  /** Its primary key, or the columns that make a row one of a kind. `id` when left out. */
  key?: string[];
  /** The column that leads to the project, and the table it points to. `project_id` when left out. */
  via?: [column: string, table: string];
  /** Columns that point at rows sent later (or in this same table): they are filled in by a second pass. */
  later?: string[];
  /** The column with the number in its ref, and the projects column that counts it (or null: the next free one). */
  number?: { ref: string; next: string | null };
  /** One of these with the same name here is taken to be the same thing. */
  name?: string;
  /** A row that was taken away there is taken away here too, unless it was changed here. */
  prune?: true;
  /** Added once and never changed again. */
  addOnly?: true;
  /** A file's bytes, sent on their own. */
  file?: { column: string };
  /** Columns that stay behind. */
  skip?: string[];
  /** Columns that only make sense together: when one was changed here, all of them stay. */
  together?: string[];
}

const item: [string, string] = ['work_item_id', 'work_items'];

/** What a copy brings, in an order where a row comes after the ones it points to. */
export const COPY: Record<string, CopyTable> = {
  project_roles: { name: 'name', addOnly: true },
  item_types: { name: 'name' },
  workflow_states: { name: 'name' },
  workflow_transitions: { key: ['from_state_id', 'to_state_id'], via: ['from_state_id', 'workflow_states'], prune: true },
  result_statuses: { name: 'name' },
  components: { name: 'name' },
  custom_fields: { name: 'name' },
  create_forms: { key: ['item_type_id'] },
  checklists: { name: 'name' },
  teams: { name: 'name' },
  team_members: { key: ['team_id', 'user_id'], via: ['team_id', 'teams'], prune: true },
  product_goals: {},
  releases: { name: 'name' },
  release_links: { via: ['release_id', 'releases'], prune: true },
  test_plans: { key: ['release_id'], via: ['release_id', 'releases'] },
  sprints: {},
  sprint_team_plans: { key: ['sprint_id', 'team_id'], via: ['sprint_id', 'sprints'] },
  sprint_reports: { key: ['sprint_id'], via: ['sprint_id', 'sprints'] },
  boards: { name: 'name' },
  work_items: { number: { ref: '', next: 'next_item_number' }, later: ['parent_id', 'found_in_result_id'], skip: ['claimed_by', 'claimed_at'] },
  acceptance_criteria: { via: item, prune: true },
  work_item_components: { key: ['work_item_id', 'component_id'], via: item, prune: true },
  work_item_links: { via: ['source_id', 'work_items'], prune: true },
  sprint_items: { key: ['sprint_id', 'work_item_id'], via: item },
  item_comments: { via: item, later: ['parent_id'] },
  item_comment_reactions: { key: ['comment_id', 'user_id', 'emoji'], via: ['comment_id', 'item_comments'], prune: true },
  item_worklogs: { via: item, prune: true },
  item_checks: { key: ['work_item_id', 'checklist_id', 'text'], via: item, prune: true },
  item_links: { via: item },
  item_attachments: { via: item, prune: true, file: { column: 'data' } },
  shared_steps: { name: 'title' },
  test_cases: { number: { ref: 'TC-', next: 'next_case_number' } },
  criterion_coverage: { key: ['criterion_id', 'test_case_id'], via: ['test_case_id', 'test_cases'], prune: true },
  case_items: { key: ['test_case_id', 'work_item_id'], via: ['test_case_id', 'test_cases'], prune: true },
  run_plans: { number: { ref: 'PLAN-', next: 'next_plan_number' } },
  test_runs: { number: { ref: 'RUN-', next: 'next_run_number' }, later: ['rerun_of'], skip: ['environment_id', 'suite_id', 'schedule_id', 'heal', 'first_case_id', 'first_steps'] },
  test_results: { via: ['run_id', 'test_runs'] },
  test_result_rows: { key: ['result_id', 'position'], via: ['result_id', 'test_results'] },
  result_shots: { via: ['result_id', 'test_results'], file: { column: 'data' } },
  result_videos: { key: ['result_id'], via: ['result_id', 'test_results'], file: { column: 'data' } },
  result_moves: { key: ['result_id', 'seq'], via: ['result_id', 'test_results'] },
  run_pages: { via: ['run_id', 'test_runs'], file: { column: 'data' } },
  run_triage: { key: ['run_id'], via: ['run_id', 'test_runs'] },
  test_charters: {},
  release_briefs: { via: ['release_id', 'releases'] },
  ai_evals: {},
  ai_quality_gates: { key: ['project_id'] },
  doc_pages: {
    number: { ref: 'DOC-', next: 'next_doc_number' }, later: ['parent_id'], skip: ['live', 'live_at'],
    together: ['body', 'content', 'version', 'updated_by'],
  },
  doc_page_versions: { key: ['page_id', 'version'], via: ['page_id', 'doc_pages'], addOnly: true },
  doc_comments: { via: ['page_id', 'doc_pages'] },
  doc_attachments: { via: ['page_id', 'doc_pages'], file: { column: 'data' } },
  doc_refs: { key: ['page_id', 'work_item_id', 'test_case_id', 'target_page_id'], via: ['page_id', 'doc_pages'], prune: true },
  doc_shortcuts: { prune: true },
  plan_budgets: { key: ['project_id'] },
  plan_costs: { prune: true },
  plan_records: { number: { ref: '', next: null } },
  plan_record_items: { key: ['record_id', 'work_item_id'], via: ['record_id', 'plan_records'], prune: true },
  plan_baselines: { number: { ref: '', next: null } },
  plan_tailoring: { key: ['project_id', 'process'], prune: true },
  plan_docs: { key: ['project_id', 'kind'], prune: true },
  // So an import from Jira or TestRail there knows what is already there.
  external_refs: { key: ['source', 'external_key'] },
  history: { addOnly: true },
};

/** The project's own rules, copied like one more row. Who may open it is decided on the other Trace. */
export const PROJECT_COLUMNS = [
  'name', 'resolutions', 'case_rules', 'transitions_enforced', 'person_wip_limit', 'sprint_done_states', 'sprint_report_settings',
];

/** Tables that belong to a project and stay behind, and why. */
export const LEFT_BEHIND: Record<string, string> = {
  project_members: 'who may open it is decided there',
  project_groups: 'who may open it is decided there',
  release_approvers: 'an approval is asked for and given there',
  project_repositories: 'the connection and its secret stay here',
  confluence_links: 'the connection stays here',
  confluence_syncs: 'the connection stays here',
  import_syncs: 'the connection stays here',
  jira_links: 'the connection stays here; the links themselves are copied',
  ai_calls: "this Trace's own AI use",
  ai_drafts: 'suggestions nobody has decided on yet, and old ones',
  plan_drafts: 'suggestions nobody has decided on yet, and old ones',
  test_designs: 'what the AI worked from',
  item_code_insights: 'made again from the code connected there',
  browser_jobs: 'browser tests waiting to run',
  live_screens: 'only there while a test runs',
  code_projects: 'folders on the computers of people who work here',
  code_tests: 'read again from the code; their test cases and results are copied',
  code_plans: 'made again from the code; the test cases of its tests are copied',
  code_plan_tests: 'made again from the code; their test cases are copied',
  test_environments: 'the addresses and secrets of the apps tested from here',
  test_suites: 'they run against the environments here',
  test_suite_cases: 'they run against the environments here',
  suite_schedules: 'the same tests would run twice',
  test_reports: 'their numbers are about the runs of the project they were made in',
  app_explorations: 'the tests accepted from them are copied',
  exploration_drafts: 'the tests accepted from them are copied',
  exploration_pictures: 'the tests accepted from them are copied',
  test_pictures: 'pictures of pages, which the next run there takes again',
  step_heals: 'suggestions nobody has decided on yet, and old ones',
  automation_hits: 'rules belong to the workspace',
  item_watchers: "each person's own",
  item_stars: "each person's own",
  item_views: "each person's own",
  pinned_fields: "each person's own",
  doc_views: "each person's own",
  doc_space_stars: "each person's own",
  notifications: "each person's own",
  notification_queue: 'nobody is notified about a copy',
  project_copy_targets: 'the copy itself',
  project_copies: 'the copy itself',
  project_copy_rows: 'the copy itself',
};

export const keyOf = (table: string): string[] => COPY[table].key ?? ['id'];

/** SQL that is true for the rows of the project whose id is `$n`; `alias` names the table's row. */
export function inProject(table: string, alias: string, n: number): string {
  const via = COPY[table].via;
  return via
    ? `EXISTS (SELECT 1 FROM ${via[1]} ${alias}p WHERE ${alias}p.id = ${alias}.${via[0]} AND ${inProject(via[1], `${alias}p`, n)})`
    : `${alias}.project_id = $${n}`;
}
