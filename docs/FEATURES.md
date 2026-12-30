# Features

Everything Trace does today, in detail, grouped by area. For how to use each one, with
pictures, see the [guide](guide/README.md).

## Your own work

- **Light and dark:** each person picks Light, Dark or Device from the menu under their picture.
- **Nine languages:** English, German, French, Spanish, Italian, Polish, Chinese (Simplified), Japanese and Korean. Each
  person picks their own, and what the team writes stays as written. Notifications, emails and AI answers are in English.
- **Works offline:** the open project is kept on the device, so tickets, boards, the backlog, wiki pages and test runs open
  without a connection. Create, change, comment, attach, log work, record results and edit pages as usual; it is sent when you are
  back, once each and in order. When a teammate changed the same field, you choose. [How it works](guide/offline.md)
- **A whole Trace on your Mac:** the [Mac app](MAC-APP.md) needs no Docker and no internet. [Copy a project](guide/copy-a-project.md) to the
  team's Trace when it is ready, and again to bring it up to date. [Offline and online](guide/offline-and-online.md) shows both ends
- **For you, the page everyone lands on:** as in Jira, signing in opens your own page across every
  project, with your work items in four tabs: Worked on (what you
  created, edited or moved in the last 90 days, grouped by today, yesterday, the last week and month),
  Viewed, Assigned to me (open work only) and Starred. Each row shows the item's status and the people who
  worked on it. Star an item from its panel or its row. Anyone can make one of their dashboards their
  start page instead ("Make it my start page" on the dashboard, or the Start page picker on For you);
  the Trace logo and "For you" in the top bar always lead back.
