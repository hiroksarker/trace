# Database reference

Every table in Trace: 133 of them, made by the 84 files in [`db/migrations`](../../db/migrations), up to
`20270101101500_test_design_versions.sql`. [Architecture](../ARCHITECTURE.md#5-data-model) explains how they fit together and the rules behind them.

> Written from a migrated database by `node scripts/docs-reference.mjs`. Add a migration and run it again rather than editing this file.

**Bold** columns are the primary key, *italic* ones may be empty, and an arrow names the table a column points to.

- [People and access](#people-and-access)
- [Planning](#planning)
- [Project plan](#project-plan)
- [Tickets: activity and personal settings](#tickets-activity-and-personal-settings)
- [Workflow and fields](#workflow-and-fields)
- [Testing](#testing)
- [AI](#ai)
- [Wiki](#wiki)
- [Code and imports](#code-and-imports)
- [Apps and automation](#apps-and-automation)
- [Search, history and notifications](#search-history-and-notifications)
- [Triggers](#triggers)

## People and access

### workspaces

A team. Everything belongs to one.

**id** `uuid` · name `text` · created_at `timestamptz` · sso_required `boolean` · mfa_required `boolean` · *trial_ends_at* `timestamptz` · *licence* `text` · *licence_until* `timestamptz`

### workspace_features

Which optional features a workspace turned on or off.

**workspace_id** `uuid` → [workspaces](#workspaces) · **feature** `text` · is_on `boolean` · changed_by `text` · changed_at `timestamptz`

### accounts

A person who can sign in, across workspaces.

**id** `uuid` · email `text` · name `text` · *password_hash* `text` · created_at `timestamptz` · *email_proved_at* `timestamptz`

### users

An account's membership of one workspace, with its role and settings.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · email `text` · name `text` · created_at `timestamptz` · account_id `uuid` → [accounts](#accounts) · role `text` · *home_dashboard_id* `uuid` → [dashboards](#dashboards) · notify_email `boolean` · *time_zone* `text` · *deactivated_at* `timestamptz`

### tokens

Session, personal and agent tokens, as hashes.

**id** `uuid` · account_id `uuid` → [accounts](#accounts) · *workspace_id* `uuid` → [workspaces](#workspaces) · kind `text` · name `text` · token_hash `text` · created_at `timestamptz` · *last_used_at* `timestamptz` · *expires_at* `timestamptz` · *revoked_at* `timestamptz` · *auth_method* `text` · proves_email `boolean`

### account_emails

Invite and password emails waiting to be sent.

**id** `bigint` · to_email `text` · subject `text` · body `text` · attempts `integer` · next_at `timestamptz` · expires_at `timestamptz` · created_at `timestamptz`

### account_mfa

Two-step sign-in: the encrypted secret an authenticator app shares, and hashed recovery codes.

**account_id** `uuid` → [accounts](#accounts) · secret `text` · *on_at* `timestamptz` · last_step `bigint` · recovery `text[]` · failures `integer` · *locked_until* `timestamptz` · created_at `timestamptz`

### sso_identities

Google, Microsoft and SAML accounts linked to a Trace account.

**provider** `text` · **subject** `text` · account_id `uuid` → [accounts](#accounts) · email `text` · created_at `timestamptz` · *last_used_at* `timestamptz`

### sso_requests

Sign-ins with Google, Microsoft or SAML that are under way.

**id** `uuid` · kind `text` · secret_hash `text` · provider `text` · *nonce* `text` · *verifier* `text` · *account_id* `uuid` → [accounts](#accounts) · expires_at `timestamptz` · *browser_hash* `text`

### request_keys

Changes a device sent with a key, and their answers, so one sent twice is made once. Kept 60 days.

**account_id** `uuid` → [accounts](#accounts) · **key** `uuid` · done `boolean` · *answer* `jsonb` · created_at `timestamptz`

### project_roles

A project's roles and what each may do.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · description `text` · permissions `text[]` · position `integer`

### project_members

Who has which role in a project, until when, and who is blocked (no role).

**project_id** `uuid` → [projects](#projects) · **user_id** `uuid` → [users](#users) · *role_id* `uuid` → [project_roles](#project_roles) · added_by `text` · added_at `timestamptz` · *expires_at* `timestamptz`

### project_groups

Which groups have which role in a project, and until when.

**project_id** `uuid` → [projects](#projects) · **group_id** `uuid` → [user_groups](#user_groups) · role_id `uuid` → [project_roles](#project_roles) · *expires_at* `timestamptz` · added_by `text` · added_at `timestamptz`

### user_groups

Groups of people that projects can let in together.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · name `text` · description `text` · created_by `text` · created_at `timestamptz`

### user_group_members

Who is in which group.

**group_id** `uuid` → [user_groups](#user_groups) · **user_id** `uuid` → [users](#users) · added_by `text` · added_at `timestamptz`

### audit_events

The audit log. A trigger refuses updates and deletes.

**id** `bigint` · *workspace_id* `uuid` → [workspaces](#workspaces) · *account_id* `uuid` → [accounts](#accounts) · actor `text` · action `text` · *target* `text` · details `jsonb` · *ip* `text` · *user_agent* `text` · at `timestamptz`

## Planning

### projects

A project, its next numbers and its own rules.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · key `text` · name `text` · next_item_number `integer` · next_case_number `integer` · next_run_number `integer` · created_at `timestamptz` · access `text` · *default_role_id* `uuid` → [project_roles](#project_roles) · transitions_enforced `boolean` · case_rules `jsonb` · next_plan_number `integer` · next_doc_number `integer` · resolutions `text[]` · *person_wip_limit* `integer` · sprint_done_states `uuid[]` · *sprint_report_settings* `jsonb`

### work_items

Epics, stories, tasks, bugs and subtasks.

**id** `uuid` · project_id `uuid` → [projects](#projects) · number `integer` · type `text` · title `text` · description `text` · status `text` · priority `text` · *severity* `text` · *parent_id* `uuid` → [work_items](#work_items) · *sprint_id* `uuid` → [sprints](#sprints) · *release_id* `uuid` → [releases](#releases) · *assignee_id* `uuid` → [users](#users) · *found_in_result_id* `uuid` → [test_results](#test_results) · created_at `timestamptz` · updated_at `timestamptz` · *claimed_by* `text` · *claimed_at* `timestamptz` · labels `text[]` · *state_id* `uuid` → [workflow_states](#workflow_states) · *item_type_id* `uuid` → [item_types](#item_types) · *start_date* `date` · *due_date* `date` · *story_points* `numeric(5,1)` · *rank* `double precision` · *reporter_id* `uuid` → [users](#users) · *qa_assignee_id* `uuid` → [users](#users) · *resolution* `text` · *prev_state_id* `uuid` → [workflow_states](#workflow_states) · fields `jsonb` · *estimate_minutes* `integer`

### acceptance_criteria

A ticket's acceptance criteria, in order.

**id** `uuid` · work_item_id `uuid` → [work_items](#work_items) · text `text` · position `integer`

### work_item_links

Links between tickets: blocks, relates, duplicates, found in and so on.

**id** `uuid` · source_id `uuid` → [work_items](#work_items) · target_id `uuid` → [work_items](#work_items) · link_type `text` · created_by `text` · created_at `timestamptz`

### item_links

Code linked to a ticket: branches, commits, pull requests, builds and deployments.

**id** `uuid` · work_item_id `uuid` → [work_items](#work_items) · kind `text` · external_id `text` · url `text` · title `text` · state `text` · *author* `text` · repo `text` · updated_at `timestamptz`

### components

Parts of the product, with a lead.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · description `text` · *lead_id* `uuid` → [users](#users) · created_at `timestamptz`

### work_item_components

Which components a ticket is in.

**work_item_id** `uuid` → [work_items](#work_items) · **component_id** `uuid` → [components](#components)

### sprints

Sprints with their goal, report, review and retrospective.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · *starts_on* `date` · *ends_on* `date` · *state* `text` · goal `text` · *started_at* `timestamptz` · *completed_at* `timestamptz` · *start_scope* `jsonb` · *report* `jsonb` · created_at `timestamptz` · *product_goal_id* `uuid` → [product_goals](#product_goals) · *goal_outcome* `text` · review_notes `text` · *retro* `jsonb`

### sprint_items

Every sprint a ticket has been in, and when it left. A trigger keeps it.

**sprint_id** `uuid` → [sprints](#sprints) · **work_item_id** `uuid` → [work_items](#work_items) · *left_at* `timestamptz`

### teams

A project's teams: capacity, and which tickets are theirs.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · match_by `text` · query `text` · *capacity* `numeric(6,1)` · set_aside `boolean` · position `integer` · created_by `text` · created_at `timestamptz`

### team_members

Who is on which team.

**team_id** `uuid` → [teams](#teams) · **user_id** `uuid` → [users](#users)

### sprint_team_plans

A team's capacity and notes for one sprint.

**sprint_id** `uuid` → [sprints](#sprints) · **team_id** `uuid` → [teams](#teams) · *capacity* `numeric(6,1)` · notes `text` · updated_by `text` · updated_at `timestamptz`

### sprint_reports

Each team's report as it stood when the sprint closed.

**sprint_id** `uuid` → [sprints](#sprints) · data `jsonb` · created_by `text` · created_at `timestamptz`

### product_goals

The Product Goal and earlier ones.

**id** `uuid` · project_id `uuid` → [projects](#projects) · statement `text` · measure `text` · state `text` · note `text` · created_by `text` · created_at `timestamptz` · *closed_at* `timestamptz`

### boards

Boards with their filter and columns.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · query `text` · *columns* `jsonb` · position `integer` · *created_by* `uuid` → [users](#users) · created_at `timestamptz` · updated_at `timestamptz` · mode `text`

### releases

Releases, which are also test milestones.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · *target_date* `date` · status `text` · created_at `timestamptz` · *start_date* `date` · description `text` · *driver_id* `uuid` → [users](#users) · archived `boolean` · *released_at* `timestamptz` · *position* `integer` · *external_id* `text` · stage `text` · section_title `text` · section_body `text` · *driver_name* `text`

### release_links

A release's related work.

**id** `uuid` · release_id `uuid` → [releases](#releases) · title `text` · url `text` · category `text` · status `text` · created_by `text` · created_at `timestamptz`

### release_approvers

Who was asked to approve a release, and their answer.

**release_id** `uuid` → [releases](#releases) · **user_id** `uuid` → [users](#users) · status `text` · note `text` · *requested_by* `uuid` → [users](#users) · created_at `timestamptz` · *decided_at* `timestamptz`

## Project plan

### plan_records

Register entries: risks, changes, stakeholders, suppliers, decisions, assumptions and lessons.

**id** `uuid` · project_id `uuid` → [projects](#projects) · kind `text` · number `integer` · title `text` · description `text` · status `text` · *owner_id* `uuid` → [users](#users) · *review_on* `date` · details `jsonb` · created_by `text` · created_at `timestamptz` · updated_at `timestamptz` · *decided_by* `text` · *decided_at* `timestamptz` · decision_note `text`

### plan_record_items

The tickets that carry out a register entry.

**record_id** `uuid` → [plan_records](#plan_records) · **work_item_id** `uuid` → [work_items](#work_items)

### plan_budgets

A project's currency, hourly rate, dates and money set aside.

**project_id** `uuid` → [projects](#projects) · currency `text` · hourly_rate `numeric(12,2)` · contingency `numeric(14,2)` · *starts_on* `date` · *ends_on* `date` · updated_by `text` · updated_at `timestamptz`

### plan_costs

Planned and recorded costs.

**id** `uuid` · project_id `uuid` → [projects](#projects) · kind `text` · category `text` · title `text` · amount `numeric(14,2)` · *spent_on* `date` · created_by `text` · created_at `timestamptz`

### plan_baselines

The scope, dates and budget kept to compare later plans with.

**id** `uuid` · project_id `uuid` → [projects](#projects) · number `integer` · note `text` · snapshot `jsonb` · created_by `text` · created_at `timestamptz`

### plan_tailoring

Processes a project left out or does elsewhere, and why.

**project_id** `uuid` → [projects](#projects) · **process** `text` · choice `text` · reason `text` · set_by `text` · set_at `timestamptz`

### plan_docs

Which Wiki page is the charter, the quality plan and so on.

**project_id** `uuid` → [projects](#projects) · **kind** `text` · page_id `uuid` → [doc_pages](#doc_pages)

### plan_drafts

What the model proposed for the plan, and what a person decided.

**id** `uuid` · project_id `uuid` → [projects](#projects) · area `text` · kind `text` · payload `jsonb` · status `text` · model `text` · created_by `text` · created_at `timestamptz` · *decided_by* `text` · *decided_at* `timestamptz` · *result* `text` · *call_id* `uuid` → [ai_calls](#ai_calls) · *edited* `boolean`

## Tickets: activity and personal settings

### item_comments

Comments and replies.

**id** `uuid` · work_item_id `uuid` → [work_items](#work_items) · *parent_id* `uuid` → [item_comments](#item_comments) · *author_id* `uuid` → [users](#users) · actor `text` · body `text` · created_at `timestamptz` · *edited_at* `timestamptz` · *deleted_at* `timestamptz` · *external_id* `text`

### item_comment_reactions

Reactions to comments.

**comment_id** `uuid` → [item_comments](#item_comments) · **user_id** `uuid` → [users](#users) · **emoji** `text` · created_at `timestamptz`

### item_attachments

Files on tickets, with their bytes.

**id** `uuid` · work_item_id `uuid` → [work_items](#work_items) · file_name `text` · mime `text` · size `bigint` · data `bytea` · *author_id* `uuid` → [users](#users) · actor `text` · created_at `timestamptz`

### item_worklogs

Logged work.

**id** `uuid` · work_item_id `uuid` → [work_items](#work_items) · *author_id* `uuid` → [users](#users) · actor `text` · minutes `integer` · worked_on `date` · note `text` · created_at `timestamptz`

### item_watchers

Who watches a ticket.

**work_item_id** `uuid` → [work_items](#work_items) · **user_id** `uuid` → [users](#users) · created_at `timestamptz`

### item_stars

Who starred a ticket.

**user_id** `uuid` → [users](#users) · **work_item_id** `uuid` → [work_items](#work_items) · created_at `timestamptz`

### item_views

What each person opened lately.

**user_id** `uuid` → [users](#users) · **work_item_id** `uuid` → [work_items](#work_items) · viewed_at `timestamptz`

### pinned_fields

The fields each person keeps on top.

**user_id** `uuid` → [users](#users) · **project_id** `uuid` → [projects](#projects) · fields `text[]`

## Workflow and fields

### workflow_states

A project's statuses, each in a stage, with the rules for entering it.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · stage `text` · position `integer` · enter_roles `uuid[]` · enter_checks `text[]` · item_types `uuid[]` · side `boolean` · check_options `jsonb` · *category* `text`

### workflow_transitions

Which status may move to which.

**from_state_id** `uuid` → [workflow_states](#workflow_states) · **to_state_id** `uuid` → [workflow_states](#workflow_states) · labels `text[]` · item_types `uuid[]` · roles `uuid[]`

### item_types

Issue types, each based on epic, story, task or bug.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · base `text` · subtask `boolean` · position `integer` · top `boolean`

### custom_fields

Custom fields. Their values are in `work_items.fields`.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · kind `text` · options `text[]` · item_types `uuid[]` · position `integer` · *external_id* `text`

### create_forms

The Create form for each issue type.

**item_type_id** `uuid` → [item_types](#item_types) · project_id `uuid` → [projects](#projects) · fields `jsonb` · updated_by `text` · updated_at `timestamptz`

### checklists

Checklists such as a Definition of Done.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · items `text[]` · item_types `uuid[]` · position `integer`

### item_checks

Ticked checklist lines.

**work_item_id** `uuid` → [work_items](#work_items) · **checklist_id** `uuid` → [checklists](#checklists) · **text** `text` · done_by `text` · done_at `timestamptz`

## Testing

### test_cases

Test cases with steps, folder and review status.

**id** `uuid` · project_id `uuid` → [projects](#projects) · number `integer` · title `text` · preconditions `text` · steps `jsonb` · *automation_key* `text` · tags `text[]` · created_at `timestamptz` · updated_at `timestamptz` · feature `text` · template `text` · case_type `text` · priority `text` · *estimate_minutes* `integer` · objective `text` · steps_text `text` · expected_text `text` · status `text` · *created_by* `text` · *reviewed_by* `text` · *reviewed_at* `timestamptz` · *review_note* `text` · *deleted_at* `timestamptz` · *deleted_by* `text` · *deleted_links* `jsonb` · *data_table* `jsonb`

### shared_steps

Steps written once and used in many test cases.

**id** `uuid` · project_id `uuid` → [projects](#projects) · title `text` · steps `jsonb` · created_by `text` · updated_by `text` · created_at `timestamptz` · updated_at `timestamptz`

### test_result_rows

The result of each row of test data in a run.

**result_id** `uuid` → [test_results](#test_results) · **position** `integer` · cells `jsonb` · status `text` · *message* `text` · *recorded_by* `text` · *recorded_at* `timestamptz`

### case_items

Which tickets a case tests.

**test_case_id** `uuid` → [test_cases](#test_cases) · **work_item_id** `uuid` → [work_items](#work_items) · mapped_by `text` · mapped_at `timestamptz`

### criterion_coverage

Which criteria a case covers.

**criterion_id** `uuid` → [acceptance_criteria](#acceptance_criteria) · **test_case_id** `uuid` → [test_cases](#test_cases)

### test_runs

Manual, CI, browser and imported runs.

**id** `uuid` · project_id `uuid` → [projects](#projects) · number `integer` · name `text` · source `text` · *release_id* `uuid` → [releases](#releases) · *sprint_id* `uuid` → [sprints](#sprints) · *commit_sha* `text` · created_at `timestamptz` · *completed_at* `timestamptz` · *base_url* `text` · *description* `text` · *closed_by* `text` · *plan_id* `uuid` → [run_plans](#run_plans) · *rerun_of* `uuid` → [test_runs](#test_runs) · *created_by* `text` · *environment_id* `uuid` → [test_environments](#test_environments) · *suite_id* `uuid` → [test_suites](#test_suites) · *schedule_id* `uuid` → [suite_schedules](#suite_schedules) · heal `boolean` · *first_case_id* `uuid` → [test_cases](#test_cases) · first_steps `jsonb`

### test_results

Each test's result in a run, with earlier attempts.

**id** `uuid` · run_id `uuid` → [test_runs](#test_runs) · test_case_id `uuid` → [test_cases](#test_cases) · status `text` · *duration_ms* `integer` · *message* `text` · evidence `jsonb` · recorded_by `text` · recorded_at `timestamptz` · attempts `integer` · *assigned_to* `uuid` → [users](#users) · *custom_status_id* `uuid` → [result_statuses](#result_statuses)

### result_statuses

A project's own result statuses.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · color `text` · counts_as `text` · position `integer` · active `boolean` · created_at `timestamptz`

### run_plans

Test plans that hold several runs.

**id** `uuid` · project_id `uuid` → [projects](#projects) · number `integer` · name `text` · *description* `text` · *release_id* `uuid` → [releases](#releases) · created_by `text` · created_at `timestamptz` · *closed_by* `text` · *closed_at* `timestamptz`

### run_triage

A run's failures, grouped by cause.

**run_id** `uuid` → [test_runs](#test_runs) · report `jsonb` · *model* `text` · created_by `text` · created_at `timestamptz`

### test_plans

A milestone's written plan and sign-off.

**release_id** `uuid` → [releases](#releases) · scope `text` · approach `text` · environments `text` · entry_criteria `text` · exit_criteria `text` · out_of_scope `text` · *updated_by* `text` · updated_at `timestamptz` · *signed_off_by* `text` · *signed_off_name* `text` · *signed_off_at* `timestamptz` · *signoff_note* `text` · *signoff_snapshot* `jsonb`

### test_charters

Exploratory sessions.

**id** `uuid` · project_id `uuid` → [projects](#projects) · *release_id* `uuid` → [releases](#releases) · *work_item_id* `uuid` → [work_items](#work_items) · kind `text` · title `text` · explore `text` · with_what `text` · discover `text` · setup `text` · ideas `jsonb` · time_box `integer` · *tester_id* `uuid` → [users](#users) · status `text` · notes `text` · *started_at* `timestamptz` · *ended_at* `timestamptz` · created_by `text` · created_at `timestamptz`

### browser_jobs

Cases waiting for, or claimed by, a browser runner.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · run_id `uuid` → [test_runs](#test_runs) · test_case_id `uuid` → [test_cases](#test_cases) · plan `jsonb` · status `text` · *claimed_by* `text` · *claimed_at* `timestamptz` · *finished_at* `timestamptz` · created_at `timestamptz` · needs `smallint` · *code_project_id* `uuid` → [code_projects](#code_projects) · *code* `jsonb`

### result_shots

Screenshots from browser runs.

**id** `uuid` · result_id `uuid` → [test_results](#test_results) · step `integer` · mime `text` · data `bytea` · created_at `timestamptz`

### result_videos

Videos from browser runs, the newest of each test.

**result_id** `uuid` → [test_results](#test_results) · mime `text` · data `bytea` · created_at `timestamptz`

### result_moves

What each test in a browser run did, and on which page, for the map of the run.

**result_id** `uuid` → [test_results](#test_results) · **seq** `integer` · step `integer` · kind `text` · path `text` · *target* `text` · *box* `real[]` · created_at `timestamptz`

### runner_folders

The git projects each runner has on its computer. Only its owner may choose from them.

**workspace_id** `uuid` → [workspaces](#workspaces) · **user_id** `uuid` → [users](#users) · **runner** `text` · session `text` · projects `jsonb` · seen_at `timestamptz` · plans `boolean`

### code_projects

Git projects whose own tests a project runs, on the computer of the person who chose them.

**id** `uuid` · project_id `uuid` → [projects](#projects) · user_id `uuid` → [users](#users) · runner `text` · path `text` · name `text` · branch `text` · commit_sha `text` · tools `jsonb` · status `text` · problems `jsonb` · *read_at* `timestamptz` · created_by `text` · created_at `timestamptz` · *site* `text`

### code_tests

The tests in their code, when it was last read.

**id** `uuid` · code_project_id `uuid` → [code_projects](#code_projects) · key `text` · *ci_key* `text` · tool `text` · dir `text` · file `text` · *line* `integer` · titles `jsonb` · variant `text` · position `integer` · *test_case_id* `uuid` → [test_cases](#test_cases)

### code_plans

What a runner read in the code of a git project: its pages, fields, rules and messages. Never the code.

**code_project_id** `uuid` → [code_projects](#code_projects) · status `text` · *error* `text` · *map* `jsonb` · *base_url* `text` · *environment_id* `uuid` → [test_environments](#test_environments) · *read_at* `timestamptz` · created_by `text` · created_at `timestamptz`

### code_plan_tests

The tests that follow from it, by use case.

**id** `uuid` · code_project_id `uuid` → [code_plans](#code_plans) · key `text` · position `integer` · use_case `text` · title `text` · goal `text` · steps `jsonb` · pages `jsonb` · priority `smallint` · ready `boolean` · edited `boolean` · left_out `boolean` · gone `boolean` · *test_case_id* `uuid` → [test_cases](#test_cases) · *case_steps* `jsonb`

### live_screens

What each running browser test shows right now. Gone when the test ends.

**result_id** `uuid` → [test_results](#test_results) · seq `integer` · data `bytea` · at `timestamptz`

### run_pages

A picture of each page a browser run opened, for its map.

**id** `uuid` · run_id `uuid` → [test_runs](#test_runs) · path `text` · data `bytea` · created_at `timestamptz`

### browser_runners

Runners that asked for work, and when they last did.

**workspace_id** `uuid` → [workspaces](#workspaces) · **name** `text` · version `smallint` · seen_at `timestamptz`

### test_environments

Where an app under test runs, with its values. Secrets are encrypted.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · base_url `text` · variables `jsonb` · created_by `text` · updated_by `text` · created_at `timestamptz` · updated_at `timestamptz` · *login* `jsonb`

### test_suites

Named sets of tests to run together.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · description `text` · *tag* `text` · *environment_id* `uuid` → [test_environments](#test_environments) · heal `boolean` · created_by `text` · created_at `timestamptz` · updated_at `timestamptz` · *first_case_id* `uuid` → [test_cases](#test_cases)

### test_suite_cases

Cases picked by hand for a suite.

**suite_id** `uuid` → [test_suites](#test_suites) · **test_case_id** `uuid` → [test_cases](#test_cases)

### suite_schedules

When a suite runs by itself.

**id** `uuid` · project_id `uuid` → [projects](#projects) · suite_id `uuid` → [test_suites](#test_suites) · every `text` · step `integer` · at_time `text` · weekdays `integer[]` · month_day `integer` · timezone `text` · starts_on `date` · *ends_on* `date` · enabled `boolean` · *paused_why* `text` · *last_note* `text` · counted_from `timestamptz` · *next_run_at* `timestamptz` · *last_run_at* `timestamptz` · owner_id `uuid` → [users](#users) · created_by `text` · created_at `timestamptz` · updated_at `timestamptz`

### app_explorations

What a runner saw walking through an app.

**id** `uuid` · project_id `uuid` → [projects](#projects) · *environment_id* `uuid` → [test_environments](#test_environments) · base_url `text` · start_path `text` · max_pages `integer` · goal `text` · *first_case_id* `uuid` → [test_cases](#test_cases) · first_steps `jsonb` · status `text` · pages `jsonb` · problems `jsonb` · *error* `text` · *claimed_by* `text` · *claimed_at* `timestamptz` · *finished_at* `timestamptz` · created_by `text` · created_at `timestamptz` · pages_left `integer`

### exploration_drafts

Tests drafted from an exploration, waiting for a person.

**id** `uuid` · exploration_id `uuid` → [app_explorations](#app_explorations) · position `integer` · title `text` · why `text` · steps `jsonb` · written_by `text` · status `text` · *test_case_id* `uuid` → [test_cases](#test_cases) · *decided_by* `text` · *decided_at* `timestamptz` · created_at `timestamptz` · *page* `text` · *section* `integer` · kind `text` · priority `smallint` · ready `boolean`

### exploration_pictures

A picture of each page a runner saw while exploring.

**id** `uuid` · exploration_id `uuid` → [app_explorations](#app_explorations) · path `text` · data `bytea` · created_at `timestamptz`

### test_pictures

How pages should look: the approved picture, and the newest one that differs.

**id** `uuid` · project_id `uuid` → [projects](#projects) · test_case_id `uuid` → [test_cases](#test_cases) · name `text` · status `text` · *approved* `bytea` · *approved_hash* `text` · *approved_from* `text` · *approved_by* `text` · *approved_at* `timestamptz` · *latest* `bytea` · *latest_hash* `text` · *latest_from* `text` · changed `real` · areas `jsonb` · *run_id* `uuid` → [test_runs](#test_runs) · step `integer` · seen_at `timestamptz`

### step_heals

Buttons and fields found under a new name, and what a person decided.

**id** `uuid` · project_id `uuid` → [projects](#projects) · test_case_id `uuid` → [test_cases](#test_cases) · *run_id* `uuid` → [test_runs](#test_runs) · step `integer` · was `text` · found `text` · times `integer` · status `text` · *decided_by* `text` · *decided_at* `timestamptz` · first_at `timestamptz` · last_at `timestamptz`

## AI

### ai_settings

A workspace's model and encrypted key.

**workspace_id** `uuid` → [workspaces](#workspaces) · provider `text` · model `text` · api_key_enc `text` · key_hint `text` · updated_by `text` · updated_at `timestamptz` · *monthly_token_limit* `bigint` · *daily_token_limit_per_actor* `bigint`

### ai_drafts

Drafted cases waiting for a person, and why the rejected ones were.

**id** `uuid` · project_id `uuid` → [projects](#projects) · work_item_id `uuid` → [work_items](#work_items) · kind `text` · status `text` · payload `jsonb` · model `text` · created_by `text` · created_at `timestamptz` · *decided_by* `text` · *decided_at* `timestamptz` · *result_id* `uuid` · *design_id* `uuid` → [test_designs](#test_designs) · *call_id* `uuid` → [ai_calls](#ai_calls) · *edited* `boolean` · *reject_reason* `text` · *reject_note* `text` · *replaced_at* `timestamptz`

### ai_calls

Each request to the model: feature, prompt version, time, tokens and outcome, never the words.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · *project_id* `uuid` → [projects](#projects) · feature `text` · prompt_version `text` · model `text` · *error* `text` · input_tokens `integer` · output_tokens `integer` · duration_ms `integer` · attempts `smallint` · masked `integer` · *outcome* `text` · actor `text` · created_at `timestamptz`

### test_designs

Requirements written down from a ticket, with the checks on them.

**id** `uuid` · project_id `uuid` → [projects](#projects) · work_item_id `uuid` → [work_items](#work_items) · sources `jsonb` · analysis `jsonb` · gate `jsonb` · model `text` · created_by `text` · created_at `timestamptz`

### ai_evals

Evaluations of an AI feature, with the decision.

**id** `uuid` · project_id `uuid` → [projects](#projects) · name `text` · *agent* `text` · *model* `text` · source `text` · *release_id* `uuid` → [releases](#releases) · k `integer[]` · metrics `jsonb` · failures `jsonb` · tasks `jsonb` · gate `jsonb` · *decision* `text` · *decision_note* `text` · *decided_by* `text` · *decided_at* `timestamptz` · created_by `text` · created_at `timestamptz`

### ai_quality_gates

A project's bars for evaluations.

**project_id** `uuid` → [projects](#projects) · checks `jsonb` · updated_by `text` · updated_at `timestamptz`

### release_briefs

Go or no-go briefs.

**id** `uuid` · release_id `uuid` → [releases](#releases) · brief `jsonb` · *model* `text` · created_by `text` · created_at `timestamptz`

### item_code_insights

Summaries of a ticket's linked code.

**work_item_id** `uuid` → [work_items](#work_items) · report `jsonb` · *model* `text` · created_by `text` · created_at `timestamptz`

## Wiki

### doc_pages

Pages, with the shared live draft.

**id** `uuid` · project_id `uuid` → [projects](#projects) · number `integer` · *parent_id* `uuid` → [doc_pages](#doc_pages) · position `double precision` · title `text` · emoji `text` · body `text` · status `text` · *verified_until* `date` · *verified_at* `timestamptz` · *owner_id* `uuid` → [users](#users) · version `integer` · created_by `text` · updated_by `text` · created_at `timestamptz` · updated_at `timestamptz` · *search* `tsvector` · *source* `text` · *source_id* `text` · *source_kind* `text` · *source_link_id* `uuid` → [confluence_links](#confluence_links) · *source_url* `text` · *source_version* `integer` · *source_latest* `integer` · source_extras_due `boolean` · *synced_at* `timestamptz` · *source_removed_at* `timestamptz` · *ai_summary* `text` · *ai_summary_version* `integer` · *content* `jsonb` · *live* `bytea` · *live_at* `timestamptz`

### doc_page_versions

Every saved version.

**page_id** `uuid` → [doc_pages](#doc_pages) · **version** `integer` · title `text` · body `text` · note `text` · actor `text` · created_at `timestamptz` · *content* `jsonb`

### doc_comments

Comments on a page or a passage.

**id** `uuid` · page_id `uuid` → [doc_pages](#doc_pages) · *author_id* `uuid` → [users](#users) · actor `text` · body `text` · quote `text` · *resolved_at* `timestamptz` · *resolved_by* `text` · created_at `timestamptz` · *source_id* `text`

### doc_refs

What each page mentions: tickets, cases and pages.

page_id `uuid` → [doc_pages](#doc_pages) · *work_item_id* `uuid` → [work_items](#work_items) · *test_case_id* `uuid` → [test_cases](#test_cases) · *target_page_id* `uuid` → [doc_pages](#doc_pages)

### doc_attachments

Files on pages, with their bytes.

**id** `uuid` · page_id `uuid` → [doc_pages](#doc_pages) · file_name `text` · mime `text` · size `bigint` · *data* `bytea` · *source_id* `text` · *source_file_id* `text` · *source_version* `integer` · *source_url* `text` · created_by `text` · created_at `timestamptz` · updated_at `timestamptz`

### doc_shortcuts

A space's shortcuts.

**id** `uuid` · project_id `uuid` → [projects](#projects) · space `text` · title `text` · url `text` · position `integer` · created_by `text` · created_at `timestamptz`

### doc_space_stars

Spaces a person follows.

**user_id** `uuid` → [users](#users) · **project_id** `uuid` → [projects](#projects) · **space** `text` · created_at `timestamptz`

### doc_views

Pages a person viewed.

**user_id** `uuid` → [users](#users) · **page_id** `uuid` → [doc_pages](#doc_pages) · viewed_at `timestamptz` · views `integer`

### confluence_links

Confluence spaces kept in step.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · project_id `uuid` → [projects](#projects) · space_id `text` · space_key `text` · space_name `text` · auto `boolean` · created_by `text` · created_at `timestamptz`

### confluence_syncs

Each run of a Confluence sync.

**id** `uuid` · link_id `uuid` → [confluence_links](#confluence_links) · status `text` · phase `text` · *since* `timestamptz` · listed `integer` · due `integer` · copied `integer` · created `integer` · updated `integer` · removed `integer` · attachments `integer` · comments `integer` · warnings `jsonb` · *error* `text` · started_by `text` · started_at `timestamptz` · updated_at `timestamptz` · *finished_at* `timestamptz`

## Code and imports

### github_settings

A workspace's GitHub webhook secret, encrypted.

**workspace_id** `uuid` → [workspaces](#workspaces) · secret_enc `text` · updated_by `text` · updated_at `timestamptz`

### project_repositories

Connected repositories and organizations, and whether they work.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · project_id `uuid` → [projects](#projects) · repo `text` · hook_id `bigint` · webhook_url `text` · token_enc `text` · *html_url* `text` · *default_branch* `text` · health `text` · *health_detail* `text` · *checked_at* `timestamptz` · *last_delivery_at* `timestamptz` · *last_event* `text` · connected_by `text` · connected_at `timestamptz` · kind `text` · *backfill_state* `text` · *backfill_detail* `text` · *backfill_at* `timestamptz`

### commit_files

Files each pushed commit changed, for test picks.

**workspace_id** `uuid` → [workspaces](#workspaces) · **sha** `text` · **path** `text` · recorded_at `timestamptz`

### unlinked_commits

Commits that name no ticket.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · sha `text` · repo `text` · *branch* `text` · url `text` · message `text` · *author* `text` · files `text[]` · pushed_at `timestamptz` · *ai_suggestion* `jsonb` · *resolution* `text` · *linked_ref* `text` · *resolved_by* `text` · *resolved_at* `timestamptz`

### external_refs

Which imported record became which Trace record, and its last seen values.

**project_id** `uuid` → [projects](#projects) · **source** `text` · **external_key** `text` · entity_type `text` · entity_id `uuid` · imported_at `timestamptz` · *parent_key* `text` · *source_updated_at* `timestamptz` · *snapshot* `jsonb`

### jira_settings

The Jira connection, with an encrypted token.

**workspace_id** `uuid` → [workspaces](#workspaces) · site_url `text` · email `text` · token_enc `text` · token_hint `text` · *account_name* `text` · updated_by `text` · updated_at `timestamptz`

### jira_links

Links of copied Jira issues, waiting until both tickets are here.

**project_id** `uuid` → [projects](#projects) · **external_id** `text` · source_key `text` · target_key `text` · link_type `text` · *link_id* `uuid` → [work_item_links](#work_item_links) · applied `boolean`

### signups

Emails that asked for an account on a server where the owner approves each one, and the link sent to each.

**id** `uuid` · email `text` · token_hash `text` · created_at `timestamptz` · expires_at `timestamptz` · *used_at* `timestamptz`

### access_requests

Who asked to use this server, for which workspace, and what its owner decided.

**account_id** `uuid` → [accounts](#accounts) · workspace_name `text` · note `text` · status `text` · created_at `timestamptz` · *decided_at* `timestamptz` · *decided_by* `uuid` → [accounts](#accounts)

### testrail_settings

The TestRail connection, with an encrypted key.

**workspace_id** `uuid` → [workspaces](#workspaces) · site_url `text` · email `text` · key_enc `text` · key_hint `text` · *account_name* `text` · updated_by `text` · updated_at `timestamptz`

### import_syncs

Each run of a Jira copy, so it can carry on where it stopped.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · project_id `uuid` → [projects](#projects) · source `text` · query `text` · *cursor* `text` · *total* `integer` · fetched `integer` · created `integer` · skipped `integer` · warnings `jsonb` · status `text` · *error* `text` · started_by `text` · started_at `timestamptz` · updated_at `timestamptz` · *finished_at* `timestamptz` · *after_key* `text` · *since* `timestamptz` · updated `integer` · version `integer`

### project_copy_targets

The other Trace a project is copied to, with an encrypted token, and how the last copy went.

**project_id** `uuid` → [projects](#projects) · url `text` · token_enc `text` · token_hint `text` · *token_id* `uuid` · remote_workspace `uuid` · workspace_name `text` · remote_user `uuid` · account_email `text` · remote_key `text` · connected_by `text` · connected_at `timestamptz` · status `text` · total `integer` · sent `integer` · *report* `jsonb` · *error* `text` · *started_by* `text` · *started_at* `timestamptz` · *finished_at* `timestamptz`

### project_copies

Projects that came from another Trace.

**project_id** `uuid` → [projects](#projects) · source_id `uuid` · people `jsonb` · run `integer` · history_to `bigint` · copied_by `text` · started_at `timestamptz` · *finished_at* `timestamptz`

### project_copy_rows

Each row a copy brought, as it left it, so what was changed here since stays.

**project_id** `uuid` → [project_copies](#project_copies) · **table_name** `text` · **source_key** `text` · row_key `text` · *snapshot* `jsonb` · run `integer`

## Apps and automation

### app_installs

Installed apps, with the address and signing secret encrypted.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · app_id `text` · name `text` · url_sealed `text` · url_hint `text` · *signing_secret_sealed* `text` · events `text[]` · projects `text[]` · enabled `boolean` · created_by `text` · created_at `timestamptz` · updated_at `timestamptz` · *owner_id* `uuid` → [users](#users)

### app_deliveries

What was sent to each app, and the answer. Also the retry queue.

**id** `uuid` · install_id `uuid` → [app_installs](#app_installs) · event_type `text` · ref `text` · event `jsonb` · status `text` · attempts `integer` · next_at `timestamptz` · *response_code* `integer` · *error* `text` · *ms* `integer` · created_at `timestamptz` · *finished_at* `timestamptz`

### automation_rules

Automation rules.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · name `text` · description `text` · projects `text[]` · trigger `jsonb` · condition `text` · actions `jsonb` · enabled `boolean` · owner_id `uuid` → [users](#users) · created_by `text` · *next_run_at* `timestamptz` · *last_run_at* `timestamptz` · runs `integer` · created_at `timestamptz` · updated_at `timestamptz`

### automation_runs

What each rule did.

**id** `uuid` · rule_id `uuid` → [automation_rules](#automation_rules) · trigger `text` · ref `text` · status `text` · actions `jsonb` · *error* `text` · ms `integer` · at `timestamptz`

### automation_hits

Which tickets a scheduled rule already acted on.

**rule_id** `uuid` → [automation_rules](#automation_rules) · **work_item_id** `uuid` → [work_items](#work_items) · at `timestamptz`

## Search, history and notifications

### saved_queries

Saved searches.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · owner_id `uuid` → [users](#users) · name `text` · query `text` · shared `boolean` · created_at `timestamptz`

### dashboards

Custom dashboards and their widgets.

**id** `uuid` · workspace_id `uuid` → [workspaces](#workspaces) · owner_id `uuid` → [users](#users) · name `text` · shared `boolean` · widgets `jsonb` · created_at `timestamptz` · updated_at `timestamptz`

### history

Every change to a ticket, case, run, release or sprint, with who did it.

**id** `bigint` · project_id `uuid` → [projects](#projects) · entity_type `text` · entity_id `uuid` · actor `text` · action `text` · changes `jsonb` · at `timestamptz`

### notification_queue

Changes nobody has been told about yet, filled by a trigger on `history`.

**history_id** `bigint` → [history](#history) · queued_at `timestamptz` · attempts `integer` · next_at `timestamptz` · *error* `text`

### notifications

Each person's inbox, and the state of its emails.

**id** `uuid` · user_id `uuid` → [users](#users) · kind `text` · title `text` · payload `jsonb` · created_at `timestamptz` · *read_at* `timestamptz` · *source* `text` · *work_item_id* `uuid` → [work_items](#work_items) · email_status `text` · email_attempts `integer` · *email_next_at* `timestamptz` · *email_error* `text`

### schema_migrations

Which migrations ran.

**version** `text` · applied_at `timestamptz`

## Triggers

| Table | Trigger | Calls |
| --- | --- | --- |
| `audit_events` | `audit_events_no_update` | `audit_events_immutable()` |
| `history` | `history_notify` | `queue_notification()` |
| `history` | `history_notify_release` | `queue_notification()` |
| `projects` | `projects_seed_board` | `seed_board()` |
| `projects` | `projects_seed_item_types` | `projects_seed_item_types()` |
| `projects` | `projects_seed_roles` | `projects_seed_roles()` |
| `projects` | `projects_seed_workflow` | `projects_seed_workflow()` |
| `work_items` | `work_items_sprint_items` | `track_sprint_items()` |
| `work_items` | `work_items_sync_item_type` | `work_items_sync_item_type()` |
| `work_items` | `work_items_sync_state` | `work_items_sync_state()` |
