# Command and tool reference

Every form of the `trace` command and every tool `trace mcp` gives to AI agents. [The trace command and AI agents](../CLI.md)
explains how to install it and sign in, with examples.

> Written from the code by `node scripts/docs-reference.mjs`. Change the code and run it again rather than editing this file.

- [Commands](#commands)
- [MCP tools](#mcp-tools)

## Commands

Words in capitals are yours to fill in. `[ ]` is optional, `...` may repeat, and `|` means one or the other.
`KEY` is a project such as `WEB`, and `REF` a ticket such as `WEB-12`. Every command prints JSON.

### Setup

| Command | Does |
| --- | --- |
| `trace login --token TOKEN [--url URL] [--workspace ID] [--ingest-url URL]` | Sign in with a token, and keep it for the next commands |
| `trace whoami \| members \| groups \| projects \| project KEY` | Who you are, and who and what the workspace has |

### Access

| Command | Does |
| --- | --- |
| `trace access KEY` | The project's roles, people and groups |
| `trace access-check KEY [EMAIL]` | Can they open it, and which rule decided (yourself without EMAIL) |
| `trace access-give KEY EMAIL\|GROUP ROLE [--until YYYY-MM-DD\|never]` | Give a person or group a role, or change it |
| `trace access-block KEY EMAIL` | Shut one person out, even if a group or an open project lets them in |
| `trace access-remove KEY EMAIL\|GROUP` | Take away what access-give or access-block did |

### Work items

| Command | Does |
| --- | --- |
| `trace items KEY [--status S] [--state NAME] [--component NAME] [--type T] [--issue-type NAME] [--claimed true\|false]` | A project's items |
| `trace workflow KEY` | The project's own statuses, in board order, with their stages |
| `trace workflow-set KEY < workflow.json` | Replace them (the JSON trace workflow prints works as a start) |
| `trace issue-types KEY` | The project's issue types, what each is based on, and which are subtasks |
| `trace issue-types-set KEY < types.json` | Replace them (the JSON trace issue-types prints works as a start) |
| `trace subtask REF TITLE [--issue-type NAME]` | Add a subtask under REF (the first subtask type by default) |
| `trace components KEY` | The project's components, with leads and open items |
| `trace component-add KEY NAME [--description D] [--lead MEMBER_ID]` | The lead gets new items nobody was chosen for |
| `trace component-remove KEY ID [--move-to NAME]` | Its items move to another component, or just leave it |
| `trace boards KEY` | The project's boards, with their filters and columns |
| `trace board KEY NAME` | One board, with the items its filter lets in |
| `trace board-add KEY NAME [--query TQL] [--column "Testing=Ready for QA,Ready for UAT"]...` | Add a board; each column holds one or more statuses |
| `trace board-set KEY NAME [--name N] [--query TQL] [--column ...]... [--status-columns] [--position N]` | Change a board; --status-columns gives every status its own column |
| `trace board-remove KEY NAME` | A project keeps at least one board |
| `trace show REF` | One item, with its criteria, tests and history |
| `trace add KEY TITLE [--type task] [--priority P] [--description D] [--parent REF] [--criterion TEXT]... [--release ID] [--sprint ID] [--assignee ID] [--status S] [--component NAME]... [--issue-type NAME]` | Create an item |
| `trace update REF [--title T] [--description D] [--state NAME] [--status S] [--priority P] [--severity S] [--assignee ID] [--component NAME]... [--no-components] [--issue-type NAME] [--start DAY] [--due DAY]` | Change an item; what you leave out stays |
| `trace roadmap [KEY...] [--completed 3m]` | Epics and releases on a timeline, with health; several keys make a portfolio; done epics hidden unless --completed |
| `trace move REF STATUS` | Move an item to a stage: backlog, todo, in_progress, in_review or done |
| `trace claim REF \| release REF` | Take an item so nobody else does, or let it go |
| `trace next KEY [--type T] [--claim]` | The most important item in To do that nobody has |
| `trace criterion REF TEXT` | Add an acceptance criterion |

### Testing

| Command | Does |
| --- | --- |
| `trace case REF` | One test case, with the stories it tests |
| `trace case-add KEY TITLE [--step "action \| expected"]... [--feature "A > B"] [--item REF]... [--auto KEY] [--precondition TEXT] [--tag T]...` | Write a test case; --auto is the name its automated test reports under |
| `trace cases KEY [--feature "A > B"]` | Test cases, by feature folder |
| `trace features KEY` | The feature folders, with case counts |
| `trace case-map CASE_REF ITEM_REF` | Map a case to the story or epic it tests |
| `trace tests ITEM_REF` | A story's or epic's tests and their latest results, failing first |
| `trace cover CRITERION_ID CASE_REF` | This case covers this criterion |
| `trace run KEY NAME [--case REF]... [--scope all\|feature\|item\|release\|sprint] [--feature F] [--item REF] [--release ID] [--sprint ID]` | Start a run from the cases you name, or from a scope |
| `trace run-close RUN_REF` | Close a run; its results can't change after |
| `trace run-show RUN_REF` | A run with every result |
| `trace result RUN_REF CASE_REF passed\|blocked\|retest\|failed\|untested [--message TEXT] [--minutes N]` | Record a result |
| `trace bug RUN_REF CASE_REF [--severity S] [--title T]` | File a bug from a failed result, with its steps filled in |
| `trace readiness RELEASE_ID` | The score, go or no-go, and the reasons |
| `trace gaps KEY [--release ID]` | Criteria, stories and changed code with no tests |
| `trace case-review KEY` | Weak cases, near duplicates and checks the criteria owe |
| `trace plan KEY RELEASE_ID` | A milestone's test plan: risk, known gaps, sign-off checklist |
| `trace signoff KEY RELEASE_ID --note TEXT` | Sign off a milestone as a person (agent tokens are refused) |
| `trace charters KEY [--release ID]` | Exploratory sessions, and the ones the stories' risk suggests |
| `trace charter-plan KEY KIND [--item REF]` | Plan a session (double_submit, slow_network, session, ...) |
| `trace charter ID start\|done [--notes TEXT]` | Start or finish a session, or save its notes |
| `trace brief RELEASE_ID [--ai] [--markdown]` | Write the go or no-go brief (--ai: your model writes it) |
| `trace dashboards [ID]` | Custom dashboards; with an id, one with live data |
| `trace dashboard-save NAME --file WIDGETS.json [--shared] [--id ID]` | Create or replace a dashboard |
| `trace audit [--action A] [--actor X] [--limit N] [--csv]` | The workspace audit log (admins) |
| `trace sso-required on\|off` | Require Google or Microsoft sign-in (owners) |
| `trace runs KEY` | Runs, newest first, with counts |
| `trace browser-run KEY --url URL (--tag T \| --case REF...) [--name N] [--dry-run] [--no-ai]` | Follow plain-English cases in a browser (start apps/runner to work the queue) |
| `trace suites KEY` | The project's test suites, with their latest runs |
| `trace suite-run KEY SUITE [--environment NAME] [--name N] [--dry-run] [--wait] [--timeout 30m]` | Run a suite; with --wait, exits with 1 unless every test passed, so a pipeline can stop on it |
| `trace apps` | The app marketplace, with what this workspace has installed |
| `trace app-install APP --url URL [--name N] [--event E...] [--project KEY...]` | Send events to Slack, Teams, Discord, Google Chat, Mattermost or a webhook |
| `trace app-installs [APP] \| app-test ID \| app-deliveries ID \| app-remove ID` | What is installed, a test message, what was sent, and remove |
| `trace rules \| rule-templates` | Automation rules, and the ready-made ones |
| `trace rule-save --file RULE.json [--id ID]` | Create a rule (when, if, then) or replace one |
| `trace rule-on ID \| rule-off ID \| rule-runs ID \| rule-remove ID` | Turn a rule on or off, see what it did, or remove it |
| `trace rule-run ID [--ref ITEM_REF]` | Run a rule now (a schedule checks its query) |
| `trace triage RUN_REF [--ai]` | Group failures by likely cause (--ai: your model reviews them) |
| `trace triage-show RUN_REF` | The groups from the last triage |
| `trace file-group RUN_REF GROUP_ID [--title T] [--severity S]` | File a group as a bug or task |
| `trace code ITEM_REF [--ai]` | What the item's linked commits and PRs changed, risks, tests to run |
| `trace commits KEY [--ai]` | Pushed commits that name no item, with suggested items (--ai: your model suggests too; nothing is linked until you say) |
| `trace link-commit COMMIT_ID ITEM_REF \| ignore-commit COMMIT_ID` | Link a commit to an item, or take it off the list |
| `trace picks KEY [FILE]... [--commit SHA] [--limit N] [--keys] [--run NAME]` | Tests to run for a change; files from args or stdin (git diff --name-only main \| trace picks WEB --keys) |
| `trace upload KEY REPORT.xml\|FOLDER\|"PATTERN"... [--name N] [--commit SHA] [--release ID] [--items REF,REF] [--root DIR]` | CI results: a report, a folder of them, or a pattern in quotes, as one run. In CI the run's name and commit come from GitHub Actions, GitLab, Bitbucket, CircleCI or Jenkins. --items maps the tests to those stories or epics |
| `trace tools [TOOL] [--key KEY]` | The steps to send a tool's results: playwright, cypress, webdriverio, selenium, appium, junit, pytest, cucumber, robot |

### Import (admins; re-running skips what was already imported)

| Command | Does |
| --- | --- |
| `trace import jira\|testrail KEY EXPORT.csv [--dry-run]` | Import a file; --dry-run only says what would happen |
| `trace jira` | The workspace's Jira Cloud connection |
| `trace jira-connect SITE EMAIL` | Connect Jira Cloud; the API token comes from stdin |
| `trace jira-pull KEY [--jql Q] [--limit N] [--dry-run]` | Import straight from Jira (default JQL: project = KEY) |
| `trace jira-sync KEY [--jql Q] [--wait]` | Copy every matching issue in the background; resumes if stopped; run again to add new issues and update changed ones |
| `trace jira-sync-status KEY \| jira-sync-stop KEY` | How far the copy is, or stop it |
| `trace confluence-spaces KEY` | Confluence spaces the Jira connection can see |
| `trace confluence-sync KEY [SPACE...] [--all] [--manual] [--wait]` | Copy whole spaces into KEY's Wiki: pages, tree, files and comments; with no space, sync the linked ones again (only what changed). Linked spaces sync every hour unless --manual |
| `trace confluence-status KEY \| confluence-stop KEY SPACE` | How far the copy is, or stop keeping a space in step |
| `trace testrail` | The workspace's TestRail connection |
| `trace testrail-connect SITE EMAIL` | Connect TestRail; the API key comes from stdin |
| `trace testrail-projects` | TestRail projects and suites, to pick one to pull |
| `trace testrail-pull KEY --project N [--suite N] [--dry-run]` | Test cases, with steps and sections |
| `trace testrail-runs KEY --project N [--suite N] [--days N] [--limit N] [--dry-run]` | Runs and their latest results; pull the cases first |

### Search and dashboards

| Command | Does |
| --- | --- |
| `trace search 'QUERY' [--limit N]` | TQL, such as: type = bug AND status != done ORDER BY priority DESC |
| `trace dashboard KEY` | The project dashboard numbers |

### AI (your workspace's own Claude key; a person accepts every draft)

| Command | Does |
| --- | --- |
| `trace ai` | Show AI settings |
| `trace ai-key [--model M] < key.txt` | Set the key (read from stdin) or model; admins only |
| `trace draft REF` | Draft test cases for a story |
| `trace drafts REF [--status pending\|accepted\|rejected\|all]` | An item's AI drafts |
| `trace accept DRAFT_ID [--title T] [--precondition TEXT]` | Make a draft a test case, with your changes |
| `trace reject DRAFT_ID` | Turn a draft down |

### Agents

| Command | Does |
| --- | --- |
| `trace mcp` | Run the MCP server on stdin and stdout |

## MCP tools

44 tools. A name ending in `?` is optional.

| Tool | Does | Takes |
| --- | --- | --- |
| `whoami` | Your account, how your changes are attributed, and your workspaces. |  |
| `list_members` | People in the workspace, with the ids used for assignees. |  |
| `list_projects` | Projects in the workspace. |  |
| `get_project` | A project with its releases and sprints. | `key` |
| `get_workflow` | A project's own statuses in board order, each with its stage (backlog, todo, in_progress, in_review, done). Move an item with update_item state. | `key` |
| `get_issue_types` | A project's issue types in order, each based on epic, story, task or bug. Items of a subtask type need a parent (parentRef). get_item lists an item's subtasks. | `key` |
| `list_boards` | A project's boards, as in Jira: each has a filter (TQL inside the project) and columns, each holding one or more statuses. Statuses in no column (unmapped) stay off that board. | `key` |
| `get_board` | One board by name, with its columns and the refs its filter lets in (null means all of the project's work). An item shows in the column holding its status. | `key`, `board` |
| `get_roadmap` | Epics and releases on one timeline for one or more projects (a portfolio). Each epic has start and end days (set on it, or borrowed from its release and sprints: see startFrom and endFrom), progress, open bugs and health: done, late, at_risk, on_track or unscheduled. Done epics are left out unless completed keeps them. Set an epic's dates with update_item startDate and dueDate. | `keys?`, `completed?` |
| `list_components` | A project's components (the parts of the product, such as Payments), with their leads and how many open items each has. | `key` |
| `list_items` | Work items in a project, optionally filtered. | `key`, `status?`, `state?`, `component?`, `type?`, `issueType?`, `claimed?` |
| `search_items` | Find work items across the workspace with a TQL query, like Jira's JQL. | `query`, `limit?` |
| `get_item` | One work item with its acceptance criteria, test coverage and history. | `ref` |
| `create_item` | Create a work item. Give stories acceptance criteria. | `key`, `type?`, `issueType?`, `title`, `description?`, `status?`, `state?`, `priority?`, `severity?`, `parentRef?`, `releaseId?`, `sprintId?`, `assigneeId?`, `criteria?`, `components?` |
| `update_item` | Change a work item: title, description, status, issue type, priority, severity, assignee or components. | `ref`, `title?`, `description?`, `status?`, `state?`, `issueType?`, `priority?`, `severity?`, `assigneeId?`, `startDate?`, `dueDate?`, `components?` |
| `claim_item` | Claim a work item so no other agent or person takes it. Fails if someone else holds it. | `ref` |
| `release_item` | Release your claim on a work item. | `ref` |
| `next_item` | The highest-priority unclaimed item in To do, optionally claiming it. | `key`, `type?`, `claim?` |
| `add_criterion` | Add an acceptance criterion to a work item. | `ref`, `text` |
| `get_case` | One test case with the stories it covers. | `ref` |
| `create_case` | Create a test case with steps. | `key`, `title`, `preconditions?`, `steps?`, `automationKey?`, `tags?`, `feature?`, `itemRefs?` |
| `link_coverage` | Mark that a test case covers an acceptance criterion. | `criterionId`, `caseRef` |
| `start_run` | Start a manual test run, TestRail style: from a list of cases, every case, one feature folder, a story or epic (an epic includes its stories), or everything covering a sprint or release. | `key`, `name`, `caseRefs?`, `scope?`, `feature?`, `itemRef?`, `releaseId?`, `sprintId?` |
| `get_run` | A test run with every result and a summary. | `ref` |
| `record_result` | Record the result of one test case in a run. | `runRef`, `caseRef`, `status`, `message?`, `durationMs?` |
| `file_bug` | File a bug from a failed result, prefilled with steps and linked to the story. | `runRef`, `caseRef`, `severity?`, `title?` |
| `start_browser_run` | Runs test cases written in plain English in a real browser, through a Trace runner. Steps use phrases such as: Go to "/login"; Type "ann@example.com" into "Email"; Click "Sign in"; See "Welcome back"; URL contains "/menu". Unclear steps go to the team's model; a case with a step nobody can read is blocked, not guessed. Use dryRun first to see how each step reads; results arrive on the run (get_run) as the runner reports. | `key`, `baseUrl`, `name?`, `tag?`, `caseRefs?`, `dryRun?` |
| `list_suites` | The project's test suites, such as Smoke or Regression, with their tags, environments and latest runs. | `key` |
| `run_suite` | Runs a test suite, browser and API tests alike, through a Trace runner. Results arrive on the run (get_run) as the runner reports; triage_run groups the failures. | `key`, `suite`, `environment?`, `name?`, `dryRun?` |
| `list_runs` | Test runs in a project, newest first, with pass and fail counts. | `key` |
| `triage_run` | Group a run's failures by likely cause (product bug, test bug, environment, flaky) with a draft bug for each group. | `runRef`, `useAi?` |
| `file_triage_group` | File one triage group: a bug for a product bug, a task otherwise. Each group can be filed once. | `runRef`, `group`, `title?`, `severity?` |
| `list_cases` | Test cases with their feature folder and the stories or epics they are mapped to. | `key`, `feature?` |
| `map_case` | Map a test case to the story or epic it tests, so the item shows the case and its latest result. | `caseRef`, `itemRef` |
| `item_tests` | A story's, epic's or task's test cases with their latest result (manual, CI pipeline, TestRail or browser), failing first. An epic includes its stories' tests. | `ref` |
| `code_summary` | Summarise the GitHub commits and pull requests linked to a work item: what changed, risks with the files they rest on, tests to run, and (with useAi) how the code lines up with the acceptance criteria and which tests to add. | `ref`, `useAi?` |
| `list_unlinked_commits` | Commits pushed to GitHub that name no work item, each with the items it most likely belongs to and why. Check the reasons before linking. | `key`, `useAi?` |
| `link_commit` | Link an unlinked commit to a work item, so it shows on that item with its other GitHub links. | `id`, `ref` |
| `pick_tests` | Rank the tests most likely to catch a regression in a change, from changed files and past failures, with reasons. | `key`, `files`, `commit?`, `limit?` |
| `coverage_gaps` | Acceptance criteria with no test, stories with no criteria, recently changed code no test relates to, and tests not run for 30 days. | `key`, `releaseId?` |
| `release_brief` | Write a go or no-go brief for a release: verdict, risks with evidence, what must be fixed, and what to do next. | `releaseId`, `useAi?` |
| `list_dashboards` | Custom dashboards you can open: your own and the ones shared with the workspace. |  |
| `get_dashboard` | A custom dashboard with live data for every widget: counts, breakdowns, open-over-time trends, lists, test runs and release readiness. | `id` |
| `release_readiness` | A release's readiness score, go or no-go verdict, and the reasons. | `releaseId` |
