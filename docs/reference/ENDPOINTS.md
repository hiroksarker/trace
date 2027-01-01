# Endpoint reference

Every route of the Trace API: 467 of them, by module. The [API guide](../API.md) explains how to sign in and call
them, with examples.

> Written from the code by `node scripts/docs-reference.mjs`. Change the code and run it again rather than editing this file.

**Needs** is what the caller must have:

- **Anyone**: no Trace sign-in. Some check something else, such as a webhook's signature.
- A workspace role: `viewer`, `member`, `admin` or `owner`, or a higher one.
- A project permission, such as `edit_items`. [People, roles and security](../guide/people-and-security.md) lists which role has which.
  Workspace owners and admins have them all, and workspace viewers can only read, whatever their project role. Some services check more, such as an app's
  administrator or a comment's author.

**Takes** lists the query and body fields. One ending in `?` is optional. Fields that aren't listed are refused.

## access/access

[`apps/api/src/access/access.controller.ts`](../../apps/api/src/access/access.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/access` | `browse` | Get: access |  |
| GET | `/v1/projects/:key/access/check` | `browse` | Whether someone can open the project, what they may do, and which rule decided. Without `userId`, yourself. | Query: `userId?` |
| POST | `/v1/projects/:key/access/copy` | `administer` | Makes this project's access the same as another's: open or private, roles, people and groups. | Body: `from` |
| PUT | `/v1/projects/:key/access/groups/:groupId` | `administer` | Set group | Body: `roleId`, `expiresAt?` |
| DELETE | `/v1/projects/:key/access/groups/:groupId` | `administer` | Remove group |  |
| PUT | `/v1/projects/:key/access` | `administer` | Set: access | Body: `access?`, `defaultRoleId?` |
| PUT | `/v1/projects/:key/access/members/:userId` | `administer` | Set member | Body: `roleId`, `expiresAt?` |
| PUT | `/v1/projects/:key/access/members/:userId/block` | `administer` | Shuts one person out, even of an open project or one their group is in. Removing them undoes it. |  |
| DELETE | `/v1/projects/:key/access/members/:userId` | `administer` | Remove member |  |
| POST | `/v1/projects/:key/access/roles` | `administer` | Create role | Body: `name`, `description?`, `permissions` |
| PATCH | `/v1/projects/:key/access/roles/:id` | `administer` | Update role | Body: `name?`, `description?`, `permissions?` |
| DELETE | `/v1/projects/:key/access/roles/:id` | `administer` | Remove role | Query: `moveTo?` |

## access/groups

[`apps/api/src/access/groups.controller.ts`](../../apps/api/src/access/groups.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/groups` | viewer | The workspace's groups. Who is in them shows only to admins. |  |
| POST | `/v1/groups` | admin | Create: groups | Body: `name`, `description?` |
| PATCH | `/v1/groups/:id` | admin | Update: groups | Body: `name?`, `description?` |
| DELETE | `/v1/groups/:id` | admin | Remove: groups |  |
| PUT | `/v1/groups/:id/members/:userId` | admin | Add member |  |
| DELETE | `/v1/groups/:id/members/:userId` | admin | Remove member |  |
| GET | `/v1/access` | admin | Every person against every project the caller administers, with the role and the rule that gives it. |  |

## activity/activity

[`apps/api/src/activity/activity.controller.ts`](../../apps/api/src/activity/activity.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/items/:ref/activity` | `browse` | Get: activity |  |
| POST | `/v1/items/:ref/comments` | `browse` | Add: comments | Body: `body`, `parentId?` |
| PATCH | `/v1/items/:ref/comments/:id` | `browse` | Edit: comments | Body: `body` |
| DELETE | `/v1/items/:ref/comments/:id` | `browse` | Remove: comments |  |
| PUT | `/v1/items/:ref/comments/:id/reactions` | `browse` | React: reactions | Body: `emoji`, `on` |
| POST | `/v1/items/:ref/attachments` | `edit_items` | The file is the body, sent as application/octet-stream; its name and type are in the query. | Query: `name`, `type?` |
| GET | `/v1/items/:ref/attachments/:id` | `browse` | File: attachments |  |
| DELETE | `/v1/items/:ref/attachments/:id` | `edit_items` | Remove file |  |
| POST | `/v1/items/:ref/worklogs` | `edit_items` | Log: worklogs | Body: `time`, `workedOn?`, `note?` |
| DELETE | `/v1/items/:ref/worklogs/:id` | `edit_items` | Unlog: worklogs |  |
| POST | `/v1/items/:ref/history/:id/undo` | `browse` | Sets back what one change in the history did. Needs what making that edit by hand needs. |  |
| PUT | `/v1/items/:ref/watch` | `browse` | Watch: watch |  |
| DELETE | `/v1/items/:ref/watch` | `browse` | Unwatch: watch |  |
| PUT | `/v1/projects/:key/pinned-fields` | `browse` | The caller's own pinned fields on this project's tickets. | Body: `fields` |

## ai-quality/ai-quality

[`apps/api/src/ai-quality/ai-quality.controller.ts`](../../apps/api/src/ai-quality/ai-quality.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/ai-evals` | `browse` | List: ai evals |  |
| GET | `/v1/projects/:key/ai-evals/:id` | `browse` | Get: ai evals |  |
| POST | `/v1/projects/:key/ai-evals` | `manage_runs` | Import: ai evals | Body: `name?`, `agent?`, `model?`, `releaseId?`, `evaluation` |
| POST | `/v1/projects/:key/ai-evals/:id/decision` | `approve_tests` | Decide: decision | Body: `decision`, `note?` |
| PUT | `/v1/projects/:key/ai-gate` | `administer` | Set gate | Body: `checks` |
| DELETE | `/v1/projects/:key/ai-gate` | `administer` | Reset gate |  |

## ai/ai

[`apps/api/src/ai/ai.controller.ts`](../../apps/api/src/ai/ai.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/ai/settings` | viewer | Settings: settings |  |
| PUT | `/v1/ai/settings` | admin | Update settings | Body: `model?`, `apiKey?`, `monthlyTokenLimit?`, `dailyTokenLimitPerActor?` |
| DELETE | `/v1/ai/settings` | admin | Delete settings |  |
| POST | `/v1/items/:ref/test-drafts` | `manage_tests` | Draft: test drafts |  |
| GET | `/v1/items/:ref/test-drafts` | `browse` | List: test drafts | Query: `status?` |
| POST | `/v1/ai/drafts/:id/accept` | `manage_tests` | Accept: accept | Body: `title?`, `preconditions?`, `steps?` |
| POST | `/v1/ai/drafts/:id/reject` | `manage_tests` | Reject: reject | Body: `reason?`, `note?` |
| POST | `/v1/ai/calls/:id/feedback` | `browse` | The person who asked for a text says what they did with it. | Body: `outcome` |
| GET | `/v1/projects/:key/ai-usage` | `browse` | How Trace's own AI did in a project: what people kept, how long it took and what it used. | Query: `days?` |
| POST | `/v1/items/:ref/assist` | `edit_items` | Writes a reply, a status update, a summary of the talk or a clearer description. Nothing is saved. | Body: `kind` |
| POST | `/v1/items/:ref/requirements` | `manage_tests` | Requirements: requirements | Body: `pages?`, `notes?`, `surfaces?`, `with?` |
| POST | `/v1/items/:ref/test-design` | `manage_tests` | Generate: test design | Body: `pages?`, `notes?`, `surfaces?`, `with?` |
| GET | `/v1/items/:ref/test-design` | `browse` | Design version | Query: `version?` |
| PUT | `/v1/items/:ref/test-design` | `manage_tests` | Changes what the newest version says; the result is a new version. | Body: `version`, `criteria`, `rules`, `never`, `questions` |
| GET | `/v1/projects/:key/test-designs` | `browse` | Recent designs |  |

## apps/apps

[`apps/api/src/apps/apps.controller.ts`](../../apps/api/src/apps/apps.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/apps` | viewer | The marketplace catalog with this workspace's installs and builtin status. |  |
| GET | `/v1/apps/installs` | viewer | Installs: installs | Query: `app?` |
| POST | `/v1/apps/installs` | admin | Install: installs | Body: `appId`, `name?`, `url`, `events?`, `projects?` |
| PATCH | `/v1/apps/installs/:id` | admin | Update: installs | Body: `name?`, `url?`, `events?`, `projects?`, `enabled?` |
| DELETE | `/v1/apps/installs/:id` | admin | Remove: installs |  |
| POST | `/v1/apps/installs/:id/test` | admin | Test: test |  |
| GET | `/v1/apps/installs/:id/deliveries` | admin | Deliveries: deliveries | Query: `limit?` |
| POST | `/v1/apps/deliveries/:id/retry` | admin | Retry: retry |  |

## audit/audit

[`apps/api/src/audit/audit.controller.ts`](../../apps/api/src/audit/audit.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/audit` | admin | List: audit | Query: `action?`, `actor?`, `before?`, `limit?` |
| GET | `/v1/audit/export.csv` | admin | Export: export.csv | Query: `action?`, `actor?`, `before?`, `limit?` |

## auth/auth

[`apps/api/src/auth/auth.controller.ts`](../../apps/api/src/auth/auth.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/auth/signup` | Anyone | Signup: signup | Body: `email`, `name`, `password`, `workspaceName` |
| POST | `/v1/auth/login` | Anyone | Login: login | Body: `email`, `password`, `code?` |
| POST | `/v1/auth/accept-invite` | Anyone | Accept invite | Body: `token`, `password`, `code?` |
| POST | `/v1/auth/link` | Anyone | Whose invite or password link this is, for the page that asks for the new password. | Body: `token` |
| POST | `/v1/auth/forgot` | Anyone | Emails a link to set a new password. Answers the same whether or not the account exists. | Body: `email` |
| POST | `/v1/auth/password` | member | Change password | Body: `current`, `password`, `endTokens?` |
| GET | `/v1/auth/mfa` | viewer | Mfa status |  |
| POST | `/v1/auth/mfa/start` | member | The secret for an authenticator app. Two-step sign-in starts once `confirm` gets a right code. | Body: `password` |
| POST | `/v1/auth/mfa/confirm` | member | Mfa confirm | Body: `code` |
| POST | `/v1/auth/mfa/recovery-codes` | member | New recovery codes; the old ones stop working. | Body: `code` |
| POST | `/v1/auth/mfa/off` | member | Mfa off | Body: `password`, `code` |
| PUT | `/v1/workspace/mfa` | owner | Requires two-step sign-in of everyone who signs in to this workspace with a password. | Body: `required` |
| POST | `/v1/auth/logout` | member | Logout: logout |  |
| GET | `/v1/me` | viewer | Me: me |  |
| POST | `/v1/workspaces` | member | Create workspace | Body: `name` |
| POST | `/v1/tokens` | member | Create token | Body: `name`, `kind`, `workspaceId?`, `expiresInDays?` |
| GET | `/v1/tokens` | viewer | List tokens |  |
| DELETE | `/v1/tokens/:id` | member | Revoke token |  |
| GET | `/v1/members` | viewer | List members | Query: `all?` |
| POST | `/v1/members` | admin | Add member | Body: `email`, `name`, `role?`, `unproved?` |
| PATCH | `/v1/members/:id` | admin | Update member | Body: `role` |
| POST | `/v1/members/:id/link` | admin | A new invite link, or for someone who already has a password, a link to set a new one. |  |
| DELETE | `/v1/members/:id/mfa` | admin | Turns off two-step sign-in for someone who lost their phone and their recovery codes. |  |
| DELETE | `/v1/members/:id` | admin | Remove member |  |

## auth/share

[`apps/api/src/auth/share.controller.ts`](../../apps/api/src/auth/share.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/server/share` | viewer | The shared address: `off` when the share tunnel isn't running, `starting` until it has one. |  |
| PUT | `/v1/server/share` | owner | Opens the whole app to the internet, so only an owner may. | Body: `on` |
| PUT | `/v1/server/webhook-tunnel` | admin | The address GitHub posts to; nothing else can be reached through it. | Body: `on` |

## auth/sso

[`apps/api/src/auth/sso.controller.ts`](../../apps/api/src/auth/sso.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/auth/sso` | Anyone | Which sign-in buttons to show, whether a forgotten password can be fixed by email, and whether people may ask for an account. |  |
| GET | `/v1/auth/sso/:provider/start` | Anyone | Start: start | Query: `hint?`, `moved?` |
| GET | `/v1/auth/sso/:provider/callback` | Anyone | Callback: callback | Query: `code?`, `state?`, `error?`, `error_description?`, `scope?`, `authuser?`, `hd?`, `prompt?`, `session_state?`, `iss?` |
| POST | `/v1/auth/sso/saml/callback` | Anyone | Where a SAML provider posts its answer. 303 makes the browser follow with a GET. | Body: `SAMLResponse`, `RelayState?` |
| GET | `/v1/auth/sso/saml/metadata` | Anyone | This server's SAML metadata, to load into the provider. |  |
| POST | `/v1/auth/sso/exchange` | Anyone | Exchange: exchange | Body: `code` |
| PUT | `/v1/workspace/sso` | owner | Policy: sso | Body: `required` |

## automation/automation

[`apps/api/src/automation/automation.controller.ts`](../../apps/api/src/automation/automation.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/automation/library` | viewer | Ready-made rules and the {{variables}} messages and titles can use. |  |
| GET | `/v1/automation/rules` | viewer | List: rules |  |
| GET | `/v1/automation/rules/:id` | viewer | Get: rules |  |
| POST | `/v1/automation/rules` | admin | Create: rules |  |
| PATCH | `/v1/automation/rules/:id` | admin | Update: rules |  |
| DELETE | `/v1/automation/rules/:id` | admin | Remove: rules |  |
| GET | `/v1/automation/rules/:id/runs` | viewer | Runs: runs | Query: `limit?` |
| POST | `/v1/automation/rules/:id/run` | admin | Runs a rule now: a schedule checks its query; an item rule needs `{"ref": "WEB-12"}`. |  |

## boards/boards

[`apps/api/src/boards/boards.controller.ts`](../../apps/api/src/boards/boards.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/boards` | `browse` | List: boards |  |
| GET | `/v1/projects/:key/boards/:id` | `browse` | Get: boards |  |
| POST | `/v1/projects/:key/boards` | `administer` | Create: boards | Body: `name`, `query?`, `mode?`, `columns?` |
| PATCH | `/v1/projects/:key/boards/:id` | `administer` | Update: boards | Body: `name?`, `query?`, `mode?`, `position?`, `columns?` |
| DELETE | `/v1/projects/:key/boards/:id` | `administer` | Remove: boards |  |

## browser/browser

[`apps/api/src/browser/browser.controller.ts`](../../apps/api/src/browser/browser.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/projects/:key/browser-runs` | `manage_runs` | Plans the cases and queues the readable ones for a runner. dryRun shows the plan only. | Query: `dryRun?`, `ai?`<br>Body: `name?`, `baseUrl?`, `environmentId?`, `heal?`, `caseRefs?`, `tag?` |
| GET | `/v1/projects/:key/environments` | `browse` | Where the project's apps run, with the values tests use. A secret only says that it is set. |  |
| POST | `/v1/projects/:key/environments` | `manage_runs` | Add environment | Body: `name`, `baseUrl`, `variables?`, `login?` |
| PUT | `/v1/projects/:key/environments/:id` | `manage_runs` | Change environment | Body: `name`, `baseUrl`, `variables?`, `login?` |
| DELETE | `/v1/projects/:key/environments/:id` | `manage_runs` | Delete environment |  |
| GET | `/v1/runs/:ref/browser-queue` | `browse` | Queue: browser queue |  |
| POST | `/v1/runner/claim` | member | Claim: claim | Body: `runner?` |
| POST | `/v1/runner/jobs/:id/shots/:step` | member | Shot: shots |  |
| GET | `/v1/runner/jobs/:id/pictures` | viewer | The approved picture for a page, as a PNG; 204 when nobody has approved one. | Query: `name?` |
| POST | `/v1/runner/jobs/:id/pictures/:step/same` | member | Same picture | Body: `name` |
| POST | `/v1/runner/jobs/:id/pictures/:step` | member | A page that is new or looks different, as a PNG. Areas are "x,y,width,height" joined by ";". | Query: `name?`, `changed?`, `areas?`, `runner?` |
| GET | `/v1/projects/:key/pictures` | `browse` | Every page tests compare, those that wait for a person first. |  |
| GET | `/v1/projects/:key/pictures/:id` | `browse` | Picture: pictures |  |
| GET | `/v1/projects/:key/pictures/:id/:which` | `browse` | The picture itself: `approved`, or the `latest` one that differs from it. |  |
| POST | `/v1/projects/:key/pictures/:id/approve` | `manage_tests` | The page should look like this from now on. | Body: `version` |
| POST | `/v1/projects/:key/pictures/:id/bug` | `manage_tests` | The change is a mistake in the app: the approved picture stays, and the test goes on failing until the page matches it. | Body: `version` |
| DELETE | `/v1/projects/:key/pictures/:id` | `manage_tests` | Remove picture |  |
| POST | `/v1/runner/jobs/:id/video` | member | A video of the whole test, as WebM. The newest five of each test are kept. |  |
| GET | `/v1/videos/:id` | viewer | The video of a result, by the result's id. |  |
| POST | `/v1/runner/jobs/:id/moves` | member | What a running test just did, and on which page. | Body: `moves` |
| POST | `/v1/runner/jobs/:id/pages` | member | What a page looks like, as a JPEG. The first picture of each page in a run is kept. | Query: `path?` |
| POST | `/v1/runner/jobs/:id/screen` | member | What a running test shows right now, as a JPEG. |  |
| GET | `/v1/live-screens/:id` | viewer | The newest picture of a test that runs, by its result's id; 404 once it is over. |  |
| GET | `/v1/runs/:ref/map` | `browse` | The pages a browser run went to, the ways between them, and where each test is now. |  |
| GET | `/v1/run-pages/:id` | viewer | The picture of a page on a run's map. |  |
| GET | `/v1/runs/:ref/failures` | `browse` | What failed in a browser run and why, what failed or was fixed since the time before, and a prompt for a coding agent. |  |
| POST | `/v1/runs/:ref/rerun-tests` | `manage_runs` | Runs the failed tests of an automated run again, the same way: a new run with only those tests. | Body: `caseRefs?` |
| POST | `/v1/runner/jobs/:id/result` | member | Report: result | Body: `status`, `message?`, `durationMs?`, `steps`, `runner?` |
| GET | `/v1/shots/:id` | viewer | Image: shots |  |

## code/code

[`apps/api/src/code/code.controller.ts`](../../apps/api/src/code/code.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/items/:ref/code-summary` | `browse` | Summarize: code summary | Body: `useAi?` |
| GET | `/v1/items/:ref/code-summary` | `browse` | Latest: code summary |  |
| GET | `/v1/items/:ref/suggested-commits` | `browse` | Commits that named no item but most likely belong to this one. |  |
| GET | `/v1/projects/:key/unlinked-commits` | `browse` | Unlinked: unlinked commits | Query: `all?` |
| POST | `/v1/projects/:key/unlinked-commits/suggest` | `browse` | Suggest: suggest | Body: `ids?` |
| POST | `/v1/unlinked-commits/:id/link` | member | Link: link | Body: `ref`, `via?` |
| POST | `/v1/unlinked-commits/:id/ignore` | member | Ignore: ignore |  |

## components/components

[`apps/api/src/components/components.controller.ts`](../../apps/api/src/components/components.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/components` | `browse` | List: components |  |
| POST | `/v1/projects/:key/components` | `administer` | Create: components | Body: `name`, `description?`, `leadId?` |
| PATCH | `/v1/projects/:key/components/:id` | `administer` | Update: components | Body: `name?`, `description?`, `leadId?` |
| DELETE | `/v1/projects/:key/components/:id` | `administer` | Remove: components | Query: `moveTo?` |

## dashboards/dashboards

[`apps/api/src/dashboards/dashboards.controller.ts`](../../apps/api/src/dashboards/dashboards.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/dashboards` | viewer | List: dashboards |  |
| POST | `/v1/dashboards` | member | Create: dashboards | Body: `name`, `shared?`, `widgets` |
| POST | `/v1/dashboards/preview` | member | Reads data for one widget that is not saved yet, for the builder. | Body: `widget` |
| GET | `/v1/dashboards/:id` | viewer | Get: dashboards |  |
| PUT | `/v1/dashboards/:id` | member | Update: dashboards | Body: `name`, `shared?`, `widgets` |
| DELETE | `/v1/dashboards/:id` | member | Remove: dashboards |  |

## docs/confluence

[`apps/api/src/docs/confluence.controller.ts`](../../apps/api/src/docs/confluence.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/confluence/spaces` | `browse` | Spaces: spaces |  |
| GET | `/v1/projects/:key/confluence/links` | `browse` | Links: links |  |
| POST | `/v1/projects/:key/confluence/links` | `administer` | Add: links | Body: `spaces?`, `all?`, `auto?` |
| POST | `/v1/projects/:key/confluence/sync` | `administer` | Sync all |  |
| PATCH | `/v1/projects/:key/confluence/links/:id` | `administer` | Update: links | Body: `auto` |
| POST | `/v1/projects/:key/confluence/links/:id/sync` | `administer` | Start: sync |  |
| DELETE | `/v1/projects/:key/confluence/links/:id/sync` | `administer` | Stop: sync |  |
| DELETE | `/v1/projects/:key/confluence/links/:id` | `administer` | Unlink: links |  |
| GET | `/v1/projects/:key/docs/:number/attachments` | `browse` | Attachments: attachments |  |
| GET | `/v1/docs/files/:id` | viewer | File: files |  |

## docs/docs

[`apps/api/src/docs/docs.controller.ts`](../../apps/api/src/docs/docs.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/docs/templates` | viewer | Templates: templates |  |
| GET | `/v1/docs/search` | viewer | Search: search | Query: `q`, `project?` |
| GET | `/v1/items/:ref/docs` | `browse` | For item |  |
| GET | `/v1/projects/:key/docs` | `browse` | Tree: docs |  |
| GET | `/v1/projects/:key/docs/recent` | `browse` | Recent: recent |  |
| POST | `/v1/projects/:key/docs` | `edit_items` | Create: docs | Body: `title`, `body?`, `emoji?`, `parent?`, `template?`, `release?` |
| POST | `/v1/projects/:key/docs/import/confluence` | `edit_items` | Import confluence | Body: `url`, `parent?` |
| GET | `/v1/projects/:key/docs/:number` | `browse` | Get: docs |  |
| PATCH | `/v1/projects/:key/docs/:number` | `edit_items` | Update: docs | Body: `title?`, `body?`, `content?`, `emoji?`, `baseVersion?`, `note?`, `status?`, `verifiedUntil?`, `ownerId?`, `live?` |
| PUT | `/v1/projects/:key/docs/:number/live` | `edit_items` | Starts the page's live draft for editing together, unless someone already did. | Body: `state`, `version` |
| POST | `/v1/projects/:key/docs/:number/move` | `edit_items` | Move: move | Body: `parent?`, `before?` |
| DELETE | `/v1/projects/:key/docs/:number` | `edit_items` | Remove: docs |  |
| GET | `/v1/projects/:key/docs/:number/versions` | `browse` | Versions: versions |  |
| GET | `/v1/projects/:key/docs/:number/versions/:version` | `browse` | Version: versions | Query: `against?` |
| POST | `/v1/projects/:key/docs/:number/versions/:version/restore` | `edit_items` | Restore: restore |  |
| GET | `/v1/projects/:key/docs/:number/comments` | `browse` | Comments: comments |  |
| POST | `/v1/projects/:key/docs/:number/comments` | `browse` | Anyone who can read a page can comment on it, as in Confluence. | Body: `body`, `quote?` |
| PATCH | `/v1/projects/:key/docs/:number/comments/:id` | `browse` | Resolve comment | Body: `resolved` |
| POST | `/v1/projects/:key/docs/:number/items` | `edit_items` and `create_items` | Turns the page's open tasks into work items: needs both editing and creating items. | Body: `type?`, `lines?`, `parentRef?`, `baseVersion?` |

## docs/home

[`apps/api/src/docs/home.controller.ts`](../../apps/api/src/docs/home.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/docs/home` | `browse` | For you |  |
| GET | `/v1/projects/:key/docs/spaces/:space` | `browse` | Space: spaces |  |
| PUT | `/v1/projects/:key/docs/spaces/:space/star` | `browse` | Starring is the caller's own view, so anyone who can read the space may do it. | Body: `on` |
| POST | `/v1/projects/:key/docs/spaces/:space/shortcuts` | `edit_items` | Add shortcut | Body: `title`, `url` |
| DELETE | `/v1/projects/:key/docs/spaces/:space/shortcuts/:id` | `edit_items` | Remove shortcut |  |
| POST | `/v1/projects/:key/docs/summaries` | `browse` | Reading summaries writes a cache, not the page, so readers may ask for them. | Body: `numbers` |

## features/features

[`apps/api/src/features/features.controller.ts`](../../apps/api/src/features/features.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/features` | viewer | The features that can be switched, and whether each is on. |  |
| PUT | `/v1/features/:id` | admin | Turns a feature on or off for the whole workspace. Nothing it holds is deleted. | Body: `on` |

## github/github

[`apps/api/src/github/github.controller.ts`](../../apps/api/src/github/github.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/integrations/github` | viewer | Settings: github |  |
| PUT | `/v1/integrations/github` | admin | Rotate: github |  |
| DELETE | `/v1/integrations/github` | admin | Disconnect: github |  |
| POST | `/v1/hooks/github/:workspaceId` | Anyone | GitHub calls this; it proves itself with the HMAC signature, not a Trace token. |  |

## github/repos

[`apps/api/src/github/repos.controller.ts`](../../apps/api/src/github/repos.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/repositories` | `browse` | List: repositories |  |
| POST | `/v1/projects/:key/repositories` | `administer` | Connect: repositories | Body: `repo`, `token`, `baseUrl?` |
| POST | `/v1/projects/:key/repositories/browse` | `administer` | Lists an organization's repositories with the token, to pick several when an organization webhook isn't possible. | Body: `owner`, `token` |
| POST | `/v1/projects/:key/repositories/:id/check` | `administer` | Check: check |  |
| POST | `/v1/projects/:key/repositories/:id/backfill` | `administer` | Links past pull requests, branches and commits to the items they name; runs in the background. | Body: `days?` |
| POST | `/v1/projects/:key/repositories/:id/test` | `administer` | Test: test |  |
| DELETE | `/v1/projects/:key/repositories/:id` | `administer` | Disconnect: repositories |  |

## home/home

[`apps/api/src/home/home.controller.ts`](../../apps/api/src/home/home.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/home` | viewer | Summary: home |  |
| GET | `/v1/home/items` | viewer | Items: items | Query: `tab?` |
| GET | `/v1/home/mine` | viewer | My work: the caller's items as assignee, QA assignee or reporter, soonest due first. | Query: `done?` |
| GET | `/v1/home/mine/due` | viewer | Mine due | Query: `today?` |
| PUT | `/v1/home/landing` | member | Set landing | Body: `dashboardId` |

## import/import

[`apps/api/src/import/import.controller.ts`](../../apps/api/src/import/import.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/projects/:key/import/jira` | `administer` | Jira: jira | Query: `dryRun?` |
| POST | `/v1/projects/:key/import/testrail` | `administer` | Testrail: testrail | Query: `dryRun?` |

## import/jira

[`apps/api/src/import/jira.controller.ts`](../../apps/api/src/import/jira.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/jira/settings` | viewer | Settings: settings |  |
| PUT | `/v1/jira/settings` | admin | Connect: settings | Body: `site`, `email`, `token` |
| DELETE | `/v1/jira/settings` | admin | Disconnect: settings |  |
| POST | `/v1/projects/:key/import/jira-api` | `administer` | Import issues | Query: `dryRun?`<br>Body: `jql`, `limit?` |
| POST | `/v1/projects/:key/create-forms/from-jira` | `administer` | Makes the Create window ask for what Jira's does: its fields, choices, required marks and defaults. | Body: `projectKey?` |
| GET | `/v1/projects/:key/import/jira-api/sync` | `browse` | Sync status |  |
| POST | `/v1/projects/:key/import/jira-api/sync` | `administer` | Start sync | Body: `jql` |
| DELETE | `/v1/projects/:key/import/jira-api/sync` | `administer` | Stop sync |  |

## import/testrail

[`apps/api/src/import/testrail.controller.ts`](../../apps/api/src/import/testrail.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/testrail/settings` | viewer | Settings: settings |  |
| PUT | `/v1/testrail/settings` | admin | Connect: settings | Body: `site`, `email`, `key` |
| DELETE | `/v1/testrail/settings` | admin | Disconnect: settings |  |
| GET | `/v1/testrail/projects` | admin | Projects: projects |  |
| POST | `/v1/projects/:key/import/testrail-api` | `administer` | Import cases | Query: `dryRun?`<br>Body: `project`, `suite?` |
| POST | `/v1/projects/:key/import/testrail-runs` | `administer` | Import runs | Query: `dryRun?`<br>Body: `project`, `suite?`, `days?`, `limit?` |

## issue-types/issue-types

[`apps/api/src/issue-types/issue-types.controller.ts`](../../apps/api/src/issue-types/issue-types.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/issue-types` | `browse` | Get: issue types |  |
| PUT | `/v1/projects/:key/issue-types` | `administer` | Set: issue types | Body: `types`, `moves?` |

## mind-map/mind-map

[`apps/api/src/mind-map/mind-map.controller.ts`](../../apps/api/src/mind-map/mind-map.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/latest-results` | `browse` | The latest result of every test case that has one, for the mind map of a feature. |  |

## notifications/notifications

[`apps/api/src/notifications/notifications.controller.ts`](../../apps/api/src/notifications/notifications.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/notifications` | viewer | List: notifications | Query: `unread?`, `before?`, `limit?` |
| GET | `/v1/notifications/unread` | viewer | Unread: unread |  |
| POST | `/v1/notifications/:id/read` | member | Read: read |  |
| POST | `/v1/notifications/:id/unread` | member | Mark unread |  |
| POST | `/v1/notifications/read-all` | member | Body `{"ref":"WEB-12"}` reads only that item's notifications. | Body: `ref?` |
| GET | `/v1/notifications/settings` | viewer | Settings: settings |  |
| PUT | `/v1/notifications/settings` | member | Set settings | Body: `email?`, `timeZone?` |

## picks/picks

[`apps/api/src/picks/picks.controller.ts`](../../apps/api/src/picks/picks.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/projects/:key/test-picks` | `browse` | Which tests to run for a change. A POST because the file list can be long. | Body: `files`, `commit?`, `limit?` |

## plan/plan

[`apps/api/src/plan/plan.controller.ts`](../../apps/api/src/plan/plan.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/plan` | `browse` | The PMBOK Guide's processes and where the project stands on each, with its plan pages and newest baseline. |  |
| PUT | `/v1/projects/:key/plan/processes/:process` | `manage_plan` | Marks a process as not needed or done elsewhere, with a reason, or takes that back. | Body: `choice`, `reason?` |
| GET | `/v1/projects/:key/plan/records` | `browse` | Register entries. Stakeholders need Edit work items, and the cost of a change needs Manage the project plan. | Query: `kind?` |
| POST | `/v1/projects/:key/plan/records` | `edit_items` | Create record | Body: `description?`, `ownerId?`, `reviewOn?`, `details?`, `items?`, `kind`, `title` |
| PATCH | `/v1/projects/:key/plan/records/:id` | `edit_items` | Update record | Body: `description?`, `ownerId?`, `reviewOn?`, `details?`, `items?`, `title?`, `status?` |
| DELETE | `/v1/projects/:key/plan/records/:id` | `edit_items` | Remove record |  |
| POST | `/v1/projects/:key/plan/records/:id/decision` | `manage_plan` | Approves or rejects a change request, with a reason. People only. | Body: `approve`, `note` |
| POST | `/v1/projects/:key/plan/records/:id/work` | `create_items` and `edit_items` | Makes a task that carries out an entry, such as a risk's response, and links it. | Body: `title` |
| POST | `/v1/projects/:key/plan/pages` | `edit_items` | Writes a plan page from the project's data, or uses a page that is there. | Body: `kind`, `page?` |
| GET | `/v1/projects/:key/plan/budget` | `manage_plan` | The budget, costs and earned value. |  |
| PUT | `/v1/projects/:key/plan/budget` | `manage_plan` | Set budget | Body: `currency?`, `hourlyRate?`, `contingency?`, `startsOn?`, `endsOn?` |
| POST | `/v1/projects/:key/plan/costs` | `manage_plan` | Add cost | Body: `kind`, `category`, `title`, `amount`, `spentOn?` |
| DELETE | `/v1/projects/:key/plan/costs/:id` | `manage_plan` | Remove cost |  |
| POST | `/v1/projects/:key/plan/baselines` | `manage_plan` | Keeps today's scope, dates and budget to compare later plans with. | Body: `note?` |
| GET | `/v1/projects/:key/plan/drafts` | `edit_items` | AI drafts waiting for a person. |  |
| POST | `/v1/projects/:key/plan/drafts` | `edit_items` | Asks the workspace's model for work, pages and tests that close the gaps. Nothing is real until accepted. | Body: `areas?`, `processes?`, `notes?` |
| POST | `/v1/projects/:key/plan/drafts/:id/accept` | `edit_items` | Makes the real thing from a draft. Tests also need Write test cases, and work items Create work items. | Body: `title?` |
| POST | `/v1/projects/:key/plan/drafts/:id/reject` | `edit_items` | Reject: reject |  |

## project-copy/receive

[`apps/api/src/project-copy/receive.controller.ts`](../../apps/api/src/project-copy/receive.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/project-copies` | admin | Start: project copies | Body: `sourceId`, `key`, `name`, `people` |
| POST | `/v1/projects/:key/copy/rows` | admin, `administer` | Rows: rows | Body: `run`, `table`, `rows`, `later?` |
| PUT | `/v1/projects/:key/copy/files/:table/:id` | admin, `administer` | A file's bytes, sent as application/octet-stream after its row. | Query: `run?` |
| POST | `/v1/projects/:key/copy/finish` | admin, `administer` | Finish: finish | Body: `run` |

## project-copy/send

[`apps/api/src/project-copy/send.controller.ts`](../../apps/api/src/project-copy/send.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/copy-to` | admin, `administer` | State: copy to |  |
| PUT | `/v1/projects/:key/copy-to` | admin, `administer` | Connect: copy to | Body: `url`, `email?`, `password?`, `code?`, `session?`, `token?`, `workspace?`, `key?` |
| DELETE | `/v1/projects/:key/copy-to` | admin, `administer` | Disconnect: copy to |  |
| POST | `/v1/projects/:key/copy-to/start` | admin, `administer` | Start: start |  |
| POST | `/v1/projects/:key/copy-to/stop` | admin, `administer` | Stop: stop |  |

## projects/projects

[`apps/api/src/projects/projects.controller.ts`](../../apps/api/src/projects/projects.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/projects` | member | Create: projects | Body: `key`, `name`, `access?` |
| GET | `/v1/projects` | viewer | List: projects |  |
| GET | `/v1/projects/:key` | `browse` | Get: projects |  |
| DELETE | `/v1/projects/:key` | `administer` | Deletes a project and everything in it, for good. | Body: `confirm` |
| POST | `/v1/projects/:key/releases` | `manage_releases` | Create release | Body: `name`, `targetDate?`, `startDate?`, `description?`, `driverId?` |
| POST | `/v1/projects/:key/sprints` | `manage_releases` | Create sprint | Body: `name`, `goal?`, `future?`, `startsOn?`, `endsOn?` |
| PATCH | `/v1/projects/:key/sprints/:id` | `manage_releases` | Update sprint | Body: `name?`, `goal?`, `startsOn?`, `endsOn?` |
| POST | `/v1/projects/:key/sprints/:id/start` | `manage_releases` | Start sprint | Body: `goal?`, `startsOn?`, `endsOn?` |
| POST | `/v1/projects/:key/sprints/:id/complete` | `manage_releases` | Complete sprint | Body: `moveTo`, `goalOutcome?`, `reviewNotes?` |
| GET | `/v1/projects/:key/sprints/:id/report` | `browse` | Sprint report |  |
| POST | `/v1/projects/:key/backlog/rank` | `edit_items` | Drag in the backlog: a new place, and a new sprint when it crosses into one. | Body: `ref`, `after?`, `before?`, `sprintId?` |
| GET | `/v1/projects/:key/product-goals` | `browse` | The Product Goal the backlog works toward, and the ones before it. |  |
| POST | `/v1/projects/:key/product-goals` | `manage_releases` | Create product goal | Body: `statement`, `measure?` |
| PATCH | `/v1/projects/:key/product-goals/:id` | `manage_releases` | Update product goal | Body: `statement?`, `measure?`, `state?`, `note?` |
| GET | `/v1/projects/:key/sprints-history` | `browse` | Completed sprints with their goal, review verdict and retrospective. |  |
| POST | `/v1/projects/:key/sprints/:id/retro` | `edit_items` | The Sprint Retrospective is the whole team's, so anyone who can edit work can hold it. | Body: `wentWell?`, `improve?`, `actions?`, `actionsTo?` |

## query/query

[`apps/api/src/query/query.controller.ts`](../../apps/api/src/query/query.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/search` | viewer | Find: search | Query: `q?`, `limit?` |
| GET | `/v1/queries` | viewer | Saved: queries |  |
| POST | `/v1/queries` | member | Save: queries | Body: `name`, `query`, `shared?` |
| DELETE | `/v1/queries/:id` | member | Remove: queries |  |
| GET | `/v1/projects/:key/dashboard` | `browse` | Dashboard: dashboard | Query: `assignee?` |

## releases/release-page

[`apps/api/src/releases/release-page.controller.ts`](../../apps/api/src/releases/release-page.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/releases/:id` | viewer | Get: releases |  |
| GET | `/v1/releases/:id/items` | viewer | Items: items |  |
| GET | `/v1/releases/:id/history` | viewer | History: history |  |
| POST | `/v1/releases/:id/approvers` | `manage_releases` | Add approver | Body: `userId` |
| DELETE | `/v1/releases/:id/approvers/:userId` | `manage_releases` | Remove approver |  |
| PUT | `/v1/releases/:id/approval` | `browse` | The caller's own answer, when they are an approver. | Body: `status`, `note?` |
| POST | `/v1/releases/:id/links` | `manage_releases` | Add link | Body: `url`, `title?`, `category`, `status?` |
| PATCH | `/v1/releases/:id/links/:linkId` | `manage_releases` | Update link | Body: `url?`, `title?`, `category?`, `status?` |
| DELETE | `/v1/releases/:id/links/:linkId` | `manage_releases` | Remove link |  |
| POST | `/v1/releases/:id/summary` | `browse` | Summary: summary | Body: `useAi?` |

## releases/releases

[`apps/api/src/releases/releases.controller.ts`](../../apps/api/src/releases/releases.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/releases` | `browse` | List: releases |  |
| PATCH | `/v1/projects/:key/releases/:id` | `manage_releases` | Update: releases | Body: `name?`, `targetDate?`, `startDate?`, `description?`, `driverId?`, `released?`, `archived?`, `stage?`, `sectionTitle?`, `sectionBody?`, `moveUnfinishedTo?` |
| GET | `/v1/releases/:id/readiness` | viewer | Readiness: readiness |  |

## risk/risk

[`apps/api/src/risk/risk.controller.ts`](../../apps/api/src/risk/risk.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/coverage-gaps` | `browse` | Gaps: coverage gaps | Query: `releaseId?` |
| POST | `/v1/releases/:id/brief` | `manage_releases` | Write: brief | Body: `useAi?` |
| GET | `/v1/releases/:id/brief` | viewer | Latest: brief |  |

## roadmap/roadmap

[`apps/api/src/roadmap/roadmap.controller.ts`](../../apps/api/src/roadmap/roadmap.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/roadmap` | viewer | Get: roadmap | Query: `projects?`, `completed?` |
| GET | `/v1/roadmap/epics/:ref/children` | `browse` | Children: children |  |

## signup/signup

[`apps/api/src/signup/signup.controller.ts`](../../apps/api/src/signup/signup.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/auth/register` | Anyone | Emails a link to go on with. Answers the same whether or not the email has an account. | Body: `email` |
| POST | `/v1/auth/register/link` | Anyone | Whose sign-up link this is, for the page that asks for the rest. | Body: `token` |
| POST | `/v1/auth/register/finish` | Anyone | Makes the account, asks for access, and signs in. Until someone approves, the account opens nothing. | Body: `workspaceName`, `note?`, `token`, `name`, `password` |
| GET | `/v1/access-request` | viewer | Your own request, and whether you decide on other people's and how many wait. |  |
| POST | `/v1/access-request` | member | Asks for a workspace, for an account that is in none. | Body: `workspaceName`, `note?` |
| GET | `/v1/access-requests` | viewer | Everyone who asked. Only for the server's owner, its first account. |  |
| POST | `/v1/access-requests/:accountId/approve` | member | Makes their workspace and emails them. |  |
| POST | `/v1/access-requests/:accountId/refuse` | member | Refuse: refuse |  |

## sprint-reports/sprint-reports

[`apps/api/src/sprint-reports/sprint-reports.controller.ts`](../../apps/api/src/sprint-reports/sprint-reports.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/teams` | `browse` | The project's teams, with their people, filter and capacity. |  |
| POST | `/v1/projects/:key/teams` | `manage_releases` | Create team | Body: `name?`, `members?`, `matchBy?`, `query?`, `capacity?`, `setAside?` |
| PATCH | `/v1/projects/:key/teams/:id` | `manage_releases` | Update team | Body: `name?`, `members?`, `matchBy?`, `query?`, `capacity?`, `setAside?` |
| DELETE | `/v1/projects/:key/teams/:id` | `manage_releases` | Remove team |  |
| GET | `/v1/projects/:key/sprint-reports` | `browse` | A sprint's report for every team: velocity, last sprint, capacity and plan. Kept as it was once the sprint closes. | Query: `sprint?` |
| PUT | `/v1/projects/:key/sprint-reports/settings` | `manage_releases` | Which sections and columns the report shows, the velocity window, and the targets. | Body: `sections?`, `columns?`, `velocityWindow?`, `bugQuery?`, `bugTarget?`, `unplannedTarget?` |
| PUT | `/v1/projects/:key/sprint-reports/:id/teams/:teamId` | `manage_releases` | A team's capacity for one sprint, and its notes. | Body: `capacity?`, `notes?` |
| POST | `/v1/projects/:key/sprint-reports/:id/rebuild` | `manage_releases` | Works a finished sprint's kept report out again, with today's teams. |  |

## test-automation/code-plan

[`apps/api/src/test-automation/code-plan.controller.ts`](../../apps/api/src/test-automation/code-plan.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/code-projects/:id/plan` | `browse` | The test plan of a git project: its pages as the code has them, and the tests by use case. Null when nobody asked for one. |  |
| POST | `/v1/projects/:key/code-projects/:id/plan` | `manage_runs` | Has the runner read the code and makes the plan, or brings it up to date. Tests a person changed stay as they are. |  |
| PATCH | `/v1/projects/:key/code-projects/:id/plan/tests/:testId` | `manage_tests` | Changes the title, goal, use case or steps of a planned test, or leaves it out. | Body: `title?`, `goal?`, `useCase?`, `steps?`, `leftOut?` |
| POST | `/v1/projects/:key/code-projects/:id/plan/run` | `manage_runs` | Runs planned tests in a browser. Each gets a test case the first time. | Body: `ids`, `baseUrl?`, `environmentId?` |
| POST | `/v1/runner/code/:id/plan` | member | What a runner read in the code of a project. | Body: `map?`, `error?` |

## test-automation/code-tests

[`apps/api/src/test-automation/code-tests.controller.ts`](../../apps/api/src/test-automation/code-tests.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/code-projects` | `browse` | The git projects whose tests run here, and the ones on your own computer that you can add. |  |
| POST | `/v1/projects/:key/code-projects` | `manage_runs` | Adds git projects that your runner has. It then reads their tests. | Body: `projects` |
| POST | `/v1/projects/:key/code-projects/:id/read` | `manage_runs` | Read again |  |
| DELETE | `/v1/projects/:key/code-projects/:id` | `manage_runs` | Takes a git project out. Its test cases and results stay. |  |
| GET | `/v1/projects/:key/code-tests` | `browse` | The tests in the code, with their last results. |  |
| POST | `/v1/projects/:key/code-runs` | `manage_runs` | Runs tests of one or more git projects, in one run. | Body: `ids`, `name?` |
| POST | `/v1/runner/code/projects` | member | The git projects a runner has on its computer. | Body: `runner`, `session`, `first?`, `projects` |
| POST | `/v1/runner/code/claim` | member | Claim: claim | Body: `runner`, `session`, `plans?` |
| POST | `/v1/runner/code/alive` | member | Alive: alive | Body: `runner`, `session`, `plans?` |
| POST | `/v1/runner/code/:id/tests` | member | Listing: tests | Body: `tests`, `problems`, `error?`, `branch?`, `commit?`, `site?`, `tools?` |
| POST | `/v1/runner/jobs/:id/start` | member | A test in the code begins, or begins again after it failed. |  |
| POST | `/v1/runner/jobs/:id/steps` | member | Steps: steps | Body: `steps` |

## test-automation/test-automation

[`apps/api/src/test-automation/test-automation.controller.ts`](../../apps/api/src/test-automation/test-automation.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/test-automation` | `browse` | Runners, the last 30 days of automated runs, flaky tests, and what waits for a person. |  |
| GET | `/v1/projects/:key/suites` | `browse` | List: suites |  |
| GET | `/v1/projects/:key/suites/:id` | `browse` | Suite: suites |  |
| POST | `/v1/projects/:key/suites` | `manage_runs` | Add suite | Body: `name`, `description?`, `tag?`, `caseRefs?`, `environmentId?`, `heal?`, `firstCaseRef?` |
| PUT | `/v1/projects/:key/suites/:id` | `manage_runs` | Change suite | Body: `name`, `description?`, `tag?`, `caseRefs?`, `environmentId?`, `heal?`, `firstCaseRef?` |
| DELETE | `/v1/projects/:key/suites/:id` | `manage_runs` | Delete suite |  |
| POST | `/v1/projects/:key/suites/:id/run` | `manage_runs` | Runs a suite now. dryRun shows how its steps read. | Query: `dryRun?`<br>Body: `environmentId?`, `name?` |
| GET | `/v1/projects/:key/suites/:id/playwright` | `browse` | The suite as a Playwright test file, with variables read from the environment and no secrets in it. |  |
| GET | `/v1/projects/:key/suite-schedules` | `browse` | Schedules: suite schedules |  |
| POST | `/v1/projects/:key/suite-schedules` | `manage_runs` | Add schedule | Body: `suiteId`, `every`, `step?`, `atTime?`, `weekdays?`, `monthDay?`, `timezone`, `startsOn?`, `endsOn?` |
| PUT | `/v1/projects/:key/suite-schedules/:id` | `manage_runs` | Change schedule | Body: `suiteId`, `every`, `step?`, `atTime?`, `weekdays?`, `monthDay?`, `timezone`, `startsOn?`, `endsOn?` |
| POST | `/v1/projects/:key/suite-schedules/:id/pause` | `manage_runs` | Pause: pause |  |
| POST | `/v1/projects/:key/suite-schedules/:id/resume` | `manage_runs` | Resume: resume |  |
| DELETE | `/v1/projects/:key/suite-schedules/:id` | `manage_runs` | Delete schedule |  |
| GET | `/v1/projects/:key/explorations` | `browse` | Explorations: explorations |  |
| GET | `/v1/projects/:key/explorations/:id` | `browse` | The pages a runner saw, what was wrong on them, and the tests drafted from them. |  |
| POST | `/v1/projects/:key/explorations` | `manage_runs` | Queues a walk through an app for a runner. It opens pages only: no button is pressed and no form is sent. | Body: `baseUrl?`, `environmentId?`, `startPath?`, `maxPages?`, `goal?`, `firstCaseRef?` |
| POST | `/v1/projects/:key/explorations/:id/ai-drafts` | `manage_tests` | Asks the team's model for tests of whole journeys. Those that name something the runner didn't see are left out. |  |
| PUT | `/v1/projects/:key/explorations/:id/drafts/:draftId` | `manage_tests` | Says what the page should show at the end of a drafted test, so a runner can check it. | Body: `sees` |
| POST | `/v1/projects/:key/explorations/:id/accept` | `manage_tests` | Makes test cases of the drafts, and puts them in a suite when one is named. | Body: `ids`, `suiteId?` |
| POST | `/v1/projects/:key/explorations/:id/reject` | `manage_tests` | Reject: reject | Body: `ids`, `suiteId?` |
| GET | `/v1/projects/:key/heals` | `browse` | Buttons and fields runners found under a new name. |  |
| POST | `/v1/projects/:key/heals/:id/accept` | `manage_tests` | Writes the new name into the test case, and into its shared steps when it comes from there. |  |
| POST | `/v1/projects/:key/heals/:id/dismiss` | `manage_tests` | Dismiss heal |  |
| POST | `/v1/runner/explorations/claim` | member | Claim: claim | Body: `runner?` |
| GET | `/v1/exploration-pictures/:id` | viewer | The whole of a page a runner saw, as a JPEG. |  |
| POST | `/v1/runner/explorations/:id/pages` | member | One page the runner just saw, shown while it walks on. | Body: `page` |
| POST | `/v1/runner/explorations/:id/pictures` | member | The picture of a page the runner just saw. | Query: `path?` |
| POST | `/v1/runner/explorations/:id/result` | member | Report: result | Body: `pages?`, `problems?`, `left?`, `error?` |

## testing/testing

[`apps/api/src/testing/testing.controller.ts`](../../apps/api/src/testing/testing.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/projects/:key/cases` | `manage_tests` | Create case | Body: `template?`, `type?`, `priority?`, `estimate?`, `objective?`, `stepsText?`, `expectedText?`, `dataTable?`, `title`, `preconditions?`, `steps?`, `automationKey?`, `tags?`, `feature?`, `itemRefs?` |
| GET | `/v1/projects/:key/cases` | `browse` | List cases | Query: `feature?`, `deleted?` |
| GET | `/v1/projects/:key/features` | `browse` | Features: features |  |
| PATCH | `/v1/cases/:ref` | `manage_tests` | Update case | Body: `template?`, `type?`, `priority?`, `estimate?`, `objective?`, `stepsText?`, `expectedText?`, `dataTable?`, `title?`, `preconditions?`, `steps?`, `feature?`, `tags?` |
| GET | `/v1/projects/:key/case-rules` | `browse` | Case rules |  |
| PUT | `/v1/projects/:key/case-rules` | `administer` | Set case rules | Body: `enforced?`, `everyStepExpected?`, `requireReference?`, `requireReview?`, `approvedOnlyInRuns?`, `separateReviewer?` |
| POST | `/v1/cases/:ref/submit` | `manage_tests` | Submit case |  |
| POST | `/v1/cases/:ref/approve` | `approve_tests` | Approve case | Body: `note?` |
| POST | `/v1/cases/:ref/reject` | `approve_tests` | Reject case | Body: `note?` |
| POST | `/v1/cases/:ref/deprecate` | `manage_tests` | Deprecate case |  |
| POST | `/v1/cases/:ref/restore` | `manage_tests` | Restore case |  |
| POST | `/v1/cases/:ref/items` | `manage_tests` | Map case | Body: `ref` |
| DELETE | `/v1/cases/:ref/items/:itemRef` | `manage_tests` | Unmap case |  |
| GET | `/v1/items/:ref/tests` | `browse` | Item tests |  |
| GET | `/v1/projects/:key/test-overview` | `browse` | Overview: test overview |  |
| GET | `/v1/projects/:key/milestones` | `browse` | Milestones: milestones |  |
| GET | `/v1/projects/:key/test-runs` | `browse` | Run list |  |
| GET | `/v1/projects/:key/todo` | `browse` | Todo: todo | Query: `user?` |
| GET | `/v1/projects/:key/test-reports` | `browse` | Reports: test reports |  |
| GET | `/v1/projects/:key/case-review` | `browse` | Case review |  |
| GET | `/v1/projects/:key/milestones/:id/plan` | `browse` | Plan: plan |  |
| PUT | `/v1/projects/:key/milestones/:id/plan` | `manage_runs` | Save plan | Body: `scope?`, `approach?`, `environments?`, `entry_criteria?`, `exit_criteria?`, `out_of_scope?` |
| POST | `/v1/projects/:key/milestones/:id/signoff` | `manage_runs` | Sign off | Body: `note` |
| DELETE | `/v1/projects/:key/milestones/:id/signoff` | `manage_runs` | Withdraw sign off |  |
| GET | `/v1/projects/:key/charters` | `browse` | Charters: charters | Query: `release?` |
| POST | `/v1/projects/:key/charters` | `manage_runs` | Create charter | Body: `kind`, `itemRef?`, `releaseId?`, `testerId?`, `title?` |
| PATCH | `/v1/charters/:id` | `execute_tests` | Update charter | Body: `status?`, `notes?`, `testerId?` |
| POST | `/v1/runs/:ref/assign` | `manage_runs` | Assign: assign | Body: `userId?`, `caseRefs?` |
| POST | `/v1/runs/:ref/close` | `manage_runs` | Close run |  |
| GET | `/v1/runs/:ref/tests/:caseRef` | `browse` | Run test |  |
| GET | `/v1/cases/:ref` | `browse` | Get case |  |
| POST | `/v1/projects/:key/runs` | `manage_runs` | Create run | Body: `name`, `releaseId?`, `sprintId?`, `caseRefs?`, `scope?`, `feature?`, `itemRef?`, `description?`, `assignTo?` |
| GET | `/v1/runs/:ref` | `browse` | Get run |  |
| POST | `/v1/runs/:ref/results` | `execute_tests` | Record result | Body: `caseRef`, `status`, `message?`, `evidence?`, `durationMs?`, `customStatusId?` |
| POST | `/v1/runs/:ref/results/:caseRef/defect` | `execute_tests` and `create_items` | File defect | Body: `title?`, `severity?` |
| POST | `/v1/runs/:ref/results/:caseRef/rows/:row` | `execute_tests` | A result for one row of a test's data; rows count from 0. | Body: `status`, `message?` |
| GET | `/v1/projects/:key/shared-steps` | `browse` | Shared steps |  |
| GET | `/v1/projects/:key/shared-steps/:id/cases` | `browse` | Shared steps uses |  |
| POST | `/v1/projects/:key/shared-steps` | `manage_tests` | Add shared steps | Body: `title`, `steps` |
| PUT | `/v1/projects/:key/shared-steps/:id` | `manage_tests` | Changes a shared set and every test case that uses it. | Body: `title`, `steps` |
| DELETE | `/v1/projects/:key/shared-steps/:id` | `manage_tests` | Removes a shared set; the cases that use it keep the steps as their own. |  |
| GET | `/v1/projects/:key/plans` | `browse` | Plans: plans |  |
| POST | `/v1/projects/:key/plans` | `manage_runs` | Create plan | Body: `name`, `description?`, `releaseId?`, `runs?` |
| GET | `/v1/plans/:ref` | `browse` | Get plan |  |
| PATCH | `/v1/plans/:ref` | `manage_runs` | Update plan | Body: `name?`, `description?`, `releaseId?` |
| POST | `/v1/plans/:ref/runs` | `manage_runs` | Add plan run | Body: `name`, `releaseId?`, `sprintId?`, `caseRefs?`, `scope?`, `feature?`, `itemRef?`, `description?`, `assignTo?` |
| POST | `/v1/plans/:ref/close` | `manage_runs` | Close plan |  |
| PATCH | `/v1/runs/:ref` | `manage_runs` | Update run | Body: `name?`, `description?`, `releaseId?` |
| POST | `/v1/runs/:ref/rerun` | `manage_runs` | Rerun: rerun | Body: `name?`, `only?` |
| POST | `/v1/runs/:ref/tests` | `manage_runs` | Add tests | Body: `caseRefs`, `assignTo?` |
| POST | `/v1/runs/:ref/tests/remove` | `manage_runs` | Remove tests | Body: `caseRefs`, `assignTo?` |
| POST | `/v1/runs/:ref/results/bulk` | `execute_tests` | Bulk result | Body: `caseRefs`, `status`, `customStatusId?`, `message?` |
| GET | `/v1/runs/:ref/results.csv` | `browse` | Run csv |  |
| GET | `/v1/projects/:key/result-statuses` | `browse` | Result statuses |  |
| POST | `/v1/projects/:key/result-statuses` | `administer` | Add result status | Body: `name`, `color?`, `countsAs` |
| PATCH | `/v1/projects/:key/result-statuses/:id` | `administer` | Update result status | Body: `name?`, `color?`, `countsAs?`, `active?` |
| POST | `/v1/projects/:key/cases/bulk` | `manage_tests` | Bulk cases | Body: `caseRefs`, `action`, `feature?`, `type?`, `priority?` |
| GET | `/v1/projects/:key/cases.csv` | `browse` | Cases csv |  |
| DELETE | `/v1/cases/:ref` | `manage_tests` | Delete case |  |
| POST | `/v1/cases/:ref/undelete` | `manage_tests` | Undelete case |  |
| GET | `/v1/cases/:ref/results` | `browse` | Case results |  |
| GET | `/v1/cases/:ref/history` | `browse` | Case history |  |
| GET | `/v1/projects/:key/reports/comparison` | `browse` | Comparison: comparison | Query: `runs?` |
| GET | `/v1/projects/:key/reports/distribution` | `browse` | Distribution: distribution |  |
| GET | `/v1/projects/:key/reports/activity` | `browse` | Activity: activity | Query: `days?` |

## triage/triage

[`apps/api/src/triage/triage.controller.ts`](../../apps/api/src/triage/triage.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/runs` | `browse` | Runs: runs |  |
| POST | `/v1/runs/:ref/triage` | `execute_tests` | Run: triage | Body: `useAi?` |
| GET | `/v1/runs/:ref/triage` | `browse` | Get: triage |  |
| POST | `/v1/runs/:ref/triage/groups/:id/file` | `execute_tests` and `create_items` | File: file | Body: `title?`, `severity?` |

## work-items/work-items

[`apps/api/src/work-items/work-items.controller.ts`](../../apps/api/src/work-items/work-items.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| POST | `/v1/projects/:key/items` | `create_items` | Create: items | Body: `type`, `issueType?`, `title`, `description?`, `status?`, `state?`, `priority?`, `severity?`, `parentRef?`, `sprintId?`, `releaseId?`, `startDate?`, `dueDate?`, `assigneeId?`, `reporterId?`, `qaAssigneeId?`, `storyPoints?`, `estimate?`, `criteria?`, `labels?`, `components?`, `fields?` |
| GET | `/v1/projects/:key/items` | `browse` | List: items | Query: `status?`, `state?`, `component?`, `issueType?`, `subtasks?`, `type?`, `sprintId?`, `releaseId?`, `claimed?`, `board?`, `kanban?`, `limit?`, `offset?` |
| GET | `/v1/projects/:key/items/pick` | `browse` | A few stories, epics or tasks matching some words, for pickers; never the whole project. | Query: `text?`, `limit?`, `use?` |
| GET | `/v1/projects/:key/backlog` | `browse` | Backlog: backlog | Query: `limit?`, `offset?`, `text?`, `assignee?`, `epic?`, `type?`, `label?`, `release?`, `ready?` |
| GET | `/v1/items/:ref` | `browse` | Get: items |  |
| PATCH | `/v1/items/:ref` | depends on the body | Update: items | Body: `issueType?`, `title?`, `description?`, `status?`, `state?`, `priority?`, `severity?`, `sprintId?`, `releaseId?`, `assigneeId?`, `reporterId?`, `qaAssigneeId?`, `parentRef?`, `estimate?`, `storyPoints?`, `startDate?`, `dueDate?`, `labels?`, `components?`, `resolution?`, `fields?`, `note?` |
| POST | `/v1/items/:ref/criteria` | `edit_items` | Add criterion | Body: `text` |
| POST | `/v1/criteria/:id/coverage` | `manage_tests` | Link coverage | Body: `testCaseRef` |
| GET | `/v1/projects/:key/next` | `browse` | Next: next | Query: `type?` |
| GET | `/v1/items/:ref/transitions` | `browse` | Transitions: transitions |  |
| GET | `/v1/link-types` | viewer | Link types |  |
| POST | `/v1/items/:ref/links` | `edit_items` | Add link | Body: `url`, `title?`, `category`, `status?` |
| DELETE | `/v1/items/:ref/links/:id` | `edit_items` | Remove link |  |
| PUT | `/v1/items/:ref/star` | `browse` | Stars an item for the caller, to find it again under For you. Anyone who can see it may star it. |  |
| DELETE | `/v1/items/:ref/star` | `browse` | Unstar: star |  |
| POST | `/v1/items/:ref/claim` | `edit_items` | Claim: claim |  |
| DELETE | `/v1/items/:ref/claim` | `edit_items` | Release: claim |  |

## work-rules/work-rules

[`apps/api/src/work-rules/work-rules.controller.ts`](../../apps/api/src/work-rules/work-rules.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/work-settings` | `browse` | Settings: work settings |  |
| PUT | `/v1/projects/:key/work-settings` | `administer` | Set settings | Body: `resolutions?`, `personWipLimit?`, `sprintDoneStates?` |
| GET | `/v1/projects/:key/fields` | `browse` | Fields: fields |  |
| PUT | `/v1/projects/:key/fields` | `administer` | Set fields | Body: `fields` |
| GET | `/v1/projects/:key/create-forms` | `browse` | What the Create window asks for, per issue type. |  |
| PUT | `/v1/projects/:key/create-forms/:type` | `administer` | Set create form | Body: `fields` |
| DELETE | `/v1/projects/:key/create-forms/:type` | `administer` | Reset create form |  |
| GET | `/v1/projects/:key/checklists` | `browse` | Checklists: checklists |  |
| PUT | `/v1/projects/:key/checklists` | `administer` | Set checklists | Body: `checklists` |
| PUT | `/v1/items/:ref/checks` | `edit_items` | Tick: checks | Body: `checklist`, `text`, `done` |
| GET | `/v1/projects/:key/wip` | `browse` | Wip: wip |  |
| GET | `/v1/projects/:key/flow` | `browse` | Flow: flow | Query: `query?`, `days?` |

## workflow/workflow

[`apps/api/src/workflow/workflow.controller.ts`](../../apps/api/src/workflow/workflow.controller.ts)

| Method | Path | Needs | Does | Takes |
| --- | --- | --- | --- | --- |
| GET | `/v1/projects/:key/workflow` | `browse` | Get: workflow |  |
| GET | `/v1/projects/:key/workflow/transitions` | `browse` | Transitions: transitions |  |
| PUT | `/v1/projects/:key/workflow/transitions` | `administer` | Set transitions | Body: `enforced`, `transitions`, `rules?` |
| PUT | `/v1/projects/:key/workflow` | `administer` | Set: workflow | Body: `states`, `moves?` |
