# Contributing to Trace

Bug reports, ideas, documentation and code are all welcome. You don't need to be a developer: a clear bug report, a
better sentence in a [guide](guide/README.md) or a new chat app in one JSON file all help.

- [Ways to help](#ways-to-help)
- [Set up](#set-up)
- [Demo data](#demo-data)
- [Where things are](#where-things-are)
- [Make a change](#make-a-change)
- [Recipes](#recipes)
- [Tests](#tests)
- [Documentation](#documentation)
- [Open a pull request](#open-a-pull-request)
- [Rules that keep Trace simple](#rules-that-keep-trace-simple)

## Ways to help

| You want to | Do this | Needs code? |
| --- | --- | --- |
| Report a bug | Open an [issue](https://github.com/hiroksarker/trace/issues): what you did, what you expected, what happened, and your version | No |
| Suggest a feature | Open an issue that describes the problem first, then your idea | No |
| Report a security problem | **Don't open an issue.** Follow the [security policy](../SECURITY.md) | No |
| Fix the documentation | Edit the page and open a pull request | No |
| Add a chat app or webhook service | [One JSON file](#add-an-app-to-the-marketplace) | No |
| Fix a bug or build a feature | Read on. For anything big, open an issue first so nobody builds it twice | Yes |

**Never put real work in an issue, a test, a picture or a pull request.** No company names, tickets, customers, keys or
addresses. Use the demo shop and `example.com`.

## Set up

You need Node 22, Go 1.26, Postgres 16 or later, and Git. The seed scripts also use `jq`.

```sh
git clone https://github.com/hiroksarker/trace.git && cd trace
createuser -s trace && createdb -O trace trace && psql -c "ALTER USER trace PASSWORD 'trace'"
```

Then start each part in its own terminal, as [Development](DEVELOPMENT.md) shows: the broker, the API (it creates the
tables when it starts), the web app and, if you need them, ingest, the notifier and the runner. Open
`http://localhost:5173`. The web app reloads as you type. After a change to the API, build and start it again.

Would you rather not install Go or Postgres? `./install.sh` runs everything in Docker, and running it again rebuilds
your changes.

### Demo data

```sh
scripts/seed-demo.sh          # a web shop: a release, a sprint, stories, tests, CI runs. Prints a sign-in, a token and a workspace
export EMAIL=… PASSWORD=… TOKEN=… WS=…       # what it printed
export TEAM_PASSWORD=docs-team-password
scripts/seed-access.sh        # four teammates and their roles
scripts/seed-docs.sh          # Wiki pages
scripts/seed-cases.sh         # cases in each review status
scripts/seed-lifecycle.sh     # subtasks, bugs and links
DATABASE_URL=postgres://trace:trace@localhost:5432/trace scripts/seed-guide.sh   # everything in the guide's pictures
scripts/seed-automation.sh    # suites, schedules and an explored app; needs scripts/demo-shop.mjs on :4050 and the runner built
```

Outside services have stand-ins that run on your computer, so you never need a real account: `scripts/fake-jira.mjs`,
`fake-testrail.mjs`, `fake-github.mjs`, `fake-anthropic.mjs`, `fake-oidc.mjs` and `fake-webhooks.mjs`, and
`demo-shop.mjs`, an app to point browser tests at.

## Where things are

| Folder | What is in it | Language |
| --- | --- | --- |
| `apps/web` | The web app. Pages are named in `*.pages.tsx` files, `api.ts` for every call to the API | TypeScript, React |
| `apps/api` | The API and all the rules. One folder per feature in `src`, each with a `feature.ts` | TypeScript, NestJS |
| `apps/runner` | The browser runner | TypeScript, Playwright |
| `services` | The MQTT broker, CI ingest, the notifier, the `trace` CLI and its MCP server | Go |
| `db/migrations` | The database, as plain SQL files in order | SQL |
| `marketplace` | One JSON file for each app | JSON |
| `deploy` | nginx, the Helm chart, the offline bundle | |
| `scripts` | Demo data, stand-ins, end-to-end checks, documentation tools | Shell, JavaScript |
| `docs` | What you are reading | Markdown |

Read [Architecture](ARCHITECTURE.md) once before your first bigger change. To find the code behind a feature, open its
[guide](guide/README.md): each ends with **Technical notes** that name the files and tables. The
[endpoint](reference/ENDPOINTS.md) and [database](reference/DATABASE.md) references list everything.

## Make a change

1. Fork the repository, or make a branch if you have access: `git checkout -b fix-board-scroll`.
2. Write the change, and a test that fails without it.
3. Run the tests for the part you changed.
4. Look at it in the browser, at a normal width and a narrow one.
5. Update the guide, and its picture if the page looks different.
6. Commit with a message that says what changes for the person using Trace.

## Recipes

### Add a feature or a page

Make a folder with a `feature.ts` for the API and a `*.pages.tsx` for the web app. No shared list changes.
[The core engine](ENGINE.md#add-a-feature) has an example to copy.

### Add an API route

1. In the feature's `*.controller.ts`, add a method with `@Get`, `@Post` and so on. Describe what it does in a `/** */`
   comment; the reference shows it.
2. Say who may call it with `@Perm('edit_items')` for a project, or `@MinRole('admin')` for the workspace. Without either,
   reading needs `browse` and writing needs `edit_items`. If the route names neither a project key nor a ref, add
   `@ProjectFrom`.
3. Give the body a DTO class with a validator on every field. A field without one is refused.
4. Put the SQL and the rules in the `*.service.ts`. Pass values as `$1`, never inside the SQL text.
5. Write a history row in the same transaction as the change, and publish an event after it commits. The helpers are in
   `common` and `events`; copy a method close to yours.
6. Add the call to `apps/web/src/api.ts`, then run `node scripts/docs-reference.mjs`.
7. If people should be able to do it without a connection, add it to `KINDS` in `apps/web/src/offline/overlay.ts`: what it
   answers and what it changes on the pages that show it. Without that, it says it needs a connection. A page people open
   often can be added to the list in `download.ts`.

### Change the database

1. Run `scripts/new-migration.sh what it does`. Start the file with a comment that says why.
2. **Only add.** Dropping, renaming or requiring something is a [major change](ENGINE.md#small-and-major-changes), and a test
   fails until the file says so.
3. **Never edit a migration that has been merged.** People's databases have already run it.
4. It must work on a database full of data: give a new required column a default, and add indexes for new lookups.
5. Start the API to run it, then add the table to `GROUPS` in `scripts/docs-reference.mjs` and run that script.

### Add an app to the marketplace

Copy [`marketplace/slack.json`](../marketplace/slack.json) to `marketplace/<id>.json` and change it:

| Field | What it is |
| --- | --- |
| `id`, `name`, `publisher`, `category` | The `id` matches the file name. Categories: Chat, Automation, Testing, Source code, Import, AI and agents |
| `summary`, `description`, `docs` | One line for the card, a paragraph for its page, and a link to the service's own help |
| `kind`, `format` | `webhook`, and the shape of the message: `json`, `slack`, `teams`, `discord`, `google-chat` or `mattermost` |
| `url` | The label and example for the address box, and the hosts it may point at |
| `defaultEvents`, `setup` | The events ticked at first, and the steps to set it up |

`npm test` in `apps/api` checks every file.

### Add an automation template

Add an entry to `LIBRARY` in `apps/api/src/automation/rules.ts`. The tests check that it is a valid rule.

### Add a search field

Add an entry to `FIELDS` in `apps/api/src/query/tql.ts` and a case to `tql.test.ts`. It then works in search, boards,
dashboards, Wiki and automation at once.

### Add a CLI command or an agent tool

Commands are in `services/cmd/trace/main.go`, tools for agents in `mcp.go`. Both call the API, so the rules stay in one
place. Say what it does in the help text, then run `node scripts/docs-reference.mjs`. Don't give agents a tool for a decision that belongs to a person, such as accepting a draft or signing off.

## Tests

| You changed | Run |
| --- | --- |
| `apps/api`, `marketplace` | `cd apps/api && npm test` |
| `apps/web` | `cd apps/web && npm test && npm run build` |
| `apps/runner` | `cd apps/runner && npm test` |
| `services` | `cd services && go vet ./... && go test ./...` |
| `install.sh` | `shellcheck install.sh && scripts/install-e2e.sh` |
| `deploy/helm` | `scripts/helm-e2e.sh` (needs Docker and kind) |
| How parts work together | `scripts/smoke.sh` against a running stack. `.github/workflows/ci.yml` shows the settings it needs |

Every pull request runs all of them. Rules and calculations live in plain functions beside each service, such as
`readiness.ts`, so most tests need no database. Put yours there too.

## Documentation

Write for someone who has never seen Trace: short sentences, no jargon, the most useful thing first. Name buttons in
**bold**, exactly as they appear.

- A new feature gets a section in its guide: what it is, a picture, the steps, why it helps, and technical notes.
- `node scripts/docs-reference.mjs` rewrites the endpoint, command and database references from the code. Don't edit those by hand.
- `node scripts/docs-check.mjs` finds broken links, missing headings and unused pictures. Every pull request runs it.
- `node scripts/docs-site.mjs` makes the same pages into a website with search, in `site/`. Open `site/index.html`, or put the folder
  on any web server. A maintainer can publish it to GitHub Pages with the **Docs website** action.

![The docs website, with search open](images/guide/docs-website.webp)

### Colours and dark mode

Write CSS for light mode only. The build works out the dark colour for each one (`apps/web/dark.ts`), so a new page is dark too.
Use the named colours in `refresh.css`, such as `var(--ink)`, where one fits. A colour set in a `style` attribute isn't covered: use
`var(…)` or `light-dark(light, dark)` there. Check a page in both themes; `THEME=dark` takes the guide's pictures in dark mode.

### Text and languages

Write pages in plain English. The build finds the text between tags and in attributes such as `title`, and looks up its
translation, so most pages need nothing more. Two helpers from `src/i18n` cover the rest:

- **Text in code** goes in `tr()`: ``tr('Saved.')``, ``tr(`Moved ${ref}.`)``.
- **Text that is also compared or saved** goes in `mark()`, and `tr(value)` where it is shown.

Keep a sentence in one piece, so a translator can put the words in another order: `{n} item{n === 1 ? '' : 's'} left` is
fine, and becomes one sentence for one item and another for more. Never use `tr()` on what people write, such as a ticket's
title. A test checks that.

A text without a translation shows in English, so a change never has to wait for eight languages.

```sh
cd apps/web
npm run translations            # how much of each language is done
npm run translations -- de      # what German is missing, ready to paste into src/i18n/de.json
npm run translations -- --prune # take out translations nothing uses any more
```

**Correct a translation:** find the English text in `apps/web/src/i18n/<language>.json` and change what is beside it. Keep
`{0}` and `<0>…</0>`: they are values and links. In Polish, a text with a count has two forms, for 2 to 4 and for 5 and more.

**Add a language:** put it in `LANGUAGES` in `src/i18n/index.ts` and make its JSON file.

### Retake the pictures

Every picture in the guide comes from a script, so none can show real work and anyone can redo them. With the demo data
in place and the web app running:

```sh
EMAIL=… PASSWORD=… TEAM_PASSWORD=… node scripts/guide-screenshots.mjs board backlog   # some
EMAIL=… PASSWORD=… TEAM_PASSWORD=… node scripts/guide-screenshots.mjs                 # all of them
```

It needs [Playwright](https://playwright.dev) with Chromium. Pages about connected tools also need the stand-ins running
while you seed; the comment at the top of `scripts/seed-guide.sh` lists the settings. **Look at each picture before you
commit it.** Never take one from a Trace your team uses.

## Open a pull request

1. Push your branch and open a pull request to `main`. Say what changed, why, and how you checked it.
2. Add a picture when something looks different, before and after if you can.
3. Keep it to one thing. Two small pull requests get read sooner than one large one.
4. Wait for the checks to pass and fix what they find. Don't skip or weaken a test to make it pass.
5. The owner reviews and merges.

**Using AI tools is fine.** Read and test every line before you ask someone else to, and be ready to explain it. The change is yours.

**Be kind.** Talk about the work, not the person, and expect a no now and then: the owner decides what fits Trace. Insults, harassment
and spam are removed, and so are people who keep at it.

By contributing you agree that your work is released under the project's licence, [AGPL-3.0](../LICENSE).

## Rules that keep Trace simple

1. **One database, real links.** Join the tables that exist rather than keeping a second copy.
2. **Rules live in the API.** The web app, the CLI and agents must get the same answer.
3. **Read the stage, not the status name.** Teams rename statuses; stages stay.
4. **Every change has a name on it**, and is written in the same transaction as the change.
5. **What must not be lost goes in Postgres.** MQTT only makes things fast.
6. **Rules decide, AI assists, people accept.**
7. **No new service** unless Postgres can't do the job.
8. **Small changes only add**, so an update can be taken back.
9. **Say why.** Every refusal tells the person what to do next.
