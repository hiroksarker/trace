# The core engine

How Trace takes a change with as little impact as possible: on the rest of the code, on the people using it, and on
the data. Read this before you add a feature or change the database.

- [The idea](#the-idea)
- [Add a feature](#add-a-feature)
- [Turn a feature off](#turn-a-feature-off)
- [Small and major changes](#small-and-major-changes)
- [What an update does](#what-an-update-does)
- [What the checks catch](#what-the-checks-catch)
- [What it doesn't do](#what-it-doesnt-do)

## The idea

| A change should not | So |
| --- | --- |
| Touch files that every other feature also touches | A feature describes itself in its own folder, and the engine finds it |
| Break pages it has nothing to do with | A crash stays on its own page, and nothing may lean on a feature that can be turned off |
| Be stuck on when it misbehaves | An admin can turn an optional feature off, without a new version |
| Lock you in to the new version | A small change only adds to the database, so the version before still works on it |
| Interrupt people | The database is updated while Trace is open, and pages wait during the short restart |

Trace stays one API, one web app and one database. The engine is a few small files, not a framework:

| File | What it does |
| --- | --- |
| `apps/api/src/core/define.ts` | `defineFeature`: what a feature may say about itself |
| `apps/api/src/core/engine.ts` | Finds every `feature.ts` when Trace starts, and refuses to start if one is wrong |
| `apps/api/src/core/feature.guard.ts` | Refuses the routes of a feature that is turned off |
| `apps/web/src/engine/define.ts` | `definePages`, and what every page is given |
| `apps/web/src/engine/pages.ts` | Finds every `*.pages.tsx`; the sidebar, command menu and settings menu come from it |
| `apps/web/src/engine/Boundary.tsx` | Keeps a crash on the page it happened on |
| `apps/web/src/engine/steady.ts` | Makes reading wait while Trace restarts |
| `apps/api/src/db/additive.ts` | Tells a small database change from a major one |

## Add a feature

Say you want a page of sprint goals.

**1. The API.** Make the folder `apps/api/src/sprint-goals` with your controller and service, and a `feature.ts`:

```ts
import { defineFeature } from '../core/define.js';
import { SprintGoalsController } from './sprint-goals.controller.js';
import { SprintGoalsService } from './sprint-goals.service.js';

export default defineFeature({
  id: 'sprint-goals', // the folder's name
  controllers: [SprintGoalsController],
  providers: [SprintGoalsService],
  // Leave this out for something Trace can't do without.
  optional: {
    name: 'Sprint goals',
    about: 'What each sprint is for, and whether it got there.',
    startsOff: true, // an update changes nothing until an admin turns it on
    // paid: true, // on a hosted Trace, needs a licence after the free month: see LICENCES.md
  },
});
```

**2. The page.** Make `apps/web/src/sprint-goals/sprint-goals.pages.tsx`:

```tsx
import { lazy } from 'react';
import { definePages } from '../engine/define';

const SprintGoals = lazy(() => import('./SprintGoals').then((m) => ({ default: m.SprintGoals })));

export default definePages({
  id: 'sprintgoals', title: 'Sprint goals', icon: 'check', feature: 'sprint-goals',
  scope: 'project', area: 'work', section: 'Planning', order: 155,
  render: (c) => <SprintGoals api={c.api} project={c.project} onOpen={c.open} />,
});
```

`order` places it: Sprint reports is 150 and Flow report 160. Import its CSS from its own component. To open a page with
something chosen, call `c.go('sprintgoals', { sprint: id })` and read `c.params.sprint`.

**3. The database,** if it needs one: `scripts/new-migration.sh sprint goals`.

That puts it in the sidebar, the command menu and the Features page. Three shared files still get a line when you need
them: `apps/web/src/api.ts` for the calls, `access/permissions.ts` for a new permission, and `GROUPS` in
`scripts/docs-reference.mjs` for a new table.

## Turn a feature off

Workspace admins open the gear, then **Features**. Turning one off hides its pages for everyone in that workspace and
refuses its routes, for the CLI and agents too. **Nothing is deleted**, and turning it on brings everything back. The audit
log records who did it.

Its services stay loaded, so work another feature relies on goes on: a sprint that closes still keeps its report. Today
the project plan, sprint reports and AI quality can be turned off. To make another one optional, first make sure nothing
else imports it; a test checks.

## Small and major changes

A **small** change only adds. The version before keeps working on the new database, so the update can be taken back
without losing anything.

| You want to | Small way |
| --- | --- |
| Add something | A new table, or a column that may be empty or has a default |
| Rename or change a column | Add the new one, write to both, fill in the old rows. Drop the old one in a later version |
| Require a column | Give it a default. Check for it in the service |
| Remove something | Stop using it now. Drop it in a later version |

A migration that drops, renames, changes a type, makes a column required or empties a table is a **major** change. When
there is no small way, start the file with a line that says why:

```sql
-- major: item links move to one table, and the two old ones go away
```

Without that line the tests fail. With it, the update closes Trace while the database changes and doesn't go back by itself.

Migrations made since the engine are named by the time, such as `20261222190000_workspace_features.sql`, so two people
adding one at once don't clash. They run after the numbered ones.

## What an update does

`git pull && ./install.sh`, in this order:

1. **Keeps the images that run now**, tagged `previous`, and builds the new ones while Trace stays open.
2. **Backs up the database**, only if this version changes it, to `backups/`. The newest three stay. It checks for room
   first and stops if there isn't enough.
3. **Changes the database.** Trace stays open for a small change. If a change fails, nothing of it stays and the old
   version carries on.
4. **Starts the new version.** Only the parts that changed restart. Open pages wait and carry on.
5. **Checks that it works**: the API answers through the web app and nothing keeps crashing. If not, the version before
   comes back by itself.

> **Copies without files.** When uploaded files and screenshots pass a gigabyte, or there is no room for them, a small
> update leaves them out of its copy and says so. That copy's name ends in `-without-files`. Never restore it over your
> database: the files would be gone. A major update always copies everything.

On Kubernetes, `helm upgrade` replaces the pods one at a time and keeps the old ones until the new ones are ready.
`helm rollback` goes back, which is safe after a small change.

## What the checks catch

These run with `npm test`:

| Mistake | Where |
| --- | --- |
| A controller that is in no `feature.ts`, so its routes don't exist | `core/engine.test.ts` |
| A route hidden by an earlier one, such as `docs/:number` before `docs/home` | `core/engine.test.ts` |
| The foundation importing a feature, or anything importing an optional one | `core/engine.test.ts` |
| A route that changes a project without naming its permission | `access/permissions.test.ts` |
| A major database change that doesn't say so | `db/additive.test.ts` |
| Two pages with one id, or a button that opens a page that doesn't exist | `engine/pages.test.ts` |

`scripts/install-e2e.sh` updates a real install to a good version, a broken database change and a version that can't
start, and checks that Trace works after each.

## What it doesn't do

- **It doesn't load plugins from outside.** Features are part of the build and are reviewed like the rest. Outside tools
  connect through [apps, webhooks and the API](FEATURES.md).
- **It can't read what a function does.** A migration that replaces a database function, or tightens a constraint, counts
  as small. Check by hand that the version before can live with it.
- **It doesn't isolate the API's code.** All features share one process, so one that crashes the process takes the rest
  down until it restarts.