- **My work, so nothing slips:** a page under Work (top bar, sidebar and Ctrl K) that lists every item
  you're the assignee, QA assignee or reporter of, across projects, with a chip for each of your roles.
  Items are grouped by due date: Overdue (marked red, "3 days overdue"), Due today, Due soon (the next 7
  days), Later and No due date (with the sprint's end, when it has one). Tiles at the top count each
  group and filter to it; tabs narrow it to Assigned to me, QA assigned to me or Reported by me, and a
  red badge beside "My work" counts what is overdue (orange for due today). Every item has a reporter
  (whoever created it, or a Jira issue's reporter when they're a member) and can have a QA assignee,
  both set in the item panel and the Create dialog; search with `reporter = me` and `qa = me`.
- **Notifications nobody misses:** everyone on an item (its assignee, QA assignee and reporter, and
  anyone who starred it) hears about every change to it: being assigned or taken off it, a new status,
  priority, due date, link, criterion, commit or Jira sync, a bug filed against their story. When an
  open item's due date passes, each of them is told it is overdue, once per due date, at midnight in
  their own time zone (the browser's). The bell in the top bar counts what is unread and opens the
  newest; the Notifications page keeps them all, by day, with read and unread and "Mark all as read".
  Nobody is told about their own change, or about a project they can't see. Delivery doesn't depend
  on anything being up at the moment of the change: each change is queued in Postgres in the same
  transaction that saves it, and the Go notifier writes each person's inbox and clears the queue
  row in one transaction, so a notifier or broker that was down catches up when it's back, and a
  change is never told twice. Live pushes go to `trace/{workspace}/users/{user}/notifications`
  (the bell also rereads the inbox every minute and when the tab comes back). With `SMTP_URL` set,
  notifications are emailed too, each person can turn that off, and an email that doesn't go out is
  tried again after 1, 5 and 30 minutes, 2, 6 and 24 hours; the inbox shows which are still retrying.
- **History:** every change records the actor (a person or an agent such as `agent:claude`), and **Undo** sets
  one back, by the same rules and permissions as an edit.

## Planning: backlog, sprints and boards

- **The ticket page, as in Jira:** the work on the left and its fields on the right, as a side panel, two
  columns or the full page. Write the description in the same visual editor as the Wiki, with pasted pictures;
  tick its boxes in place. **Activity** has comments (replies, `@` mentions, reactions, edit, delete),
  history with old and new values, and a work log, newest or oldest first; press `M` to comment.
  **Attachments** sort into images, documents and videos, and take files dropped anywhere on the ticket.
  Subtasks sit in a table with a progress bar and a status, priority and person changed in place. Pin the
  fields you use most (only you see your pins), watch a ticket to hear about it, copy its link, or clone
  it. Track time with an original estimate and logged work. Custom fields can also be dates and people,
  and Project settings > Fields & checklists adds the delivery fields teams keep in Jira (PM Owner, UAT Assignee, Feature Flag
  and more) in one click. With your workspace's Claude key, AI can suggest a reply, write a status
  update, summarise the comments and improve the description; nothing is saved until you do.
- **Planning:** projects with keys (`WEB`), work items with stable ids (`WEB-12`): epics,
  stories, tasks, bugs; statuses, priorities, assignees, sprints, releases, parent links.
- **Backlog and sprints, as a Jira scrum team runs them:** the Backlog page lists the active sprint,
  the planned sprints and the ranked backlog, newest first. As in Jira, each sprint is one row (dates,
  work item count, to do / in progress / done points, its action and a "⋯" menu) that folds away, and
  the page remembers what you folded. Quick filters above it narrow every sprint and the backlog at
  once: click assignee faces, or pick versions, epics, types and labels. Drag to rank (the order is the product owner's
  call and the board follows it), drag into a sprint to plan it, and size each item with story points (0 to 40, or
  any value up to 999). Each sprint header shows its items, points, a to do / in progress / done split
  and how its points compare with the team's velocity (points completed per sprint, averaged over the
  last three). "Start sprint" takes a goal and dates (today and the length it was planned with, or 1 to
  4 weeks), keeps what the sprint holds as its commitment, and allows one running sprint at a time.
  The board shows only the running sprint (a project with no sprints shows open work and work done in
  the last two weeks), with the sprint's goal, days left and points done. Both pages load only what
  they show: the backlog comes 100 items at a time with "Show more", and its filter searches the whole
  backlog on the server, so a 28,000-item project opens in about a third of a second. "Complete sprint" leaves done work in
  the sprint, moves everything else (with its subtasks) to the next sprint, a new one or the backlog,
  and keeps a report: committed, completed, carried on and added after the start. Starting and
  completing sprints needs "Manage releases and sprints"; ranking needs "Edit work items".
- **Sprint reports for each team:** set up teams by person, QA assignee or filter, and every sprint gets a report by itself:
  velocity, a capacity table (carried over, planned, production bugs, unplanned, remaining), what the last sprint finished and
  left, the plan, the load on each person and highlights. It follows the tickets until the sprint closes, then is kept as it
  was. Sections, columns, targets and what counts as a production bug can be changed. Copy it into Confluence as tables, or
  print it. See [the guide](guide/sprints.md#a-report-for-each-team-every-sprint).
- **Issue types and subtasks:** each project has its own issue types, such as QA Subtask, Dev
  Subtask or Customer Ask, as in Jira. Each type is based on Epic, Story, Task or Bug, which
  readiness, AI test drafts and agents use. Subtask types sit under a story or task: its panel
  lists them with a progress bar and can add one, and board cards show "1/3" done. The board
  hides subtasks unless you tick "Show subtasks". Search with `issuetype = "QA Subtask"` or
  `subtask = true`, and chart dashboards by issue type.
- **Hierarchy, issue links and the bug lifecycle:** as in Jira, an epic sits at the top, stories,
  tasks and bugs go under an epic, and subtasks (QA Subtask, Dev Subtask) go under a story, task or bug;
  a bug may also sit under the story it was found in. Link any two items, across projects too: blocks /
  is blocked by, relates to, duplicates, clones, causes / is caused by, and was found in / has bug.
  A story's panel lists the bugs found in it with their severity and status; an epic's lists its child
  work items with subtasks done and bugs still open. Search with `epic = WEB-1`, `parent = WEB-2`,
  `linked = WEB-4` and `openbugs = true`. Bugs filed from a failed test or a triage group go under the
  story; a test or environment task from triage is linked to it instead.
- **Components:** each project lists the parts of its product (Payments, Accounts, Reports), as in
  Jira, and an item can be in several. A component can have a lead, who gets new items in it that
  nobody was assigned. Filter the board by a component, chart dashboards by component, and
  search with `component = Payments`. Removing a component can move its items to another.
- **Several boards per project:** like Jira, each board has a name, a filter (a search inside
  the project, such as `component = Payments` or `type = bug OR subtask = true`) and its own
  columns, each holding one or more statuses. A QA board can show only "Ready for QA" and "Ready
  for UAT" under one Testing column, while the team board keeps one column per status. Dropping a
  card on a column moves it to that column's first status. Pick a board from the board page;
  admins add and change boards in Board settings.
- **Rows on the board (swimlanes):** by assignee, epic or priority. Dragging a card to another row changes that
  field, and its status too when the column differs.
- **WIP limits, sprint-done statuses and kanban:** a board column can have a WIP limit and the
  board warns when a person holds more than the project's per-person limit. A project can count
  statuses such as UAT Complete as finished for the sprint. A board can be kanban (open work, no
  sprint). An issue type can sit above epics (Initiative). The Flow report shows time in each
  status and items that came back (a second pass through review after Fix Required).

- **Scrum, as the Scrum Guide describes it:** the parts of Scrum a Jira-style board leaves out.
  - *Product Goal:* the one objective the backlog works toward, shown above the backlog and in sprint
    planning. The product owner (anyone with "Manage releases and sprints") sets it, rewords it and
    marks it achieved or abandoned, with a note, before setting the next one; earlier goals stay as
    history, each with the sprints started toward it.
  - *Backlog refinement:* a backlog item is ready to plan once it has story points and a description,
    and a story has acceptance criteria. Rows that aren't say "Needs refinement" (hover for what's
    missing), the backlog counts them, the "Needs refinement" filter lists them, and "Start sprint"
    warns when the sprint holds any.
  - *Sprint Review:* completing a sprint asks whether its Sprint Goal was met (met, partly, not met,
    suggested from the work done) and what stakeholders said; both are kept with the sprint report.
  - *Sprint Retrospective:* right after, or later from Past sprints, the team writes what went well,
    what to improve and the improvements it commits to. Each improvement becomes a task labelled
    `retro-action` in the next sprint (or the backlog), and the next "Start sprint" lists the ones
    still open.
  - *Past sprints:* at the foot of the backlog, each completed sprint's goal and verdict, points done,
    review notes, retrospective and whether its improvements got done, with how often the Sprint
    Goal was met.

## Workflows

- **Custom workflows:** each project names its own statuses (Spec review, Ready for QA, UAT,
  In prod) in board order, edited in Project settings. Each status sits in one of five stages
  (backlog, to do, in progress, in review, done), which readiness, dashboards and agents use, so
  a team's workflow never breaks them. The board shows one column per status; removing a status
  that has items asks where they go. Search with `state = "Ready for QA"`; `status` is the stage.
- **Workflow transitions:** like a Jira workflow, a project can enforce which status may move to
  which (a from/to grid with "step by step" and "allow every move"), who may move items into a status
  (project roles), and what must be true first: someone assigned, subtasks done, no open bug found in
  it, every criterion tested, or its tests passed. The item panel offers only the moves you can make
  and says why the others are blocked; the board, CLI, agents and automation get the same answer.
  Off by default. A move can also be limited to some issue types, to items with a label (such as
  `Internal`, to skip UAT) or to some roles, and entering a status can ask for a note saying why,
  a link of a kind ("is blocked by"), fields filled in (resolution, release, a custom field) or
  checklists ticked. "All its subtasks are done" can count only some subtask types and skip
  titles such as `[PROD]`.
- **Per-type statuses and side statuses:** a status can be used by some issue types only (Resolved
  for bug subtasks, Backlog for parents), and a side status (Blocked, Abandoned) can be entered
  from anywhere and goes back to where the item came from.
- **Create window like Jira's:** each issue type has its own form, with its order, required fields,
  starting values and a folded "More fields" part. The description takes formatting, pasted pictures and
  `/` blocks; files, links to other items and "Create another" are in the same window. Project settings >
  Fields & checklists changes the form, or copies the create screens of a connected Jira project with
  their custom fields and choices. Required fields are asked for in the window only, not by the one-line
  add boxes, automation, imports or the API.
- **Resolution, custom fields and checklists:** done work carries a resolution (Done, Duplicate,
  Won't Fix, Obsolete, Cannot Reproduce, editable per project). Custom fields (text, paragraph, number,
  pick list, several choices, link, date, person) show on chosen issue types and are searchable as `"QA Task Type" = Regression`.
  Checklists such as a Definition of Ready or Done are ticked on the item and can gate a status.

## Releases, roadmaps and readiness

- **Releases, as Jira lists them:** the Releases page is a table of release, status, driver,
  progress (done, in progress and to do), start date, release date and description, grouped
  into Unreleased, Released and Archived, newest first, with search and a status filter.
  People who manage releases create and edit them there, and release, unrelease, archive or
  restore one from its row. A Jira sync brings in each Jira version's dates, driver,
  description, released and archived state and Jira's order. A driver who isn't a member yet shows
  by their Jira name.
- **A release's own page, laid out as Jira's:** its work items with type, priority, status, assignee
  and linked code, searched and filtered by epic, status category and assignee, sorted by six fields,
  and added or removed in place. A section with a name and text of your own, related work (designs,
  notes, dashboards) with its own progress, and a History tab. The side shows stage, status, dates,
  driver, contributors and description, all edited in place, and folds away. Progress counts done, in
  progress and to do by the category Jira gives each status, brought in with each sync. "Summarize
  release" writes where it stands with your model, or from the numbers without a key. "Release notes"
  groups finished work into New, Fixed and Other changes, to copy or keep as a Wiki page. "Release"
  asks for the date and can move unfinished work to another release. Each release has its own address.
- **Release approvers:** ask people to approve a release; each approves or declines for themselves
  with a note, and an agent can't answer for its owner. Being asked, and the answer to whoever asked
  and the driver, arrive as notifications.
- **Roadmaps and portfolios, laid out like Jira's timeline:** epics down the left, each with a done,
  in progress and to do bar, and a calendar that shows about six months at a time and scrolls both
  ways, with the header and the list of work held in place. Switch to weeks or quarters, or jump back
  to today. Sprints and releases sit above the epics. Open an epic to see its child items with their
  status and sprint, and add epics or child items in place. Drag a bar to move an epic, or drag its
  ends to change its start and due dates. An epic uses its own dates, or borrows them from its release
  and the sprints of its stories (shown striped). Bars fill as work gets done and read late, at risk
  (due within two weeks and under 70% done, or with open bugs), on track, done or no end date. "Blocks"
  links between epics show as arrows, red when the order doesn't fit. Done epics are hidden by
  default; show those done in the last 1, 3 or 6 months, or all of them. Filter by text, status and
  assignee, or pick several projects for a portfolio view. Jira due dates come across with copied issues.
- **Release readiness:** score = 40% criteria coverage + 40% pass rate + 20% defect health;
  any open critical bug, or a score under 80, is a no-go. Reasons are listed.
- **Coverage gaps and the release brief:** a release's Readiness tab lists acceptance criteria with no test
  (with "Draft tests with AI" beside each story), stories with no criteria, folders whose code
  changed in the last 30 days with no related test, and tests not run in 30 days. "Write brief"
  turns readiness, open bugs, failing tests (split by their triage cause), flaky tests and gaps into
  a go or no-go brief you can copy as Markdown. "Write with AI" lets your model write the
  explanation, but the verdict and score always come from the readiness rules.

## Project plan, registers and budget

- **The PMBOK Guide's 40 processes** (8th edition, seven domains, five focus areas), each with its state in this project, what
  Trace found and what to do next. Rules read it from the project's own tickets, pages, tests and registers; nobody ticks a box.
  Filter by Work, Wiki or Test Management. A process can be marked not needed or done elsewhere, with a reason.
- **Registers** for risks (scored out of 25, on a map), change requests, stakeholders, suppliers, decisions, assumptions and
  lessons. An entry has an owner, a review date and the tickets that carry it out; a risk also shows how that work tests.
- **Change control:** a person with Manage the project plan approves or rejects a change with a reason. The answer can't be
  edited, and an approved cost joins the budget. Agents can't decide.
- **Budget and earned value:** planned and recorded costs, logged hours at an hourly rate, the cost and schedule index and a
  forecast, with a verdict and its reasons. Only people with Manage the project plan can read it.
- **Baselines** keep the agreed scope, dates and budget, and show what was added, removed or moved since.
- **Seven plan pages** (charter, management plan, scope statement, quality plan, communications plan, status report, closing
  report) written into the Wiki from the project's data, with live tables.
- **Draft with AI** proposes the missing work, pages and tests at once. A person accepts or dismisses each one.

## Wiki

- **Wiki, a Confluence-style space in every project, wired into the work:** pages nest in a tree you
  reorder and nest by dragging. Pages are written in a visual editor (Tiptap): "/" opens a block menu
  (headings, checklists, tables, coloured panels, live lists, release readiness, code), `[[` links a
  page, `@` mentions a work item, selected text gets a formatting bar, tables get row and column tools,
  and any block can be dragged to a new place. Pages are still stored as Markdown, and a Markdown button
  switches to the source with a live preview. People who open a page in the editor at the same time edit
  it together, live: each sees the others' changes as they type, their named cursors and who is here, and
  the title and icon change for all. The shared draft is kept on the server (nothing is lost when everyone
  leaves), and Save still makes a version for everyone. It runs in the API itself, on `/v1/collab`
  (Hocuspocus and Yjs), so it needs no other service; keep one API replica while people edit together.
  Mention `SHOP-12` or `SHOP-TC-4` and it shows as a chip with the item's status or the case's latest
  result, always current; `[[Page title]]` links pages, and each page lists the work it names and the
  pages connected to it both ways. A ```` ```tql ```` block lists the items a search finds now, and a
  ```` ```release ```` block shows a release's readiness score and verdict now, so release notes and test
  plans fill themselves in. Write a checklist and "Create work items" turns the unchecked lines into
  stories, tasks or bugs (under an epic if you like) and writes each new key into its line. A page warns
  when the work it describes has moved on since it was last checked, and a verified page asks to be
  checked again after 90 days. Every save is a version with a line diff and one-click restore; two people
  saving at once never overwrite each other silently, and unsaved edits survive a closed tab. Comment on
  the page or on a passage you select, and resolve comments. Eight templates (requirements, test plan,
  release notes, meeting notes, retrospective, decision record, runbook, blank), full-text search with
  highlights, Markdown export, and import from Confluence over the Jira connection, keeping headings,
  lists, tables, panels and code, and the page's structure as Confluence's editor had it: expands,
  columns, merged and coloured table cells, status lozenges, dates, mentions and colours. An item's panel lists the pages about it. Reading and commenting need
  "Browse project"; writing needs "Edit work items". Try it with `scripts/seed-docs.sh` after
  `scripts/seed-demo.sh`.
- **Whole Confluence spaces, kept in step:** a project admin picks spaces (or all of them) under
  Wiki → Confluence → Sync whole spaces, and every page and blog post comes in with Confluence's page
  tree (folders included, blog posts under a "Blog posts" page), pictures shown in place, files listed
  and downloadable, and footer and inline comments with their replies, resolved ones resolved. Links
  between pages become live page links and Jira macros become live item chips. Each space syncs in the
  background with progress; after the first copy a run re-reads only the page list and copies pages
  whose Confluence version moved on and pages with new comments or files, so a large space stays cheap.
  Linked spaces sync again every hour (`TRACE_CONFLUENCE_SYNC_MINUTES`, 0 to turn it off). A page that
  changed in Trace and in Confluence takes Confluence's version and keeps the Trace edit in its history;
  a page deleted in Confluence stays, marked. Files over 25 MB (`TRACE_DOCS_MAX_FILE_MB`) stay in
  Confluence and are linked. A run copies 4 pages at once (`TRACE_CONFLUENCE_WORKERS`), and a disk
  guard links new files instead of copying them when free disk runs low (`TRACE_DOCS_MIN_FREE_GB`,
  `TRACE_DOCS_MAX_DB_GB`); they come in on a later sync. A project holds up to 20,000 pages. From the CLI: `trace confluence-sync KEY ACME --wait`.

## Test Management

- **Acceptance criteria → test coverage:** each criterion on a story links to the test
  cases that cover it.
- **Test Management, TestRail style:** test cases with steps, expected results and
  preconditions (`WEB-TC-4`) live in feature folders ("Checkout > Payments", like TestRail
  sections; TestRail imports keep theirs). QA maps each case to the story or epic it tests;
  an epic includes its stories' cases. "Add test run" takes every case, one feature, a story or
  epic, or a sprint or release (`WEB-RUN-2`). In a run, each test gets Passed, Blocked, Retest,
  Failed or Untested, with a comment and elapsed time; every result is kept, the run shows its
  progress by status, a failed test files a bug in one click, and a closed run can't change.
  No AI is involved: runs are manual or come from automation.
- **Shared steps and test data:** steps such as signing in are written once and used in many cases; changing them
  changes every case. A case can list rows of values for `{card}`-style names in its steps; it then repeats for
  each row, by hand with a result per row, or in the browser runner.
- **Writing test cases, TestRail and Zephyr style:** a case has a template (separate steps, or one
  block of steps and one expected result), a type (functional, regression, smoke, security and the
  rest of TestRail's types), a priority, an estimate ("1h 15m"), an objective and preconditions, and
  each step has its action, test data and expected result. A case can't be saved without steps and
  an expected result. Project settings > Test case rules can also ask for an expected result on every
  step, a story, epic or criterion for every case, and a review: cases go Draft, In review, Approved,
  someone other than the author approves (with the "Approve test cases" permission), a reviewer can
  send a case back with a note, changing an approved case's steps sends it back to Draft, and runs can
  take approved cases only. A case whose expected result can't fail ("works", "an error is shown")
  can't go for review. Deprecated cases stay in reports but leave new runs.
- **Test Management as its own area:** switch between Work and Test Management in the top
  bar. Test Management has its own navigation, as TestRail and Zephyr do: an Overview (results
  over the last 14 days, open runs, milestones, recent activity), Todo (the tests assigned to
  each person that still need a result), Milestones (your releases, with the runs that test
  them and their combined progress), Test runs & results (open and completed), Test cases, and
  Reports (status by feature, ticket coverage, Zephyr-style traceability from ticket to tests
  to bugs, and defects found by testing). Tests in a run can be assigned to a person when the
  run is added or later.
- **The rest of TestRail:** what TestRail teams use every day, in the same places.
  - *Test plans* ("Add test plan", `WEB-PLAN-1`) start several runs together, each with its own cases and tester (one per
    platform, area or person), show their combined progress, take more runs later, and close as one.
  - *Runs* can be edited (name, description, milestone), rerun (every test, or only those not passed, keeping the plan,
    milestone and assignees), and exported as CSV. Pick tests to add one result to all of them, assign them, or remove them.
    The run header has TestRail's pie.
    Tests sit in their folders with progress, can be searched and filtered by tester, and take a result with one key.
  - *Test first* orders a run by what is likeliest to fail, with the reasons, by fixed rules and without AI.
  - *Activity, Progress and Defects* on a run and on a whole milestone: results per day, tests left per day, the expected
    end from the team's own pace, the work left from how long the tests took before, and the bugs they found.
  - *Release report* for a milestone or chosen runs: print it, save it with its numbers, keep it private or share it.
    More reports: cases that fail most, bugs found, and tester workload.
  - *Your own result statuses* (Project settings > Result statuses), such as Flaky, Expected failure, Passed with errors, N/A
    and Incomplete. Each counts as a built-in status, so pass rates, readiness and dashboards keep working.
  - *Test cases*: pick cases to move or copy them to a section, change their type or priority, or delete them. Deleted cases
    leave the repository, new runs, coverage and reports, keep their past results, and can be restored from "Show deleted".
    A case's page has Tests & results (every run it was in), Defects (bugs filed from it), History, and previous and next arrows.
    The repository exports as CSV with steps and expected results.
  - *Reports*: Comparison for cases (each case across runs you pick, with regressions and fixes marked), Property distribution
    (cases by type, priority, review status, section and automation; tests by tester; your statuses) and Activity summary
    (cases written and changed and results recorded, per day and per person).
- **QA practice in Test Management:** test design rules that decide, with no model involved.
  - *Case review* checks every case: no steps, no expected result, results that can't fail
    ("works as expected"), results that allow two outcomes ("either an error or a refund"),
    "is shown" with nothing about what, and steps that change data with nothing saved checked.
    It pairs near-duplicate cases and lists the checks each criterion's wording owes: a limit
    needs a value below, at and above it; a role rule needs the screen and the API; a submit
    needs a double submit and a retry; a cut-off needs just before and just after.
  - *Test plans & sign-off* gives each milestone a plan (scope, approach, environments, entry and
    exit criteria, out of scope), a risk tier per story (high for roles, sign-in, personal data,
    approvals, stored data, urgent priority or an open critical bug; medium for limits, submits,
    cut-offs and jobs), the known gaps said plainly, and a sign-off checklist. A milestone stays a
    draft until one named person signs it off with a note on what they checked; unmet checklist
    items are kept with the sign-off, agents can't sign off, and a result recorded afterwards
    marks it "changed since sign-off".
  - *Exploratory sessions*: charters ("explore … with … to discover …") suggested from each
    story's risk (double submit, slow network, two people on one record, session expiry, limits,
    personal data, an open survey, and what the story leaves open), each with setup, ideas and a
    time box. A tester starts one, writes notes and finishes it. Sessions never count as coverage.
- **Tests on every ticket:** a story, epic or task shows its test cases with their latest
  result and where it came from (a manual run, a CI pipeline, TestRail or the browser runner),
  failing first. A pipeline names what it tests with `?items=WEB-3` on its JUnit upload (or
  `trace upload ... --items WEB-3`), or by putting `WEB-3` in a test's name, and its failures
  show on that ticket.
- **One-call defects:** file a bug from a failed result; steps, failure message, story link
  and release are filled in for you.
- **Plain-English browser runs:** write test steps the way people do ("Go to /login",
  "Type \"ann@example.com\" into \"Email\"", "Click \"Sign in\"", expected
  "See \"Welcome back\""), point a run at your app's address, and the open-source runner in
  `apps/runner` follows them in Chrome. Each step keeps its outcome, timing and a screenshot.
  With an AI key set, steps the runner can't read (such as "Sign in as Ann") are rewritten by
  your own model and shown as "Read by AI as"; anything still unclear blocks the case instead
  of guessing. Preview a plan before starting it.
- **Test automation:** group tests in suites by tag or by hand, run them on an environment with
  its own values and encrypted secrets, and schedule them by the hour, day, week or month in any
  time zone. A schedule pauses itself after 10 runs with nothing passing. API tests are plain
  English too ("Send POST /api/orders", "Status is 201"), with values carried between steps and
  cleanup that always runs. When a button was renamed the runner finds it again, and a person
  decides whether the test should follow.
- **Visual testing:** "Page looks like "Checkout"" compares a page with the picture a person approved,
  with parts that always change left out. A page that looks different fails its test and waits, side
  by side or with a slider, for someone to approve the new look or call it a bug. The comparing is
  done by pixelmatch inside your own runner, so no picture leaves your server.
- **Tests in your code:** choose one or more git projects on your own computer; Trace lists their Playwright, Vitest and Jest
  tests, runs the ones you tick, and shows Playwright tests with live screens, videos and the map, without a change to your code.
- **Test plan from your code:** the runner reads the pages, forms, rules and messages of a web app out of its code, and Trace plans
  tests by use case, each with a goal and steps that name the line they come from. Edit them, run them, and see files, pages
  and tests together on a map.
- **Test screens:** watch every test of a run at once, each on its own live screen, and play all their videos afterwards.
- **Test map:** watch a run live on a map of your app: a picture of every page the tests open, the lines between
  them, what was clicked and typed, where each test is now and the page where one failed.
- **Watch a run:** a video of each browser test, with its steps to jump to, starting at the failure.
- **Why it failed:** the likely cause of each failure from rules (no AI key), with the requests that failed
  and the errors the page wrote during that step. A run says what is newly failed, still failing and
  fixed since the time before. One button copies a prompt with all of it for a coding agent.
- **Explore an app:** a runner walks through every page of your app without pressing anything, and you watch
  the map grow. Each page is split into its parts, such as a menu, a form or a table, with the tests that are
  possible in each: works, turns down bad input, leads on, looks right. Flows over several pages are drawn on
  the pages before they run. It reports broken links, script errors and failed requests too. A person says what
  a page should show and accepts each test. Your own model can add journeys; any that name something the
  runner didn't see are left out.
- **Your tests are yours:** download a suite as a Playwright file, or run it from a pipeline with
  `trace suite-run WEB Smoke --wait`.
- **CI ingest (Go):** post JUnit XML from Playwright, Cypress, pytest, Jest, etc. Tests map
  to cases by automation key, and unknown tests become new cases tagged `automated`.
- **Test picks for a change:** give Trace the files a pull request changes and it ranks the tests
  most likely to catch a regression, each with its reasons: the test file itself changed, the file
  changed before together with a story the test covers (from GitHub push webhooks), the test failed
  after earlier changes to the file, or they share words. In CI, `trace picks WEB --keys` prints
  automation keys for your test runner's filter; `--run NAME` starts a run with the picks.

## AI, with your own key

- **AI test drafts (your own key):** each workspace adds its own Claude API key (admins only;
  stored encrypted with the server's `TRACE_SECRET_KEY`, never shown again). On any story, AI
  drafts test cases with steps from its acceptance criteria and lists questions the story
  leaves open. Drafts wait for a person: accepting one (with edits) creates the test case and
  links it to the criteria it covers. AI never creates, closes or changes anything on its own.
- **Generate test cases from requirements:** Test Management > Generate from requirements works the
  way qa_agent, a test design tool by the same author, does. Pick a ticket and Trace shows what it
  will read: the description and acceptance criteria, the parent epic, linked items, and the
  Confluence pages the ticket links to (its Jira web links or links in its description, read through
  the Jira connection and only from that site), plus any notes you paste. The model first writes down
  the requirement: criteria (the ticket's word for word, derived ones marked), business rules, what
  must never happen, open questions and assumptions. Then it drafts cases acceptance criteria first,
  each with a priority, the ids it traces to, where its expected result comes from and the risk it
  guards against. Fixed checks, not the model, give the verdict: a criterion with no case fails it,
  and a check that would pass whatever the app does, a two-outcome result or a high case with no risk
  is flagged on the case. Cases wait for a person, as drafts do.
- **Trace's own AI, measured:** Test Management > AI quality > Trace's own AI shows, for each AI feature, how much
  people kept as written, changed or turned down and why, with time, tokens and failures, and compares versions only
  when there are enough decisions. Rejecting a draft can say why; the next drafts in that project learn from it. Admins
  can set a monthly token limit. Recognised secrets, card numbers and email addresses are hidden from the model.
- **AI quality: testing an AI feature or agent:** Test Management > AI quality holds evaluations of
  an AI feature (an assistant, an agent, a RAG answerer) over many tries of each task. Import
  qa_agent's `qa-agent ai-eval metrics --out` file, or the tries
  themselves as JSON Lines and Trace measures them, with the same numbers either way (the unit tests
  check this against qa_agent's own output). It shows task success (the end state and the required
  values, as in τ-bench, not how the reply reads), pass@k and **pass^k** (every one of k tries
  succeeds: the gap between them is how often a customer sees the agent fail at something it can do),
  tool-call correctness and wrong arguments, business-rule compliance, hallucination rate (from your
  judge's claims, or a word-overlap estimate that says so), prompt-injection success and utility
  under attack (AgentDojo; read from tool calls and state, never from a model), unauthorized actions,
  failure recovery, consistency, latency, cost and mutation score, plus why tries failed and each
  task's results. Small multiples show the trend across evaluations. Each evaluation is held to the
  project's gate (administrators set the bars; new projects get defaults). **The gate never passes an
  evaluation by itself**: its best verdict is "awaiting approval", and someone with "Approve test
  cases" approves or rejects with a note. Approving one the gate blocked is recorded as an override,
  with its reason, and the audit log keeps every import, decision and gate change. Needs no AI key.
- **Failure triage:** on the Runs tab, one click groups a run's failures by their error and gives
  each group a likely cause (product bug, test bug, environment or flaky) from the message and the
  case's pass and fail history. You file one bug per problem instead of one per test; anything that
  is not a product bug is filed as a task. "Triage with AI" asks your workspace's model to review the
  groups and rewrite the drafts. Rules alone need no key.
- **AI on GitHub links:** links stay as they are, and each item's Code section can now
  summarise them: what the linked commits and pull requests changed, by area, how risky that
  looks (payments, sign-in, schema or deployment files, no test changes, criteria with no test,
  tests that failed after earlier changes) and which tests to run. "Summarise with AI" lets your
  model explain the change in plain words, check each acceptance criterion against it (addressed,
  unclear, not seen) and suggest tests to add; the risk level always comes from the rules, and the
  model sees commit messages and file names, not diffs. Commits that name no item show on the
  item they most likely belong to, under "commits that may belong here" in its Development panel
  (the branch names it, the files earlier commits on it changed, shared words, the author, or your
  model's pick from `trace commits --ai`), with a one-click Link. There is no separate commits page;
  `trace commits` lists them all. Nothing is linked until a person picks one; merge commits are skipped.

## Integrations

- **Move from Jira and TestRail:** upload a Jira "Export CSV (all fields)" file and a TestRail
  CSV export. A preview shows what will be created and anything that needs attention.
  - **From Jira:** epics, stories, tasks and bugs with status, priority, assignee, parent, fix
    version, sprint, components, labels and acceptance criteria. Jira's components become the
    project's components, Jira's issue types (QA Subtask, Customer Ask) join the project's issue
    types with their subtask flag, and Jira's own statuses join the project's
    workflow, each in the stage its name and category suggest ("IN PROD" and "Obsolete" in Done,
    "Ready for UAT" in In review), so the board shows the same columns as Jira. Name the Trace project with the Jira key
    (for example `WEB`) and issues keep their Jira numbers, so WEB-2857 stays WEB-2857.
  - **From TestRail:** cases with separated steps, preconditions, sections as tags, and their
    story references.

  - **Straight from Jira Cloud:** an admin connects once in Project settings with an Atlassian
    API token (checked with Jira, stored encrypted, never shown again), then pulls issues by JQL,
    with a preview first. Paging, sprints, rich-text descriptions, acceptance criteria and the
    original created and updated dates come across. `trace jira-pull KEY --jql '...'` does the
    same from the command line.
  - **A whole Jira project:** "Copy the whole project" (or `trace jira-sync KEY --wait`) copies
    every issue that matches, in batches in the background, with a progress bar. It resumes
    where it stopped, links children to parents whichever batch each arrives in, keeps
    Jira's components. A later run ("Sync changes") adds issues created since and updates the
    ones that changed in Jira since the last run: title, description, status, issue type,
    priority, severity, assignee, release, sprint, labels, components and parent. A field
    someone changed in Trace since the copy keeps the Trace value, and the run lists those
    issues; each item's history shows what a sync changed.
  - **Straight from TestRail:** connect with a TestRail API key, pick a project and every suite
    or one, preview, import. Steps, preconditions, sections, suites, type and priority come
    across, and re-pulling skips cases already brought in by the API or a CSV.
    TestRail Cloud is allowed; a TestRail Server needs its host in `TESTRAIL_EXTRA_HOSTS`.
  - **TestRail runs and results:** after the cases, pull runs (plain runs and the runs inside
    test plans) from the last 30, 90 or 365 days, or all time (newest 100 by default, up to
    1,000). Each test keeps its latest result, comment, time and how many results it had;
    retest stays Retest and custom statuses go by name. Milestones become releases,
    and a failed result that names a bug copied from Jira links to it. Pulling again updates
    runs still in progress. Results are not written back to TestRail, and attachments stay there.

  Re-running an import skips what is already there (a Jira import also updates issues that
  changed in Jira, as above), and every item keeps its old key in its history.
- **GitHub links, with Jira's Development panel:** add one webhook. Branches, commits and pull
  requests that mention `WEB-12` in a branch name, message or title show on that item, and so do
  the GitHub Actions builds and deployments that ran on them (found through the branch, or through
  a commit already linked to the item). Each item's Development panel sums them up as Jira does
  ("2 branches", "3 commits", "1 pull request MERGED", "2 builds 1 FAILING", "deployed to staging");
  click a line to see each one. "Create branch" suggests `WEB-12-short-title` and gives the git
  commands to copy, "Create commit" gives a message that starts with the key, and "Open in coding
  tool" copies the item's title, description and acceptance criteria as a prompt for Claude Code
  or any coding agent. Builds and deployments keep their latest state without filling the
  item's history. Each webhook delivery is checked against a per-workspace secret.
- **Connect a GitHub organization from Trace:** enter the organization (`acme`, or a link such as
  `github.com/orgs/acme`) with a token that has the organization permission "Webhooks: Read and
  write" (or the classic admin:org_hook scope; organization owners only), and one organization
  webhook covers every repository in it, including ones added later. Without that permission, Trace
  lists the organization's repositories the token can admin, latest pushed first, to connect
  several at once. A personal account gets the same list, since it has no organization webhooks.
  When the organization uses SAML single sign-on and the token isn't authorized for it yet, Trace
  says so and shows an "Authorize token for SSO" button with GitHub's own authorize link (from the
  `X-GitHub-SSO` header); a connected webhook whose token loses SSO access says the same.
  When the Trace address is on your own computer, the page says GitHub can't reach it and offers
  Trace's own secure tunnel (below), or the `ngrok http <port>` command for your own.
- **Trace's secure tunnel, for Trace on your own computer:** `docker compose --profile tunnel up -d`
  starts a Cloudflare quick tunnel (no account or setup) that gives Trace a public https address.
  It opens only the webhook addresses (`/v1/hooks/...`), never the app or its API. Project settings
  > Repositories reads the tunnel's address and fills it in, and a quick tunnel's address changes
  each time it restarts, so Trace moves every webhook it made to the new address by itself (every
  minute, and whenever the Repositories page opens).
- **Jira keys link too:** a branch, commit or pull request that names a Jira key (`PE-4210`)
  links to the item imported from that Jira issue, whatever key it has in Trace (`SHOP-4210`).
  Trace's own keys still work; when both could match, the Jira key wins, since that's what the
  team writes in Git.
- **Past work comes in:** connecting a repository or organization also reads the last 90 days of
  pull requests, all branches and the default branch's commits from GitHub, and links them as if
  the webhook had seen them (without filling item history with old news). "Bring in past work" on a
  connected repository runs it again; the row says how many it read and linked.
- **Connect a repository from Trace:** Project settings > Repositories. Paste the repository
  (`owner/name` or its link) and a GitHub token with "Webhooks: Read and write" on it, and Trace
  makes the webhook with every event above, pointed at your Trace address (`PUBLIC_URL`, or one you
  type, such as a tunnel). It reuses a webhook already pointing at Trace instead of adding a second.
  Each repository shows whether it works: its last delivery ("push, 3m ago"), or why not (GitHub
  can't reach the address, the secret is out of date, the webhook was deleted, the token expired).
  "Send test" asks GitHub for a ping, "Check again" puts back the secret and events, "Disconnect"
  removes the webhook. The token is stored encrypted, and making a new webhook secret updates every
  webhook Trace made. `TRACE_GITHUB_API_URL` points it at GitHub Enterprise Server. Setting the webhook
  up by hand still works.
- **Apps marketplace:** one page lists every integration: Slack, Microsoft Teams, Discord,
  Google Chat, Mattermost and a signed JSON webhook (for your own scripts, Zapier, n8n or Make),
  next to what ships built in (GitHub, Jira, TestRail, CI results, the browser runner, AI agents,
  Claude). Admins pick the events (bugs filed, failed tests, finished runs, status changes and
  more) and the projects; each install keeps a delivery log, retries a receiver that is down for
  about seven hours, and can send a test message. Anyone can add an app with one JSON file in
  `marketplace/`.
- **Automation rules (like Jira Automation):** when something happens (an item is created,
  changes status, is assigned or linked to a pull request; a test run finishes or a test fails),
  if the item matches a TQL condition, then edit it or its parent, create an item, or send a
  message through an installed app. Scheduled rules are SLA timers: every 15 minutes, hour or day
  they act once on each item a query finds, such as `status = in_review AND statuschanged <= -2d`,
  and send one message for the whole run. Twelve ready-made rules (close the parent when its subtasks
  are done, critical bugs are urgent, a bug for each failed run, and more), an on/off switch, a
  "run on this item" button and a log of what each rule did. Changes made by rules don't trigger
  rules, so they can't loop.

## Search and dashboards

- **TQL search (like Jira's JQL):** `type = bug AND severity IN (major, critical) AND status != done
  ORDER BY priority DESC`. Fields include `assignee = me`, `release`, `sprint`, `text ~ "checkout"`,
  `updated >= -7d`, `due < +3d`, `statuschanged <= -2d` (when it last moved status), `subtasksdone = true`, `opensubtasks = "QA Subtask"`, `resolution = Duplicate`, `claimed`, `state = "Ready for QA"`, `component = Payments` (or `component is empty`), `issuetype = "QA Subtask"`, `subtask = true`, `labels = payments` (or `labels is empty`), and `coverage = none|partial|full`, which finds stories whose
  acceptance criteria lack tests. Queries can be saved and shared with the team.
- **Built-in dashboard (Summary):** shows the running sprint and nothing else: its goal, dates,
  days left and points done, the sprint's work by status, its open bugs by severity, which of its
  stories are tested, test runs since the sprint started, the tests failing most often in those
  runs, and who holds claims on sprint items. With no sprint running it says so and links to the
  backlog. Every number opens the matching search. Releases live on the Releases page and saved
  queries under Filters.
- **Custom dashboards:** build your own dashboards from widgets: a number, a breakdown by any
  field (status shows as a progress bar), open items over time (a burndown when the query is a
  sprint), a list, recent test runs, or a release's readiness. Every widget reads live data from a
  TQL query, a project or a release, with a preview before you add it. Share a dashboard with the
  workspace or keep it private. The built-in project dashboard is now the Overview tab.

## Access, sign-in and security

- **Sign-in and roles:** email and password accounts, workspaces with owner, admin, member
  and viewer roles, invite links, and bearer tokens: personal tokens for scripts and CI, agent
  tokens tied to one workspace (changes show as `agent:<name>`).
- **Project access, like Jira's project roles:** each project has roles (Administrator, Member,
  Developer, QA, Viewer, or your own, such as Product owner), and Project settings > Permissions is a
  grid of what each role can do: browse, create, edit and transition work items, manage releases,
  write test cases, manage test runs, execute tests, and administer the project. Project settings >
  People adds people and groups with a role and, if you like, a last day. A new project is private; opening it lets everyone
  else in with a default role. A private one hides itself (lists, search, dashboards, rules, commits, notifications, roadmaps,
  live updates, CI uploads, the audit log) from anyone not added, workspace admins too. Only workspace owners can always open
  everything, and workspace viewers can only look. A refused change names the permission it needs.
- **One rule decides, and it can be asked:** a person's own row wins over their groups, and groups over open access. Blocking shuts
  one person out whatever else would let them in. "Why can someone get in, or not?" answers in one sentence, and "Who can open
  what" lists everyone against the projects you administer. Access copies from one project to another. Rules and apps
  work only in projects their owner can open.
- **People:** admins invite by email with a role, change roles, make password links and remove people. Links
  work once: an invite for 7 days, a password link for 24 hours. They are shown to copy, and emailed when
  the server has `SMTP_URL`. Removing someone ends their access and the tokens they made for the workspace
  at once; their work and history stay, and they can be added back. Only someone who runs every workspace a
  person is in can make a link for them, since the link opens their whole account.
- **Passwords:** everyone changes their own from their account menu, which signs them out everywhere else.
  "Forgot your password?" emails a link, or without email says to ask an admin.
- **Two-step sign-in (MFA):** after the password, a code from any authenticator app, with ten one-time recovery codes.
  An owner can require it for a workspace, and an admin can turn it off for someone who lost their phone.
- **Google and Microsoft sign-in:** "Continue with Google" or "Continue with Microsoft" (OpenID
  Connect with PKCE). An invited person can use it instead of setting a password. Owners can
  require it for their workspace, after which password sessions, and tokens made from them,
  can't open it.
- **SAML sign-in:** the same for Okta, Entra ID, Google Workspace, Keycloak and any other SAML 2.0 provider, from Trace's
  sign-in page or from the provider's list of apps.
- **Audit log:** sign-ins (and failed ones), tokens, members and roles, the SSO policy, the AI
  key, GitHub, imports and new projects, each with who, when, IP address and browser. Admins see
  it in the Security tab, filter it, and export it as CSV. The log can't be edited.

## Tools for developers and agents

- **CLI and MCP server (Go):** `trace` works with items, tests, runs and CI uploads from a
  terminal, and `trace mcp` lets AI agents such as Claude Code and Cursor do the same. Agents
  **claim** an item before working on it, so two agents never take the same one; `next`
  hands out the top unclaimed To do item.
- **Web app (React):** laid out like Jira. A top bar with Projects, Filters and Dashboards
  menus, a blue Create button, search (plain words or TQL), settings and your account; a project
  sidebar with Planning (Summary, Board, Releases), Testing (Test runs), All work and Project
  settings. Board with drag and drop, release readiness cards, live updates over MQTT on
  WebSockets, and a story panel with criteria, coverage and AI drafts to review.
## Writing an app or a webhook receiver

Each file in `marketplace/` is one app. A chat app names its format (`slack`, `teams`,
`discord`, `google-chat`, `mattermost` or `json`), the hosts its address may use, the events it
sends by default and the setup steps; `npm test` in `apps/api` checks every file, so a broken
one never ships. Open a pull request to add yours.

The webhook app POSTs each event as JSON: the event (`type`, `projectKey`, `ref`, `actor`, `at`,
`data`), a one-line `summary` and a `link`. Check `x-trace-signature`, which is `sha256=` plus
the HMAC-SHA256 of the raw body with the install's signing secret; `x-trace-event` and
`x-trace-delivery` name the event and the delivery.

Apps send only to public https addresses, check DNS again before each send and never follow
redirects. To reach a server inside your network, such as a self-hosted Mattermost, list it in
`WEBHOOK_EXTRA_HOSTS` (host[:port], comma-separated). Addresses and secrets are stored encrypted
with `TRACE_SECRET_KEY`. A receiver that answers 5xx, 408, 429 or not at all is retried after
30 s, 2 min, 10 min, 1 h and 6 h; other 4xx answers fail at once. Each install keeps its newest
200 deliveries.

## Automation rule format

A rule has a trigger, an optional TQL condition and up to five actions:

```json
{
  "name": "Close the parent when all subtasks are done",
  "projects": ["WEB"],
  "trigger": { "on": "item.transitioned", "to": "done" },
  "condition": "subtask = true",
  "actions": [{ "do": "set", "target": "parent", "if": "subtasksdone = true", "fields": { "status": "done" } }]
}
```

Triggers: `item.created`, `item.changed` (`fields`: status, assignee, priority, labels, ...),
`item.transitioned` (`to`: a status name or a stage), `item.assigned`, `item.claimed`,
`item.linked`, `run.completed` (`onlyFailed`), `test.failed`, and `schedule` (`every`: `15m`,
`hour` or `day`; `query`: TQL). Actions: `set` (`state`, `status`, `priority`, `severity`,
`assignee` as an email, `trigger` or `unassigned`, `addLabels`, `removeLabels`; on the item or its
`parent`, with an optional `if`), `create` (`type`, `issueType`, `title`, `description`,
`underItem`, `labels`, ...) and `notify` (`installId` of a Slack, Teams or webhook install, and a
`message`). Titles and messages can use `{{ref}}`, `{{title}}`, `{{status}}`, `{{assignee}}`,
`{{actor}}`, `{{run}}`, `{{failed}}` and more.

Rules act as the admin who made them and are recorded in item history as `automation:<rule name>`.
They run from the same MQTT events as everything else, shared across API replicas; scheduled rules
are claimed from Postgres so each runs once. A scheduled rule acts on an item once for each status
it sits in, so an item that leaves review and comes back can breach again. `AUTOMATION_WORKER=off`
stops a replica from running rules.
