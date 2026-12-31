# API reference

Calls send `Authorization: Bearer <token>`, and workspace calls also send
`x-trace-workspace: <workspace id>` (agent tokens imply their workspace). Reads need the viewer
role, writes the member role.

## Send a change safely twice

When an answer gets lost, you can't tell whether the change was saved. Send an `idempotency-key` header with a new UUID for each
change, and use the same one when you try again:

```sh
curl -X POST "$TRACE/v1/items/WEB-12/comments" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" \
  -H "idempotency-key: 6f1c0d1e-3b0a-4a52-9d0e-5a1c8f1f7b11" -H 'content-type: application/json' -d '{"body":"Done"}'
```

- The second try returns the first answer and changes nothing. An answer over 64 KB comes back as `{}`.
- If the first try is still running, the second gets a 409 with `{"inProgress": true}`. Wait a few seconds.
- If the first try failed, the second runs as new.
- Keys are remembered for 60 days, for each account.

## Endpoints

| Method | Path | Does |
| --- | --- | --- |
| POST | `/v1/auth/signup`, `/v1/auth/login` | Create an account and workspace, or sign in; returns a token |
| POST | `/v1/auth/accept-invite`, `/v1/auth/logout` | Set a password from an invite link; end a session |
| GET | `/v1/me` | Your account and workspaces with roles |
| POST | `/v1/workspaces` | Create another workspace. With `ALLOW_SIGNUP=false`, only for people who are an admin or owner somewhere |
| POST/GET/DELETE | `/v1/tokens` | Personal and agent tokens (shown once). They last a year; send `expiresInDays` for another time, or `null` for no end. Making one takes a session |
| GET/POST/PATCH | `/v1/members` | List, invite (admin) or change roles (admin) |
| POST | `/v1/members/:id/link` | A new invite link, or a password link for someone who has a password (admin) |
| DELETE | `/v1/members/:id` | Remove someone from the workspace; `POST /v1/members` adds them back (admin) |
| POST | `/v1/auth/password` | Change your password: `current`, `password`, `endTokens?` (your tokens end too unless it is `false`) |
| POST | `/v1/auth/register`, `/v1/auth/register/link`, `/v1/auth/register/finish` | With `ALLOW_SIGNUP=approval`: email a sign-up link, see whose it is, and make the account and ask for access |
| GET, POST | `/v1/access-request` | Your own request for access; ask for a workspace |
| GET, POST | `/v1/access-requests`, `/v1/access-requests/:accountId/approve`, `/refuse` | Who asked, and the answer. Only for the server's first account |
| POST | `/v1/auth/link`, `/v1/auth/forgot` | Whose invite or password link this is; ask for a password link by email |
| GET | `/v1/notifications` | Your notifications, newest first (`?unread=true`, `?before=<time>` for the next page, `?limit=`), with the unread count |
| GET | `/v1/notifications/unread` | How many are unread |
| POST | `/v1/notifications/:id/read`, `/:id/unread`, `/read-all` | Mark one read or unread, or all (`{"ref":"WEB-12"}` for one item's) |
| GET/PUT | `/v1/notifications/settings` | `{"email": true, "timeZone": "Asia/Dhaka"}`: email on or off, and where your day ends |
| POST/GET | `/v1/projects`, `/v1/projects/:key` | Projects with releases and sprints |
| POST | `/v1/projects/:key/releases`, `/sprints` | Plan releases and sprints |
| POST/GET | `/v1/projects/:key/items` | Create or list work items (`criteria: [...]` adds acceptance criteria) |
| GET/PATCH | `/v1/items/:ref` | Read (with criteria, coverage, subtasks, history) or change `WEB-12`; PATCH `{"issueType"}` changes its type, `{"parentRef"}` its parent (null: none) and `{"estimate":"2h 30m"}` its original estimate |
| GET | `/v1/items/:ref/activity` | A ticket's comments, history, work log, files, watchers, time tracking, your pinned fields, automation runs and what its text mentions |
| POST | `/v1/items/:ref/comments` | Comment `{"body","parentId"?}` in Markdown; mention someone with `@[Name](user:ID)`. PATCH/DELETE `…/comments/:id`; PUT `…/comments/:id/reactions` `{"emoji","on"}` |
| POST | `/v1/items/:ref/attachments?name=&type=` | Attach a file (up to 25 MB): the body is the file, sent as `application/octet-stream`. GET/DELETE `…/attachments/:id` |
| POST | `/v1/items/:ref/worklogs` | Log work `{"time":"2h 30m","workedOn"?,"note"?}` (a day is 8 hours); DELETE `…/worklogs/:id` |
| PUT/DELETE | `/v1/items/:ref/watch` | Watch a ticket, or stop |
| PUT | `/v1/projects/:key/pinned-fields` | The fields you keep on top of tickets `{"fields":["sprint","release"]}` |
| POST | `/v1/items/:ref/assist` | Text Claude writes from the ticket `{"kind":"reply"\|"status"\|"summary"\|"improve"}`; nothing is saved |
| POST/DELETE | `/v1/items/:ref/claim` | Claim an item, or release your claim (admins can release anyone's) |
| GET | `/v1/projects/:key/next` | Top unclaimed To do item by priority |
| POST | `/v1/items/:ref/criteria` | Add an acceptance criterion |
| POST | `/v1/criteria/:id/coverage` | Link a criterion to a test case |
| POST/GET | `/v1/projects/:key/cases?feature=`, `/v1/cases/:ref` | Test cases `{title, feature, template, type, priority, estimate, objective, preconditions, steps: [{action, data, expected}], stepsText, expectedText, itemRefs}`; PATCH `/v1/cases/:ref` changes one |
| GET/PUT | `/v1/projects/:key/case-rules` | The project's writing and review rules (administer to change) |
| POST | `/v1/cases/:ref/submit`, `/approve`, `/reject`, `/deprecate`, `/restore` | Move a case through review; `/reject` needs `{note}` |
| GET | `/v1/projects/:key/features` | Feature folders as a tree, with case counts |
| POST/DELETE | `/v1/cases/:ref/items`, `/v1/cases/:ref/items/:itemRef` | Map a case to the story or epic it tests `{"ref"}` / unmap it |
| GET | `/v1/items/:ref/tests` | A ticket's tests with their latest result and its run, failing first (an epic includes its stories) |
| POST | `/v1/runs/:ref/close` | Close a run; its results can't change after |
| POST | `/v1/runs/:ref/assign` | Assign tests to a member `{userId \| null, caseRefs?}`; with no cases, every untested test |
| GET | `/v1/projects/:key/test-overview` | Test Management overview: totals, open runs, milestones, 14 days of results, recent activity |
| GET | `/v1/projects/:key/test-runs` | Runs split into open and completed, with counts by status |
| GET | `/v1/projects/:key/milestones` | Releases as milestones, with their runs and combined progress |
| GET | `/v1/projects/:key/todo?user=` | Tests assigned to a person (you, by default) that still need a result, and counts per person |
| GET | `/v1/projects/:key/test-reports` | Status by feature, ticket coverage, traceability and defects found by testing |
| GET/POST | `/v1/projects/:key/ai-evals` | AI quality: evaluations with the gate in force; POST `{evaluation, name?, agent?, model?, releaseId?}` imports qa_agent's `qa-agent/ai-eval@1` file or `{trials: [...]}` (manage runs) |
| GET | `/v1/projects/:key/ai-evals/:id` | One evaluation with its tasks, failures and gate |
| POST | `/v1/projects/:key/ai-evals/:id/decision` | `{decision: "approved" \| "rejected", note}` (approve tests); approving over a blocked gate needs a note, and a decision is made once |
| PUT/DELETE | `/v1/projects/:key/ai-gate` | Set the project's bars `{checks: [{metric, k?, op, value, label}]}`, or go back to the defaults (administer) |
| GET | `/v1/projects/:key/case-review` | Weak cases, near duplicates, and the checks each criterion's wording owes |
| GET/PUT | `/v1/projects/:key/milestones/:id/plan` | A milestone's test plan: risk per story, known gaps, sign-off checklist; PUT edits the plan text |
| POST/DELETE | `/v1/projects/:key/milestones/:id/signoff` | Sign off a milestone with a note (people only), or withdraw it |
| GET/POST | `/v1/projects/:key/charters` | Exploratory sessions and suggested charters, or plan one (`kind`, `itemRef`) |
| PATCH | `/v1/charters/:id` | Start (`in_progress`) or finish (`done`, needs notes) a session, or save notes |
| GET | `/v1/runs/:ref/tests/:caseRef` | One test in a run: steps, every result recorded here, and its results in other runs |
| POST | `/v1/projects/:key/runs` | Start a run from `caseRefs` or `scope`: `all`, `feature` (+`feature`), `item` (+`itemRef`), `sprint` or `release`; `releaseId` puts it in a milestone and `assignTo` assigns every test to a member |
| GET | `/v1/runs/:ref` | Run with results and summary |
| POST | `/v1/runs/:ref/results` | Record a result `{caseRef, status: passed/blocked/retest/failed/untested, message?, durationMs?}` |
| POST | `/v1/runs/:ref/results/:caseRef/defect` | File a bug from a failed result |
| GET | `/v1/releases/:id` | One release's page: dates, stage, driver, section, approvers, related work, contributors and progress |
| GET | `/v1/releases/:id/items`, `/history` | Its work items with status category, epic and linked code / what changed, and tickets that joined or left |
| PATCH | `/v1/projects/:key/releases/:id` | Edit it: name, dates, `driverId`, `stage` (`planned`, `in_progress`, `testing`, `ready`), `sectionTitle`, `sectionBody`, `archived`, `released` (with `moveUnfinishedTo`: another release's id) |
| POST/DELETE | `/v1/releases/:id/approvers`, `/approvers/:userId` | Ask a person to approve `{userId}`, or stop asking |
| PUT | `/v1/releases/:id/approval` | Your own answer `{"status":"approved","note":"..."}`: `approved`, `declined` or `pending` to take it back |
| POST/PATCH/DELETE | `/v1/releases/:id/links`, `/links/:linkId` | Related work `{url, title?, category, status?}` |
| POST | `/v1/releases/:id/summary` | Where it stands, in a few lines (`{"useAi":true}` for your model's wording) |
| GET | `/v1/releases/:id/readiness` | Readiness score, verdict and reasons |
| GET/PUT/DELETE | `/v1/ai/settings` | AI model, key and `monthlyTokenLimit` for the workspace (changes need admin; the key is never returned) |
| GET | `/v1/projects/:key/ai-usage?days=30` | How Trace's own AI did: what people kept, reasons, time, tokens and failures, by feature and version |
| POST | `/v1/ai/calls/:id/feedback` | What became of a text you asked for: `{outcome: "used" \| "edited" \| "not_used"}` |
| POST/GET | `/v1/items/:ref/test-drafts` | Ask AI to draft test cases for a story, or list drafts waiting for review |
| POST | `/v1/ai/drafts/:id/accept`, `/reject` | Accept a draft (optionally edited) as a test case, or reject it `{reason?: "wrong" \| "vague" \| "duplicate" \| "not_needed" \| "other", note?}` |
| GET | `/v1/search?q=TQL&limit=` | Search work items across the workspace |
| GET/POST/DELETE | `/v1/queries` | Saved queries (shared or private) |
| GET | `/v1/projects/:key/dashboard` | Everything on the project dashboard as JSON |
| GET/PUT | `/v1/projects/:key/workflow` | The project's statuses in order `[{id,name,stage,items}]`; PUT `{"states":[{id?,name,stage}],"moves":{removedId: status}}` replaces them (admin) |
| GET/PUT | `/v1/projects/:key/work-settings` | Resolutions, per-person WIP limit and sprint-done statuses (PUT admin) |
| GET/PUT | `/v1/projects/:key/fields` | Custom fields `[{id?,name,kind,options,itemTypes}]` (PUT admin); kinds are `text`, `long`, `select`, `multi` (its value is a list), `number`, `url`, `date` and `user` |
| GET | `/v1/projects/:key/create-forms` | What the Create window asks for per issue type `{forms:[{typeId,configured,fields:[{id,place,required,default?}]}],fields,jira}`; `place` is `main`, `more` or `hidden` |
| PUT/DELETE | `/v1/projects/:key/create-forms/:type` | Change one type's form `{"fields":[...]}`, or go back to the usual one (admin) |
| POST | `/v1/projects/:key/create-forms/from-jira` | Copy a Jira project's create screens and their custom fields `{"projectKey"?}` (admin) |
| GET | `/v1/projects/:key/items/pick?text=&limit=&use=` | A few items for a picker; `use=link` finds any item, `use=bug`, `story`, `task`, `epic` or `subtask` finds what it can sit under |
| GET/PUT | `/v1/projects/:key/checklists` | Checklists `[{id?,name,items,itemTypes}]` (PUT admin); `PUT /v1/items/:ref/checks` `{"checklist","text","done"}` ticks a line |
| GET | `/v1/projects/:key/wip` | Open work per person against the WIP limit |
| GET | `/v1/projects/:key/flow?days=&query=` | Time in each status and items that came back |
| GET/POST | `/v1/projects/:key/boards` | The project's boards `[{id,name,query,custom,columns:[{name,states}],unmapped}]`; POST `{"name","query","columns":[{"name","states":[status names or ids]}]}` adds one (admin) |
| GET/PATCH/DELETE | `/v1/projects/:key/boards/:idOrName` | One board with `refs`, the items its filter lets in (null for all); PATCH `{"name","query","columns","position"}` changes it, `columns: null` for one per status (admin); DELETE removes it, keeping at least one |
| GET | `/v1/roadmap?projects=KEY,KEY` | Epics `{ref,start,end,startFrom,endFrom,progress,openBugs,health}` and releases on one timeline `{from,to,today}`; no keys means every project. Items take `startDate` and `dueDate` on create and PATCH |
| POST | `/v1/projects/:key/browser-runs?dryRun=&ai=` | Start a browser run `{"baseUrl","name"?,"caseRefs"?:[refs],"tag"?}`; the reply has each case's plan, AI rewrites and blocked steps. `ai=false` skips the model |
| GET | `/v1/runs/:ref/browser-queue` | Queued, running and done cases of a browser run |
| POST | `/v1/runner/claim` | A runner takes the next queued case `{"runner"?}`; `{"job":null}` when there is none |
| POST | `/v1/runner/jobs/:id/shots/:step` | Upload one step's screenshot (`image/jpeg` or `image/png` body) |
| POST | `/v1/runner/jobs/:id/result` | Report a case `{"status","message"?,"durationMs"?,"steps":[{index,status,note,ms}]}`; the run completes when every case is in |
| GET | `/v1/shots/:id` | A step screenshot (needs a token) |
| GET | `/v1/apps` | The marketplace `{serverReady, events, apps:[{id,name,category,kind,installs,status}]}` |
| GET/POST | `/v1/apps/installs` | This workspace's installs (`?app=slack`); POST `{"appId","url","name"?,"events"?,"projects"?}` adds one (admin). The webhook app answers with its `signingSecret`, once |
| PATCH/DELETE | `/v1/apps/installs/:id` | Change `name`, `url`, `events`, `projects` or `enabled`; DELETE removes it (admin) |
| POST | `/v1/apps/installs/:id/test` | Send a test message now and report what came back (admin) |
| GET | `/v1/automation/library` | Ready-made rules and the `{{variables}}` titles and messages can use |
| GET/POST | `/v1/automation/rules` | The workspace's rules; POST `{"name","projects"?,"trigger","condition"?,"actions"}` adds one (admin) |
| PATCH/DELETE | `/v1/automation/rules/:id` | Change any field, such as `{"enabled":false}`; DELETE removes it (admin) |
| POST | `/v1/automation/rules/:id/run` | Run now: a scheduled rule checks its query, an item rule takes `{"ref":"WEB-12"}` (admin) |
| GET | `/v1/automation/rules/:id/runs` | What the rule did, newest first: trigger, item, status, each action's result |
| GET | `/v1/apps/installs/:id/deliveries` | Recent deliveries with status, response code and error (admin); POST `/v1/apps/deliveries/:id/retry` sends a failed one again |
| GET/PUT | `/v1/projects/:key/issue-types` | The project's issue types in order `[{id,name,base,subtask,items}]`; PUT `{"types":[{id?,name,base,subtask}],"moves":{removedId: typeName}}` replaces them (admin) |
| GET/POST | `/v1/projects/:key/components` | The project's components `[{id,name,description,lead_id,items,open}]`; POST `{"name","description","leadId"}` adds one (admin) |
| PATCH/DELETE | `/v1/projects/:key/components/:id` | Rename one or change its lead (admin); DELETE `?moveTo=NAME` moves its items first |
| GET/PUT/DELETE | `/v1/jira/settings` | The workspace's Jira Cloud connection `{"site","email","token"}` (admin to change) |
| POST | `/v1/projects/:key/import/jira-api?dryRun=` | Import straight from Jira `{"jql","limit"}` (admin; up to 5000 issues) |
| GET/POST/DELETE | `/v1/projects/:key/import/jira-api/sync` | Latest whole-project sync; start or resume one `{"jql"}`; stop it (admin to change) |
| GET/PUT/DELETE | `/v1/testrail/settings` | The workspace's TestRail connection `{"site","email","key"}` (admin to change) |
| GET | `/v1/testrail/projects` | TestRail projects and their suites (admin) |
| POST | `/v1/projects/:key/import/testrail-api?dryRun=` | Import TestRail cases `{"project","suite"}`; no suite means every suite (admin) |
| POST | `/v1/projects/:key/import/testrail-runs?dryRun=` | Import TestRail runs and their latest results `{"project","suite","days","limit"}`, after the cases (admin) |
| POST | `/v1/projects/:key/import/jira`, `/import/testrail` | Import a CSV export, sent as `text/csv` (admin; `?dryRun=true` previews) |
| GET/PUT/DELETE | `/v1/projects/:key/copy-to` | The other Trace this project is copied to, and the last copy's result; PUT `{"url","email","password","code"?,"workspace"?,"key"?}` or `{"url","token"}` signs in there (admin) |
| POST | `/v1/projects/:key/copy-to/start`, `/stop` | Copy it now, in the background, or stop (admin) |
| POST/PUT | `/v1/project-copies`, `/v1/projects/:key/copy/...` | What the sending Trace calls on the receiving one (admin) |
| GET/PUT/DELETE | `/v1/integrations/github` | GitHub webhook settings; PUT makes a new secret, shown once, and gives it to webhooks Trace made (admin) |
| GET/POST | `/v1/projects/:key/repositories` | Connected GitHub repositories with their health; POST `{"repo","token","baseUrl"?}` makes the webhook; `repo` may be an organization (`acme`), which gets one organization webhook (project admin) |
| POST | `/v1/projects/:key/repositories/browse` | An organization's or person's repositories the token can see `{"owner","token"}`, with admin rights and where each is connected |
| POST | `/v1/projects/:key/repositories/:id/backfill` | Brings in past work `{"days"}` (default 90): pull requests, branches and commits linked to the items they name, Jira keys included. Runs in the background; the repository's `backfill` says how it went |
| POST | `/v1/projects/:key/repositories/:id/check`, `/test` | Check the webhook with GitHub and repair its secret and events; `test` also asks GitHub for a ping |
| DELETE | `/v1/projects/:key/repositories/:id` | Remove the webhook from GitHub and disconnect |
| POST | `/v1/hooks/github/:workspaceId` | Where GitHub sends pull request, push, create, delete, workflow_run and deployment_status events (signed, no token) |
| GET | `/v1/projects/:key/runs` | Runs, newest first, with pass and fail counts |
| POST/GET | `/v1/runs/:ref/triage` | Group failures by likely cause (`{"useAi":true}` for a model review) / the latest report |
| POST | `/v1/runs/:ref/triage/groups/:id/file` | File one group as a bug (product bug) or task, once |
| GET | `/v1/auth/sso` | Which of Google, Microsoft and SAML sign-in this server offers (no token) |
| GET | `/v1/auth/sso/:provider/start`, `/callback` | The browser sign-in round trip; it ends at `PUBLIC_URL/#sso_code=...` |
| POST | `/v1/auth/sso/exchange` | Swap that one-time code for a session `{"code"}`. Only the browser that started the sign-in can, by its cookie |
| PUT | `/v1/workspace/sso` | Require single sign-on `{"required": true}` (owner, signed in that way) |
| GET | `/v1/audit?action=&actor=&before=&limit=`, `/v1/audit/export.csv` | The audit log, newest first, or as CSV (admin) |
| GET/POST | `/v1/dashboards` | Your dashboards and shared ones / create one `{"name", "shared"?, "widgets": [...]}` |
| GET/PUT/DELETE | `/v1/dashboards/:id` | A dashboard with live data for each widget / replace or delete it (its owner or an admin) |
| POST | `/v1/dashboards/preview` | Data for one widget before it is saved `{"widget": {...}}` |
| GET | `/v1/projects/:key/coverage-gaps?releaseId=` | Criteria, stories and recently changed code with no tests, and stale tests |
| POST/GET | `/v1/releases/:id/brief` | Write a go or no-go brief (`{"useAi":true}` for your model's wording) / the latest one |
| POST/GET | `/v1/items/:ref/code-summary` | Summarise the item's linked code `{"useAi"?}` (risk level from rules) / the latest summary, with `outdated` |
| GET | `/v1/items/:ref/suggested-commits` | Commits that name no item but most likely belong to this one (rules or the model's pick), for its Development panel |
| GET | `/v1/projects/:key/unlinked-commits?all=` | Pushed commits that name no item, with suggested items and reasons |
| POST | `/v1/projects/:key/unlinked-commits/suggest` | Ask the workspace's model which item each belongs to `{"ids"?}`; links nothing |
| POST | `/v1/unlinked-commits/:id/link`, `/ignore` | Link one to an item `{"ref","via"?}` (recorded in its history), or set it aside |
| POST | `/v1/projects/:key/test-picks` | Rank tests for `{"files":[...], "commit"?, "limit"?}`; a given commit's files are kept to learn from |
| POST | `:3001/v1/projects/:key/junit` | Upload JUnit XML from CI with a personal or agent token (`?name=&commit=&release=&items=WEB-3,WEB-7`) |

