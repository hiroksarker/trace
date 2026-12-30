# Trace architecture

This document describes how Trace is built: the parts it runs as, how data moves between
them, how it connects to Jira, Confluence, GitHub, TestRail, CI, chat tools and AI models, and
how it is deployed. It describes the code on `main` as of December 2026 (database migrations
up to `20261222190000`).

Looking something up rather than reading through? The [endpoint reference](reference/ENDPOINTS.md)
lists every API route with the permission it needs, and the [database reference](reference/DATABASE.md)
every table and column. The [guide](guide/README.md) shows what each feature looks like.

- [1. The idea in one paragraph](#1-the-idea-in-one-paragraph)
- [2. System context](#2-system-context)
- [3. Containers](#3-containers)
- [4. The API, module by module](#4-the-api-module-by-module)
- [5. Data model](#5-data-model)
- [6. Events and real time](#6-events-and-real-time)
- [7. Key flows](#7-key-flows)
- [8. Integrations](#8-integrations)
- [9. AI](#9-ai)
- [10. Security](#10-security)
- [11. Deployment](#11-deployment)
- [12. Scaling and reliability](#12-scaling-and-reliability)
- [13. Build, test and release](#13-build-test-and-release)
- [14. Design rules worth keeping](#14-design-rules-worth-keeping)
- [15. Where to go next](#15-where-to-go-next)

## 1. The idea in one paragraph

Trace keeps planning (epics, stories, sprints, releases), documentation (Wiki pages) and
testing (cases, runs, results, defects) in **one Postgres database**, so every link between
them is a foreign key rather than an integration. That is what makes the release
**readiness score**, ticket-level test status, "tests on every ticket", live Wiki chips and
coverage gaps cheap to compute. Everything else (the web app, the CLI, AI agents, the Go
services, chat apps) is a client of that one model, and every change is announced as an
event over MQTT so screens, notifications, automation and webhooks react to it.

## 2. System context

Who and what talks to Trace.

```mermaid
flowchart LR
  subgraph People
    PO[Product owners<br/>and developers]
    QA[QA engineers]
    Admin[Workspace admins]
  end
  subgraph Machines
    CI[CI pipelines<br/>GitHub Actions, Jenkins...]
    Agents[AI coding agents<br/>Claude Code, Cursor]
    Runner[Browser runners]
  end
  Trace((Trace))
  PO & QA & Admin -->|browser| Trace
  CI -->|JUnit XML| Trace
  Agents -->|CLI / MCP| Trace
  Runner -->|claim cases, report steps| Trace
  Trace -->|import, sync| Jira[Jira Cloud<br/>and Confluence]
  Trace -->|import cases, runs| TestRail[TestRail]
  GitHub[GitHub] -->|webhooks: PRs, pushes,<br/>builds, deployments| Trace
  Trace -->|events| Chat[Slack, Teams, Discord,<br/>Google Chat, Mattermost,<br/>JSON webhooks]
  Trace -->|email| SMTP[SMTP server]
  Trace -->|workspace's own key| Model[Claude API<br/>or a model gateway]
  Trace -->|OIDC| IdP[Google / Microsoft<br/>sign-in]
```

Trace pulls from Jira and TestRail; it never writes back to them. GitHub pushes to Trace.
AI is optional, and each workspace brings its own key.

## 3. Containers

Trace runs as six processes plus Postgres. Each is one image
(`ghcr.io/<owner>/trace-{api,web,broker,ingest,notifier,runner}`).

```mermaid
flowchart TB
  Browser[Browser] -->|HTTPS| Web
  subgraph Trace deployment
    Web[web<br/>nginx + React build<br/>:80]
    API[api<br/>NestJS, TypeScript<br/>:3000]
    Broker[broker<br/>Go, mochi-mqtt<br/>:1883 TCP, :9001 WS]
    Ingest[ingest<br/>Go<br/>:3001]
    Notifier[notifier<br/>Go]
    RunnerC[runner<br/>Node + Chromium<br/>optional]
    PG[(Postgres 17)]
  end
  Web -->|/v1/* proxy| API
  Web -->|/mqtt WebSocket| Broker
  API -->|SQL| PG
  API -->|publish + shared subscribe| Broker
  Ingest -->|SQL| PG
  Ingest -->|publish| Broker
  Notifier -->|SQL: queue, inbox| PG
  Notifier -->|publish user topics| Broker
  Broker -->|check tokens| PG
  RunnerC -->|HTTP /v1/runner/*| API
  CIclient[CI] -->|POST junit| Ingest
  CLI[trace CLI / MCP] -->|HTTP /v1| API
```

| Container | Tech | Source | Job |
| --- | --- | --- | --- |
| **web** | React 19, Vite, served by nginx | `apps/web`, `deploy/nginx` | The single-page app. nginx serves the build, proxies `/v1/` to the API and `/mqtt` (WebSocket) to the broker, so the browser talks to one origin. |
| **api** | NestJS 12 on Node 22, `pg`, `mqtt`, `@anthropic-ai/sdk` | `apps/api` | Owns the schema and every business rule: planning, workflow, testing, releases, Wiki, search, dashboards, access control, imports, GitHub webhooks, AI, apps delivery and automation. Applies migrations on start. |
| **broker** | Go, [mochi-mqtt](https://github.com/mochi-mqtt/server) | `services/cmd/broker`, `services/internal/broker` | MQTT over TCP for services and over WebSockets for browsers. Sign-in uses Trace tokens; topic reads are checked against workspace membership and project access. Only service accounts may publish. |
| **ingest** | Go | `services/cmd/ingest`, `services/internal/junit` | Receives JUnit XML from CI, maps each test to a case by automation key (creating new cases tagged `automated`), records a CI run and publishes its events. |
| **notifier** | Go, `pgx`, paho MQTT | `services/cmd/notifier`, `services/internal/notify` | Drains the notification queue into each person's inbox, finds passed due dates once a minute, pushes live notifications and sends email with retries. |
| **runner** | Node, `playwright-core`, Chromium | `apps/runner` | Claims queued browser cases from the API, follows plain-English steps in Chromium, uploads a screenshot per step and reports results. Run as many as you like, anywhere that can reach both Trace and the app under test. |
| **Postgres** | Postgres 16+ (17 in Compose) | `db/migrations` | The only datastore: data, history, queues, delivery logs, screenshots metadata and locks. |

Outside the deployment, the **`trace` CLI** (`services/cmd/trace`, Go, released as binaries)
wraps the REST API, and `trace mcp` serves the same operations to AI agents over the Model
Context Protocol.

### Why this split

- **One API process owns the rules.** Workflow transitions, permissions, readiness and TQL
  live in one TypeScript codebase, so the board, the CLI, agents, automation and imports all
  get the same answer.
- **Go where throughput or long-lived connections matter.** CI uploads can be large and
  bursty, the broker holds every open browser connection, and the notifier is a tight
  queue-draining loop. They share token hashing and tables with the API (`internal/authn`) but
  write only runs, results and notifications.
- **Postgres instead of extra infrastructure.** Queues (notifications, app deliveries,
  scheduled rules, browser jobs) are tables claimed with `FOR UPDATE SKIP LOCKED`, so there is
  no Redis or job server to run, back up or secure.

## 4. The API, module by module

`apps/api/src` is one NestJS application with a global auth guard and a global project-access
guard. Every route is under `/v1` except `/health`.

| Area | Modules | What they own |
| --- | --- | --- |
| Core | `core`, `features`, `db`, `events`, `audit`, `common` | Finding every feature and turning the optional ones on and off ([the core engine](ENGINE.md)); connection pool and migrations; publishing events to MQTT; the append-only audit log; request context, history writes, ref parsing (`WEB-12`, `WEB-TC-4`, `WEB-RUN-3`). |
| Identity and access | `auth`, `access` | Accounts, sessions, personal and agent tokens, invites, Google and Microsoft OIDC (PKCE), SAML 2.0; workspace roles (owner, admin, member, viewer) and project roles with a permission grid. |
| Planning | `projects` (+ sprints), `sprint-reports`, `work-items`, `issue-types`, `components`, `boards`, `releases`, `roadmap`, `home`, `activity` | Projects and keys, items and their links, subtasks, criteria, story points, sprints with velocity and reports, each team's sprint report, ranked backlog, multiple boards with filters, the Releases table, the roadmap timeline, For you and My work, and a ticket's comments, files, watchers and logged work. |
| Workflow | `workflow`, `work-rules` | Per-project statuses mapped to five stages, allowed moves, who may move, entry rules (assignee, subtasks done, tests passed, fields, checklists, notes, links), resolutions, custom fields, checklists, WIP limits, flow report. |
| Testing | `testing`, `browser`, `test-automation`, `triage`, `picks`, `risk`, `ai-quality` | Cases with steps and review, feature folders, runs, plans, results, custom result statuses, reports, case review rules, test plans and sign-off, exploratory charters; browser runs and the runner queue; suites, schedules, app exploration and healed steps; failure triage; test picks for changed files; coverage gaps and the go or no-go brief; evaluations of a team's own AI feature, held to a gate. |
| Project management | `plan` | The PMBOK Guide's processes and the rules that say where a project stands on each, registers, change decisions, budget and earned value, baselines, plan pages and AI drafts. |
| Knowledge | `docs` | Wiki pages in a tree, versions with diffs, comments, live item and release chips, TQL blocks, task lists that create items, live editing together (`collab.ts`), Confluence import and whole-space sync. |
| Search and reporting | `query`, `dashboards` | TQL (Trace's JQL) parser and SQL builder, saved queries, the Summary dashboard, custom dashboards and widgets. |
| Integrations | `import` (Jira CSV and API, TestRail CSV and API), `github`, `code`, `apps`, `automation` | Moving data in from Jira and TestRail, GitHub webhooks and the Development panel, commit insight, the apps marketplace with signed webhooks, automation rules and SLA timers. |
| AI | `ai` | The workspace's encrypted model key, test drafts, generate-from-requirements (test design), and the shared `askStructured` call used by triage, briefs, code summaries and commit suggestions. |
| Notifications | `notifications` | Inbox reads, read and unread state, email and time zone settings. Writing notifications is the notifier's job. |

Each module has a `feature.ts` that names its controllers and services; the API finds them when it starts, so there is no
shared list. Each is a controller (HTTP shape, DTO validation, permission decorators) and a
service (SQL and rules). Pure logic that deserves unit tests sits in plain files beside them
(`readiness.ts`, `tql.ts`, `rules.ts`, `classify.ts`, `score.ts`, `steps.ts`, `docs.ts` and
so on), each with a `*.test.ts`.

### Request pipeline

Four checks run before a route's code, so no module has to repeat them:

1. **`AuthGuard`** (`auth/auth.guard.ts`) looks up the token's hash, then the caller's membership of the
   workspace in `x-trace-workspace`. An agent token carries its workspace. Reads need the `viewer`
   role and writes `member`, unless the route says otherwise with `@MinRole(...)`. `@Public()` skips it.
2. **`FeatureGuard`** (`core/feature.guard.ts`) refuses the routes of a feature the workspace has turned off.
3. **`ProjectAccessGuard`** (`access/access.guard.ts`) finds the project in the route, from its key, a ref
   such as `WEB-12`, or a lookup by id (`@ProjectFrom`), and checks the permission. A project the caller
   can't browse answers 404, as if it weren't there.
4. **`ValidationPipe`** checks the body and query against the DTO class. A field the DTO doesn't name is
   refused with a 400, so a typing mistake can't pass unnoticed.

Bodies may be 10 MB of JSON, 25 MB of CSV or an uploaded file, or 5 MB for a runner's screenshot.

```mermaid
sequenceDiagram
  participant C as Client (web, CLI, agent)
  participant G as AuthGuard
  participant P as ProjectAccessGuard
  participant S as Service
  participant DB as Postgres
  participant M as MQTT
  C->>G: Authorization: Bearer token, x-trace-workspace
  G->>DB: token hash lookup, workspace membership
  G-->>C: 401 / 403 if unknown or role too low
  G->>P: principal + membership
  P->>DB: project key from route (or lookup by id)
  P-->>C: 403 naming the missing permission
  P->>S: allowed
  S->>DB: BEGIN, change, history row, COMMIT
  S->>M: publish event (after commit)
  S-->>C: JSON
```

Reads need the `browse` permission and writes `edit_items` unless a route says otherwise
with `@Perm(...)`. A new project is private, and a private project is invisible to anyone not added to it, everywhere:
lists, search, dashboards, saved queries, automation rules, apps, unlinked commits, notifications, roadmaps, live topics and CI uploads.
The answer comes from one SQL function, `project_access()`: owner, then the person's own row (a role until its date, or a
block), then their groups, then an open project's default role, then nothing. Workspace admins get no shortcut. Automation
rules and app webhooks run with their owner's access.
A route that isn't inside one project filters with `browsable()` and the helpers beside it in `access.guard.ts`.

## 5. Data model

All tables live in one schema, created by `db/migrations/*.sql` (plain SQL, applied in order
under an advisory lock). Grouped by purpose:

```mermaid
erDiagram
  workspaces ||--o{ projects : has
  workspaces ||--o{ users : "members (role)"
  accounts ||--o{ users : "is"
  accounts ||--o{ tokens : owns
  projects ||--o{ work_items : has
  projects ||--o{ releases : has
  projects ||--o{ sprints : has
  projects ||--o{ workflow_states : defines
  projects ||--o{ test_cases : has
  projects ||--o{ test_runs : has
  projects ||--o{ doc_pages : has
  work_items ||--o{ acceptance_criteria : has
  work_items ||--o{ work_items : "parent of"
  work_items ||--o{ work_item_links : "blocks, relates..."
  acceptance_criteria ||--o{ criterion_coverage : "covered by"
  test_cases ||--o{ criterion_coverage : covers
  test_cases ||--o{ case_items : "tests item"
  test_runs ||--o{ test_results : records
  test_cases ||--o{ test_results : "result of"
  releases ||--o{ work_items : "fix version"
  sprints ||--o{ work_items : contains
  work_items ||--o{ history : "every change"
  history ||--o| notification_queue : "trigger"
  doc_pages ||--o{ doc_refs : mentions
```

| Group | Tables |
| --- | --- |
| Tenancy and identity | `workspaces`, `workspace_features`, `accounts`, `users`, `tokens`, `sso_identities`, `sso_requests`, `account_emails`, `audit_events` |
| Access | `project_roles`, `project_members` |
| Planning | `projects`, `work_items`, `acceptance_criteria`, `item_types`, `components`, `work_item_components`, `work_item_links`, `sprints`, `sprint_items`, `teams`, `team_members`, `sprint_team_plans`, `sprint_reports`, `product_goals`, `releases`, `release_links`, `release_approvers`, `boards` |
| A ticket's activity | `item_comments`, `item_comment_reactions`, `item_attachments`, `item_worklogs`, `item_watchers`, `item_views`, `item_stars`, `pinned_fields` |
| Workflow | `workflow_states`, `workflow_transitions`, `custom_fields`, `create_forms`, `checklists`, `item_checks` |
| Testing | `test_cases`, `case_items`, `criterion_coverage`, `test_runs`, `test_results`, `run_plans`, `result_statuses`, `test_plans`, `test_charters`, `test_designs`, `run_triage`, `browser_jobs`, `result_shots`, `result_videos`, `result_moves`, `run_pages`, `live_screens`, `runner_folders`, `code_projects`, `code_tests`, `code_plans`, `code_plan_tests`, `browser_runners`, `test_environments`, `test_suites`, `test_suite_cases`, `suite_schedules`, `app_explorations`, `exploration_drafts`, `exploration_pictures`, `step_heals`, `test_pictures` |
| AI | `ai_settings` (encrypted key), `ai_drafts`, `ai_evals`, `ai_quality_gates`, `release_briefs`, `item_code_insights` |
| Code | `item_links` (branches, commits, PRs, builds, deployments), `commit_files`, `unlinked_commits`, `github_settings`, `project_repositories` |
| Wiki | `doc_pages`, `doc_page_versions`, `doc_comments`, `doc_refs`, `doc_attachments`, `doc_shortcuts`, `doc_space_stars`, `doc_views`, `confluence_links`, `confluence_syncs` |
| Search and dashboards | `saved_queries`, `dashboards` |
| Imports | `jira_settings`, `testrail_settings`, `import_syncs`, `external_refs` (which imported record became which Trace record) |
| Apps and automation | `app_installs`, `app_deliveries`, `automation_rules`, `automation_runs`, `automation_hits` |
| History and notifications | `history`, `notification_queue`, `notifications` |

Conventions that hold across the model:

- **Human refs.** Items are `KEY-n`, cases `KEY-TC-n`, runs `KEY-RUN-n`, plans `KEY-PLAN-n`.
  Numbers are per project, so a Jira import can keep `WEB-2857`.
- **Status and stage.** An item has a project-specific state (`Ready for QA`) and a stage
  (`backlog`, `todo`, `in_progress`, `in_review`, `done`). Readiness, dashboards, agents and
  automation read the stage, so a team's own workflow never breaks them. Issue types work the
  same way: a custom type (`QA Subtask`) has a base (epic, story, task, bug).
- **History is the source of truth for change.** Every write records the actor (a person's
  email or `agent:<name>`, or `automation:<rule>`) in `history` in the same transaction. A
  database trigger copies each history row into `notification_queue`.
- **Screenshots** from browser runs are stored as rows referenced by `result_shots` and served
  through `/v1/shots/:id` behind a token. **Videos** are in `result_videos`, the newest five of each test.

## 6. Events and real time

Every change is published to MQTT after it commits. Two topic shapes exist:

| Topic | Published by | Read by |
| --- | --- | --- |
| `trace/{workspace}/{PROJECT}/events` | api, ingest | web app (live board, panels, runs), apps worker, automation worker |
| `trace/{workspace}/users/{user}/notifications` | notifier | that person's web app (the bell) |

An event is `{type, workspaceId, projectKey, ref, entityId, actor, at, data}`, for example
`work_item.updated` on `WEB-12` with what changed. The types:

| About | Types |
| --- | --- |
| Tickets | `work_item.created`, `work_item.updated`, `work_item.claimed`, `work_item.released`, `work_item.linked`, `work_item.activity`, `work_item.ranked` |
| Tests | `test_run.completed`, `test_run.triaged`, `test_result.passed`, `test_result.failed`, `test_result.blocked`, `defect.created` |
| Sprints and goals | `sprint.started`, `sprint.updated`, `sprint.completed`, `sprint.retro`, `product_goal.set`, `product_goal.updated` |
| Settings and imports | `workflow.changed`, `issue_types.changed`, `board.changed`, `import.completed` |

Automation rules use names of their own, such as `item.transitioned` and `run.completed`
([rule format](FEATURES.md#automation-rule-format)); `automation/rules.ts` maps one to the other.

```mermaid
flowchart LR
  API[api] -- publish --> B{{MQTT broker}}
  Ingest[ingest] -- publish --> B
  B -- "project topic (per project)" --> Web[web app<br/>live updates]
  B -- "$share/trace-apps/…" --> Apps[apps worker<br/>in api]
  B -- "$share/trace-automation/…" --> Auto[automation worker<br/>in api]
  Notifier[notifier] -- "user topic" --> B
  B -- "user topic" --> Bell[web app<br/>notification bell]
```

- **Shared subscriptions** (`$share/...`) mean that with several API replicas, each event is
  handled by exactly one replica's apps worker and one replica's automation worker.
- **MQTT is a fast path, never the only path.** Notifications are queued in Postgres by a
  trigger, not by the event, so a broker outage loses nothing. The web app also rereads the
  inbox every minute and when a tab comes back. App deliveries are stored before they are
  sent.
- **The broker enforces access.** Browsers sign in with their session token; the broker hook
  rejects wildcards, lets people read only their own user topic and topics of projects they
  can browse, and lets only service accounts publish.

### Without a connection

The web app keeps every answer it reads in IndexedDB, and queues the changes it knows (`KINDS` in
`apps/web/src/offline/overlay.ts`) when the API can't be reached. They are drawn on top of the kept answers and sent in
order later. `OnceInterceptor` (`common/once.ts`) makes a repeated change harmless, and the web app compares fields before it
sends, so a teammate's newer value is never overwritten without a choice. [The guide](guide/offline.md#technical-notes) has the details.

## 7. Key flows

### Moving an item through the workflow

```mermaid
sequenceDiagram
  participant U as Person (board drag)
  participant API as api: WorkItems + WorkRules
  participant DB as Postgres
  participant MQ as Broker
  participant N as notifier
  participant A as automation / apps workers
  U->>API: PATCH /v1/items/WEB-12 {state: "Ready for QA"}
  API->>DB: load transitions, rules, checks
  API-->>U: refused with the reason, if a rule blocks it
  API->>DB: update item, insert history (trigger queues notification)
  API->>MQ: work_item.updated
  MQ-->>U: other open boards update live
  MQ->>A: matching rules run, matching apps get a delivery row
  N->>DB: drain queue → inbox rows for assignee, QA, reporter, watchers
  N->>MQ: push to each person's user topic
  N-->>N: email if SMTP_URL set and the person wants it
```

### From requirement to release decision

1. A story gets **acceptance criteria** (typed, imported from Jira, or derived by *Generate
   from requirements*).
2. QA writes **test cases** (or accepts AI drafts) and links them to the criteria they cover
   (`criterion_coverage`) and the items they test (`case_items`).
3. **Runs** record results: manual runs in the app, CI runs through `ingest`, browser runs
   through the runner, or imported TestRail runs.
4. A **failed result** files a bug in one call, with steps, message, story link and release.
5. **Readiness** for a release is `40% criteria coverage + 40% pass rate + 20% defect health`;
   any open critical bug, or a score under 80, is a no-go. **Coverage gaps** and the **brief**
   explain why. AI can word the brief, but never sets the verdict.

### CI results

```mermaid
sequenceDiagram
  participant CI as CI job
  participant I as ingest (Go)
  participant DB as Postgres
  participant MQ as Broker
  CI->>I: POST :3001/v1/projects/WEB/junit?name=CI%20%23812&commit=…&items=WEB-3
  I->>DB: check token + member role + project access
  I->>I: parse JUnit (Playwright, Cypress, pytest, Jest…)
  I->>DB: upsert cases by automation key, insert run + results
  I->>MQ: test_run.completed
```

Failures then show on `WEB-3` and on any item named in a test's name.

### Browser runs

1. `POST /v1/projects/:key/browser-runs` reads each case's plain-English steps into actions
   (`apps/api/src/browser/steps.ts`). Steps it can't read go to the workspace's model, when
   one is set, and are shown as "Read by AI as"; anything still unclear blocks the case.
2. Each case becomes a `browser_jobs` row.
3. Runners call `POST /v1/runner/claim` (a `SKIP LOCKED` claim, so many runners never take
   the same case), drive Chromium, send each move and page to `/v1/runner/jobs/:id/moves` and
   `/pages` for the live map, upload `/v1/runner/jobs/:id/shots/:step`, then post the result. The run completes when every case is in.

## 8. Integrations

| Integration | Direction | How | Where |
| --- | --- | --- | --- |
| **Jira Cloud** | Pull | CSV export upload, or the REST API with an Atlassian API token (stored encrypted). JQL pulls up to 5,000 issues; a whole-project sync runs in background batches (`TRACE_SYNC_BATCH`), resumes after restarts, and on re-run updates changed fields unless someone changed them in Trace since. Statuses, issue types, components, versions, sprints, due dates and reporters are mapped. | `apps/api/src/import/jira*.ts`, `refresh.ts`, `mapping.ts` |
| **Confluence** | Pull | Through the same Atlassian connection: the Wiki can import a page as Markdown (headings, lists, tables, panels, code), and *Generate from requirements* reads Confluence pages a ticket links to, only from the connected site. | `docs/docs.service.ts`, `ai/design.service.ts` |
| **TestRail** | Pull | CSV upload, or the API with a TestRail key: cases with steps, sections and suites; then runs and plans from the last 30 to 365 days with each test's latest result. Milestones become releases. Results are never written back. | `apps/api/src/import/testrail*.ts` |
| **GitHub** | Push to Trace | One webhook per workspace at `/v1/hooks/github/:workspaceId`, HMAC-checked with a per-workspace secret. Pull requests, pushes, branch create and delete, `workflow_run` and `deployment_status` link to items named in branch names, messages and titles. Feeds the Development panel, commit insight, unlinked commits and test picks (`commit_files`). | `apps/api/src/github`, `code`, `picks` |
| **CI systems** | Push to Trace | JUnit XML to `ingest` with a personal or agent token, or `trace upload`. | `services/cmd/ingest` |
| **Chat and webhooks** | Push from Trace | Apps from `marketplace/*.json`: Slack, Teams, Discord, Google Chat, Mattermost and a signed JSON webhook. Admins choose events and projects. Deliveries are stored, sent by a worker, retried after 30 s, 2 min, 10 min, 1 h and 6 h, and logged (newest 200 per install). | `apps/api/src/apps`, `marketplace/` |
| **Email** | Push from Trace | SMTP from the notifier, with per-person opt-out and retries for up to a day. | `services/internal/notify` |
| **Sign-in** | Both | Google and Microsoft over OpenID Connect with PKCE, and any SAML 2.0 provider; owners can require it. | `apps/api/src/auth/sso*.ts`, `saml.ts` |
| **AI agents** | Both | `trace mcp` exposes items, claims, cases, runs, results, triage, picks, gaps and readiness as MCP tools. Agents use agent tokens and claim an item before working on it. Accepting AI drafts and signing off milestones are deliberately left to people. | `services/cmd/trace/mcp.go` |

Outbound calls to admin-supplied addresses (apps, Jira, TestRail) go only to allowed hosts:
`https` only, no user names in URLs, DNS checked again before each send, redirects not
followed, and private networks only when listed in `WEBHOOK_EXTRA_HOSTS`,
`JIRA_EXTRA_HOSTS` or `TESTRAIL_EXTRA_HOSTS`.

## 9. AI

AI in Trace is optional, uses **each workspace's own Claude API key**, and never acts on its
own.

```mermaid
flowchart LR
  Admin -->|"PUT /v1/ai/settings (key)"| Box[SecretBox<br/>AES-256-GCM<br/>TRACE_SECRET_KEY]
  Box --> AS[(ai_settings)]
  Feature[Drafts · Generate from requirements ·<br/>Triage · Brief · Code summary ·<br/>Commit suggestions · Browser step reading] --> Ask[AiService.ask<br/>limit, hide secrets, log]
  AS --> Ask
  Ask --> Log[(ai_calls)]
  Ask -->|structured output, schema-checked| Claude[Claude API<br/>or ANTHROPIC_BASE_URL]
  Ask --> Review[Stored as drafts<br/>or suggestions]
  Review -->|a person accepts| Real[Test cases, links, bugs]
```

- **One call path.** Every feature calls `AiService.ask`. It checks the monthly token limit, hides
  recognised secrets and personal data (`ai/guard.ts`), and logs the request in `ai_calls` without its
  words. Under it, `ai/provider.ts` (`askStructured`) calls Claude with the workspace's key
  (never a server key), adaptive thinking and a Zod schema for the answer. The default model
  is `claude-opus-5-5`; supported models fall back server-side when a request is refused.
- **Rules decide, the model explains.** Readiness verdicts, risk levels, triage causes and the
  test-design gate come from deterministic code. The model writes wording, drafts and
  suggestions.
- **People accept.** Drafts, generated cases and commit suggestions wait for a person.
  The MCP server has no tool to accept drafts.
- **People are the measure.** What they accept, change and reject is the score for each prompt version, and a
  few of those decisions go back as examples, from the same project only (`ai/feedback.ts`).
- **What the model sees** is limited to what the feature needs: story text and criteria,
  linked items and Confluence pages from the connected site, failure messages, commit
  messages and file names (not diffs).

## 10. Security

| Concern | How Trace handles it |
| --- | --- |
| Passwords | scrypt with a per-password salt. |
| Tokens | Random bearer tokens, stored only as SHA-256 hashes, shown once. Kinds: session, personal, agent (bound to one workspace, acts as `agent:<name>`). |
| Authorization | Workspace roles (owner, admin, member, viewer) plus project roles with a permission grid; checked by global guards in the API and by `internal/authn` in Go services and the broker. |
| Secrets at rest | AI keys, Jira and TestRail credentials, app addresses, webhook secrets and two-step sign-in secrets are encrypted with AES-256-GCM under a key derived from `TRACE_SECRET_KEY`. |
| Webhooks in | GitHub deliveries verified with HMAC-SHA256 per workspace. |
| Webhooks out | Signed with `x-trace-signature: sha256=<HMAC of the raw body>` per install; destination allow-listing as described above. |
| Audit | Sign-ins (and failures), tokens, members, roles, SSO policy, AI key, GitHub, imports and new projects, with actor, time, IP and browser. Append-only, exportable as CSV. |
| Guessing passwords | nginx limits how often one address can try to sign in. |
| In the browser | A Content-Security-Policy that allows scripts and connections from Trace's own origin only, no framing, and uploaded files other than pictures and videos download instead of opening. |
| On the device | The web app keeps what a person read, for offline work: only on that device, apart for each account, cleared on sign-out. The audit log, tokens and server settings are never kept. |
| Transport | Run Trace behind HTTPS before exposing it (ingress or a proxy in front of `web` and `ingest`). |

Not built yet: SCIM, and audit retention settings.

## 11. Deployment

### Docker Compose (one machine)

`docker-compose.yml` runs `postgres`, `api`, `broker`, `ingest`, `notifier` and `web`, plus
`runner` behind the `runner` profile, and two optional Cloudflare tunnels: `tunnel` opens only the webhook
addresses (nginx port 8081), and `share` opens the app for sign-in from another computer (8082). Only `web` (`WEB_PORT`, default 8080) and `ingest`
(`INGEST_PORT`, default 3001) publish ports. Settings come from `.env`
(see [CONFIGURATION.md](CONFIGURATION.md)).

### Kubernetes (Helm)

`deploy/helm/trace` runs the same six components, an optional in-cluster Postgres for small
teams (or `externalDatabase` for your own), an Ingress with an optional separate host for CI
ingest, and generated secrets (database, MQTT and `TRACE_SECRET_KEY`) that are kept across
upgrades. `helm test` checks the install.

```mermaid
flowchart TB
  Ing[Ingress<br/>trace.example.com] --> WebS[web Service]
  IngI[Ingress<br/>ingest host, optional] --> IngS[ingest Service]
  WebS --> WebP[web pods]
  WebP --> ApiS[api Service] --> ApiP[api pods ×N]
  WebP --> BrS[broker Service] --> BrP[broker pod]
  ApiP --> PG[(Postgres<br/>bundled or external)]
  NotP[notifier pod] --> PG
  IngS --> IngP[ingest pods] --> PG
  RunP[runner pods ×N<br/>optional] --> ApiS
  ApiP & IngP & NotP --> BrS
```

### Air-gapped

`scripts/airgap-bundle.sh VERSION` writes one archive with every image (Postgres and the
Chromium runner included), the chart, a values file and `load.sh`, which pushes the images to
an internal registry or imports them into k3s. Nothing is fetched at install or run time; AI
can point at an internal gateway with `ANTHROPIC_BASE_URL`.

## 12. Scaling and reliability

- **API replicas** are stateless, with one exception: people editing the same Wiki page must reach
  the same process, so keep one replica while live editing is in use. Migrations take a Postgres advisory lock, so one replica
  applies them. Apps and automation use MQTT shared subscriptions for events and
  `SKIP LOCKED` claims for scheduled work, so each event and each scheduled rule runs once.
  `APPS_WORKER=off` and `AUTOMATION_WORKER=off` keep a replica purely for HTTP.
- **Runners** scale horizontally; each claims one case at a time.
- **Ingest** is stateless and can be scaled.
- **Notifier** is safe to restart at any time: the queue row and the inbox write share one
  transaction, so a change is notified exactly once. Overdue checks look back 30 days, so a
  notifier that was down catches up without announcing ancient items.
- **Jira syncs** run in the API process that started them; a restart marks them stopped, and
  starting again resumes where they left off.
- **Large projects.** The backlog pages 100 items at a time and filters on the server; a
  28,000-item project opens in about a third of a second.
- **Backups** are Postgres backups. There is no other state, except step screenshots, which
  are stored in Postgres too.

## 13. Build, test and release

- **CI** (`.github/workflows/ci.yml`): API unit tests, web build, runner tests against Chrome,
  Go tests, and an end-to-end job that builds all six images, installs the Helm chart on a kind
  cluster and runs a browser test through the in-cluster runner (`scripts/helm-e2e.sh`).
- **Smoke test**: `scripts/smoke.sh` drives the full loop against a running stack.
- **Local stand-ins** for outside services live in `scripts/`: `fake-jira.mjs`,
  `fake-testrail.mjs`, `fake-oidc.mjs`, `fake-webhooks.mjs`, `fake-anthropic.mjs` and a
  `demo-shop.mjs` to point browser runs at.
- **Releases** (`.github/workflows/release.yml`): pushing a `v*` tag builds the CLI for macOS,
  Linux and Windows, publishes the six images to GHCR, and attaches the Helm chart and the
  air-gapped bundle to the GitHub release.

## 14. Design rules worth keeping

1. **One database, real foreign keys.** New features join the existing model rather than
   syncing a copy of it.
2. **Stages under statuses, bases under types.** Teams customise names; logic reads the stable
   stage or base.
3. **Every write leaves history with an actor.** People, agents and automation are all
   attributable.
4. **Events are a fast path; Postgres is the guarantee.** Anything that must not be lost is
   queued in a table in the same transaction as the change.
5. **Rules decide, AI assists, people accept.** No model output becomes data without a person.
6. **Same answer everywhere.** The board, CLI, MCP, automation and imports call the same
   services and get the same permission and workflow checks.
7. **Small changes only add.** The version before must still work on the new database ([ENGINE.md](ENGINE.md)).
8. **Self-hosting first.** No feature needs a service outside the deployment, except the ones
   a team chooses to connect.

## 15. Where to go next

- [FEATURES.md](FEATURES.md): everything Trace does, in detail
- [SELF-HOSTING.md](SELF-HOSTING.md): Compose, Helm, air-gapped, sign-in
- [CONFIGURATION.md](CONFIGURATION.md): every setting
- [API.md](API.md): the REST API
- [CLI.md](CLI.md): the `trace` CLI and MCP server
- [DEVELOPMENT.md](DEVELOPMENT.md): run from source, tests, demo data
- [ENGINE.md](ENGINE.md): add a feature, change the database and update with little impact
- [CONTRIBUTING.md](CONTRIBUTING.md): how to make a change and get it merged
