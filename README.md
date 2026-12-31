<p align="center"><img src="apps/web/public/icon-192.png" alt="" width="84" height="84"></p>
<h1 align="center">Trace</h1>
<p align="center"><b>Plan the work. Prove it works. Ship with confidence.</b><br>
Tickets, test management and a wiki in one app you host yourself. Free, open source, 26 MB.</p>
<p align="center">
  <a href="https://runtrace.dev"><b>runtrace.dev</b></a> ·
  <a href="docs/INSTALL.md">Install</a> ·
  <a href="docs/guide/README.md">Guide with pictures</a> ·
  <a href="docs/FAQ.md">Questions</a> ·
  <a href="docs/CLI.md">Command line</a> ·
  <a href="AGENTS.md">AI agents</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a>
</p>

![The For you page: the work you touched lately](docs/images/guide/for-you.webp)

> The people, tickets and shop in every picture are made up.

Your stories, acceptance criteria, test cases, runs, bugs, pages and releases live side by side, so every release gets a
**readiness score** backed by evidence. If your team uses Jira to plan, TestRail or Zephyr to test and Confluence to write, Trace
puts all three in one place, and imports from them.

| | |
| --- | --- |
| **Size** | 26 MB for the whole app |
| **Memory** | About 100 MB idle, database included |
| **Outside accounts needed** | None |
| **Works offline** | Yes: in the browser, sent when you are back, or as a whole Trace on your Mac |
| **Languages** | 9 |
| **For AI agents** | 44 tools over MCP, and a command for scripts |

> **Status:** early (v0.1), moving fast. **Licence:** [AGPL-3.0](LICENSE). Every feature is free
> to self-host; the plan is to fund the project with managed hosting and support, never by
> locking features away.

## Contents

- [Why Trace](#why-trace)
- [Quick start with Docker](#quick-start-with-docker)
- [Quick start on a Mac](#quick-start-on-a-mac)
- [Offline and online](#offline-and-online)
- [A tour of Trace](#a-tour-of-trace)
- [Configuration](#configuration)
- [Connect your tools](#connect-your-tools)
- [How it is built](#how-it-is-built)
- [Documentation](#documentation)
- [Downloads](#downloads)
- [Contributing](#contributing)
- [Licence and names](#licence-and-names)

## Why Trace

Trace began with a small problem: looking after your own project. The notes were in one place and the tests in a spreadsheet, and
keeping the two in step was a chore. Good tools for this exist, but most cost money for every person, every month, and a free one that
does both planning and testing is hard to find. So Trace does both, and it is free.

- **One place for the whole story.** A ticket shows its acceptance criteria, the tests that
  cover each one, their latest results (manual, CI, browser or TestRail), the bugs found, the
  code that changed and the docs that describe it.
- **Feels familiar.** Boards, backlog, sprints, releases and roadmaps work the way Jira teams
  expect. Test cases, runs, plans and reports work the way TestRail and Zephyr teams expect.
- **Release decisions with evidence.** Readiness = 40% criteria coverage + 40% pass rate + 20%
  defect health. Any open critical bug or a score under 80 is a no-go, with the reasons listed.
- **AI that helps but never takes over.** Bring your own Claude API key to draft test cases
  from requirements, triage failures and write release briefs. A person accepts every result.
- **Works offline.** Read and change tickets, pages and test results on a train. Trace sends it when you are back, and asks
  if a teammate changed the same thing. Or run all of it on your Mac ([how both ends work](#offline-and-online)).
- **Yours to run.** One install script, a Mac app, a Helm chart, or an install without internet.

## Quick start with Docker

You need [Docker](https://docs.docker.com/get-docker/), running. On Linux and macOS use a
terminal; on Windows use WSL ([steps for each system](docs/INSTALL.md#install)). Then one script does the rest:

```sh
git clone https://github.com/hiroksarker/trace.git
cd trace
./install.sh
```

It asks for your email, name, team and password, then:

- makes passwords and an encryption key for this install only, and saves them in `.env`,
- builds and starts Trace (the first time takes a few minutes),
- creates your account and turns sign-up off, so nobody else can register,
- prints the address to open, `http://localhost:8080` or the next free port.

Trace opens on this computer only. To let others on your network in, use `./install.sh --lan`.
`./install.sh --help` lists the other options, such as `--port`, and `--yes` to be asked nothing.
To add teammates, see [After the install](docs/INSTALL.md#after-the-install).

**Updating:** `git pull && ./install.sh`. It keeps your settings and data, copies the database before changing it,
and puts the old version back if the new one doesn't start. Back up `.env`: the
passwords and the key in it can't be recreated. The [install guide](docs/INSTALL.md) covers backups,
moving to another computer and what to do when something goes wrong.

**Want to look around first?** Fill a workspace with a demo web shop (a release, a sprint,
stories, tests, CI runs and bugs):

```sh
ALLOW_SIGNUP=true docker compose up -d api       # the demo makes its own account
API=http://localhost:8080 scripts/seed-demo.sh   # prints an email and password to sign in with
docker compose up -d api                         # sign-up off again
```

**Connecting GitHub to Trace on your own computer?** GitHub can't reach `localhost`, so start
Trace's secure tunnel too, and the Repositories page fills in its public address by itself:

```sh
docker compose --profile tunnel up -d
```

**Opening Trace from another computer?** On the same Wi-Fi, after an install with `--lan`, open `http://<this computer's IP>:8080`
(on a Mac, `ipconfig getifaddr en0` prints the IP). From anywhere else, start Trace's share tunnel:

```sh
docker compose --profile share up -d
```

Security settings shows its public https address. Everyone still signs in; new accounts can't be
made through it, and sign-in attempts are slowed down. The address changes each time the tunnel
restarts, and `docker compose stop share` closes it.

Running on Kubernetes or without internet? See [Self-hosting](docs/SELF-HOSTING.md).

## Quick start on a Mac

Working on your own? The [Mac app](docs/MAC-APP.md) is a whole Trace in one DMG, with no Docker and no internet needed. It needs a Mac with Apple
silicon and macOS 13 or later.

1. **[Download Trace-0.4.0.dmg](https://github.com/hiroksarker/trace/releases/download/mac-v0.4.0/Trace-0.4.0.dmg)** (48 MB), or [build it](docs/MAC-APP.md#build-it) yourself.
2. Open it, drag Trace to Applications, and open Trace. It isn't signed with an Apple certificate yet, so macOS stops it the first time:
   choose **Open Anyway** in System Settings, Privacy & Security.
3. Choose **Run on This Mac**.
4. Fill in your name, email, team and a password. Then choose **Create project** in the Projects menu.

It does what the online one does, [browser tests](docs/guide/browser-tests.md) included. With a connection it can also
[share itself](docs/MAC-APP.md#good-to-know) through a public link, and hear from GitHub.

![The first page of a new Trace on this Mac](docs/images/guide/mac-welcome.webp)

## Offline and online

```mermaid
flowchart LR
  subgraph You[Your computer]
    B["Browser<br>keeps the open project"]
    M["Mac app<br>a whole Trace, with its own database"]
  end
  T[("The team's Trace<br>online")]
  B <-->|"by itself, both ways"| T
  M -->|"when you press Copy, one way"| T
```

| | The team's Trace in a browser | The Mac app |
| --- | --- | --- |
| **For** | Travel and bad connections | Working alone, with no server |
| **Offline** | Open the project once before you go. Then create, move, comment, test and write | Everything, except what is online itself, such as GitHub, Jira and AI |
| **Back online** | Your changes go by themselves, in order, each one once | Open **Project settings > Copy to another Trace** and press **Copy now**, later **Copy again** |
| **The team's changes** | Come to you | Don't come to your Mac |
| **Both changed one field** | You choose: **Keep mine** or **Keep theirs** | The team's value stays, and the page lists it |

![Changes made offline in the browser, waiting to be sent](docs/images/guide/offline.webp)

![A project copied from a Mac to the team's Trace](docs/images/guide/copy-to-trace.webp)

**[Offline and online, from both ends](docs/guide/offline-and-online.md)** has the steps for each side, what needs the internet and what to do when something
doesn't arrive.

## A tour of Trace

This is the short version. The **[guide](docs/guide/README.md)** has a page for every feature, with pictures, steps and the
reason it is there.

### Your day starts on For you and My work

**For you** lists every item you worked on, viewed, were assigned or starred. **My work** gathers everything you are the assignee, QA assignee or
reporter of, across projects, grouped by due date, so nothing slips. The bell tells you about
every change to your items and every passed due date, in Trace and by email.

![My work, grouped by due date](docs/images/guide/my-work.webp)

### Plan like a Jira team

Epics, stories, tasks, bugs and your own issue types and subtasks. A ranked **backlog** with
sprints, story points and velocity. **Boards** with your own statuses, WIP limits and
filters, several per project. A **Summary** of the running sprint. Scrum's own pieces too: a
**Product Goal**, a "Needs refinement" check on the backlog, and a **Sprint Review** and
**Retrospective** whose improvements become work in the next sprint.

![The board](docs/images/guide/board.webp)

![The backlog with sprints](docs/images/guide/backlog.webp)

![The sprint Summary](docs/images/guide/summary.webp)

Every project names its own **workflow** (Spec review, Ready for QA, UAT, In prod), and can
enforce who may move what, and what must be true first: someone assigned, subtasks done,
tests passed, checklists ticked.

### Releases and roadmaps

The **Releases** page tracks every version with its progress and dates; opening one shows its
readiness score, go or no-go brief and coverage gaps. The **Roadmap** lays epics on a
timeline you can drag, with sprints and releases above them and health on every bar.

![A release with its readiness score, no-go, and the reasons](docs/images/guide/release-readiness.webp)

![Roadmap timeline](docs/images/guide/roadmap.webp)

### A Wiki that stays true

Every project has a Confluence-style space. Mention `SHOP-12` and it shows the item's status,
live. Embed a search or a release's readiness and release notes fill themselves in. Turn a
checklist into work items with one click. Import pages from Confluence.

![A Wiki page with live links to work](docs/images/guide/docs-page.webp)

### Test Management, TestRail style

A separate **Test Management** area with an overview, todo lists, milestones, test runs and
plans, a case repository in feature folders, case review, and reports from coverage to
traceability. Results come from manual runs, CI (JUnit), TestRail imports and the browser
runner, and a failed test files a bug in one click.

![Test Management overview](docs/images/guide/test-overview.webp)

**Plain-English browser tests.** Write steps the way people do ("Click \"Sign in\"", "See
\"Welcome back\""), and the open-source runner follows them in Chrome, with a video and a screenshot for
every step.

![A browser run with screenshots per step](docs/images/guide/browser-run.webp)

**[Test automation](docs/guide/test-automation.md).** Run suites on a schedule against any environment, test APIs in plain
English, and let a runner walk through your app to draft the first tests. When a button is renamed, the test finds it again
and asks you. When a page looks different, you see both pictures and decide.

![Automated tests: results, the latest runs and what runs next](docs/images/guide/autotests.webp)

### AI, with your own key

Add your team's Claude API key (stored encrypted) and Trace can:

- **Generate test cases from requirements:** it reads the ticket, its epic, linked items and
  linked Confluence pages, writes down the requirement, then drafts cases criteria first.
  Fixed checks, not the model, decide whether every criterion is covered.
- **Draft tests** for any story, **triage failures** by likely cause, **summarise linked code**
  and its risk, and **write the release brief**.

Nothing AI writes becomes real until a person accepts it.

**Testing your own AI feature?** Test Management > AI quality imports an agent's tries (or
qa_agent's evaluation of them) and shows pass^k, tool-call correctness, business rules kept,
hallucination and prompt-injection rates, holds them to the project's gate and waits for a person
to approve.

![AI quality: an agent's evaluations, the gate and the trend](docs/images/guide/ai-quality.webp)

![Generated test cases waiting for review](docs/images/guide/generate.webp)

### Developers: GitHub, CLI and agents

Mention `WEB-12` in a branch, commit or pull request and it shows in the item's
**Development** panel with its builds and deployments. The `trace` command and its MCP server let
you, your CI and AI coding agents (Claude Code, Cursor) work with items, tests and runs.

<img src="docs/images/guide/ticket-development.webp" alt="A ticket with its Development panel" width="900">

### Apps and automation

Send events to Slack, Microsoft Teams, Discord, Google Chat, Mattermost or any signed JSON
webhook from the **Apps** page. **Automation** rules work like Jira Automation: when something
happens, if it matches a search, then change it, create an item or send a message, plus SLA
timers on a schedule.

![The Apps marketplace](docs/images/guide/apps.webp)

![Automation rules](docs/images/guide/automation.webp)

**There is much more:** TQL search (like JQL), custom dashboards, components, custom fields,
checklists, project roles and permissions, Google, Microsoft and SAML sign-in, an audit log and
more. See the full list in [Features](docs/FEATURES.md).

## Configuration

All settings live in `.env`. The ones most people touch:

| Setting | What it is for |
| --- | --- |
| `PUBLIC_URL` | The address people open Trace at. Used for links in emails and chat messages, and for Google, Microsoft and SAML sign-in. |
| `ALLOW_SIGNUP` | Off by default: the first person signs up, and everyone after that is invited. |
| `TRACE_SECRET_KEY` | Turns on AI and the Jira and TestRail connections, and encrypts their keys. Keep it safe. |
| `SMTP_URL`, `SMTP_FROM` | Email notifications, such as `smtp://user:password@smtp.example.com:587` and `trace@example.com`. Without them, notifications stay in Trace's inbox. |
| `WEBHOOK_EXTRA_HOSTS` | Let apps and webhooks reach servers inside your network, such as a self-hosted Mattermost. |
| `SSO_GOOGLE_*`, `SSO_MICROSOFT_*` | "Continue with Google" and "Continue with Microsoft". |
| `SSO_SAML_*` | Sign-in with a SAML provider, such as Okta. |

Every setting is explained in [Configuration](docs/CONFIGURATION.md).

## Connect your tools

| Tool | What you get | Where to set it up |
| --- | --- | --- |
| **Jira Cloud** | Import issues by JQL or copy a whole project, then sync changes. Keeps keys, statuses, sprints, versions and components. | Project settings > Imports and sync |
| **Confluence** | Import pages into the Wiki; feed linked pages to *Generate from requirements*. | Uses the Jira connection |
| **TestRail** | Import cases, suites, runs and results (Cloud or Server). | Project settings > Imports and sync |
| **GitHub** | Branches, commits, pull requests, builds and deployments on each item. | Project settings > Repositories > Connect repository (Trace makes the webhook) |
| **CI** | Test results from any JUnit XML (Playwright, Cypress, pytest, Jest...). | `trace upload` or `POST :3001/v1/projects/KEY/junit` |
| **Chat and webhooks** | Slack, Teams, Discord, Google Chat, Mattermost, signed JSON webhook. | Apps page |
| **AI agents** | Trace as MCP tools: `claude mcp add trace -- trace mcp` | [CLI and agents](docs/CLI.md) |

## How it is built

```mermaid
flowchart LR
  Browser --> Web[web: React + nginx]
  Web -->|/v1| API[api: NestJS]
  Web -->|/mqtt live updates| Broker[broker: Go MQTT]
  CLI[CLI, MCP, CI] --> API
  CI2[CI JUnit] --> Ingest[ingest: Go]
  API & Ingest & Notifier[notifier: Go] --> PG[(Postgres)]
  API & Ingest & Notifier --> Broker
  Runner[browser runner] --> API
```

One Postgres database holds everything, a NestJS API owns the rules, small Go services handle
CI uploads, notifications and live updates, and every change is published over MQTT. Read the
full [Architecture](docs/ARCHITECTURE.md) for components, data flow, integrations, security
and deployment.

## Documentation

| Guide | For |
| --- | --- |
| [Questions and answers](docs/FAQ.md) | Quick answers, fixes, and what Trace's words mean |
| **[The Trace guide](docs/guide/README.md)** | **Every feature with pictures: what it is, why it helps, how to use it** |
| [Features](docs/FEATURES.md) | The same features as one long list, with webhook and rule formats |
| [Architecture](docs/ARCHITECTURE.md) | How the system is built and why |
| [The core engine](docs/ENGINE.md) | How to add a feature or update Trace with little impact on the rest |
| [Offline and online](docs/guide/offline-and-online.md) | Which way to work without internet, and how your computer and the team's Trace fit together |
| [Working offline](docs/guide/offline.md) | The team's Trace in a browser, without a connection |
| [Copy a project to another Trace](docs/guide/copy-a-project.md) | From your Mac to the team's Trace |
| [Trace as a Mac app](docs/MAC-APP.md) | The DMG: install, where the data is, and how to build it |
| [Installing Trace](docs/INSTALL.md) | A fresh install with one script, teammates, updates, backups, troubleshooting |
| [Self-hosting](docs/SELF-HOSTING.md) | Docker Compose, Kubernetes (Helm), air-gapped installs, Google, Microsoft and SAML sign-in |
| [Configuration](docs/CONFIGURATION.md) | Every setting |
| [Licences](docs/LICENCES.md) | Only for a hosted Trace that charges for some features. One you host yourself is free |
| [The `trace` command and AI agents](docs/CLI.md) | Install it, sign in, daily work, CI, Claude Code and Cursor |
| [For AI agents](AGENTS.md) | The page to give to an agent: how to work in Trace, and in its code |
| [Command and tool reference](docs/reference/CLI.md) | Every command and MCP tool |
| [API](docs/API.md) | The REST API, with examples |
| [Endpoint reference](docs/reference/ENDPOINTS.md) | Every route, who may call it and what it takes |
| [Database reference](docs/reference/DATABASE.md) | Every table and column |
| [Contributing](docs/CONTRIBUTING.md) | Make a change and get it merged, with recipes |
| [Development](docs/DEVELOPMENT.md) | Run from source, tests, demo data |

## Downloads

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hiroksarker/trace/stats/downloads-dark.svg">
  <img src="https://raw.githubusercontent.com/hiroksarker/trace/stats/downloads-light.svg" alt="Downloads of Trace's releases over time" width="800">
</picture>

Files downloaded from the [releases](https://github.com/hiroksarker/trace/releases), counted once a day. Installs with `git clone` are not in it.

## Contributing

Issues and pull requests are welcome, from a better sentence to a new feature. The
[contributor guide](docs/CONTRIBUTING.md) covers setting up, where things are, step-by-step recipes and
tests. Adding a chat app or webhook integration takes one JSON
file in [`marketplace/`](marketplace).

**The rules, in short:**

1. **Open an issue first** for anything big, so nobody builds it twice. Small fixes can go straight to a pull request.
2. **One pull request, one change,** from your own fork or branch to `main`. Say what changed, why, and how you checked it.
3. **Add a test** that fails without your change, and update the guide if people will see a difference.
4. **All checks must pass.** Don't skip or weaken a test to get there.
5. **Only made-up data:** no company names, real tickets, customers, passwords or keys, in code, pictures or issues.
6. **Used AI to write it?** That's fine. Read and test every line first; it is your change.
7. **Be kind.** Talk about the work, not the person. The maintainer can remove comments, and people, that make this a bad place to be.
8. **The maintainer decides what is merged.** Your work is released under the same licence, [AGPL-3.0](LICENSE).

**Found a security problem?** Please don't open an issue. The [security policy](SECURITY.md) says how to report it privately.

**Not built yet:** SCIM, audit log retention settings, more AI
(story quality checks, other model providers), Jira Data Center, GitLab and Bitbucket. Put
Trace behind HTTPS before exposing it to the internet.

## Licence and names

Trace is free software under the [AGPL-3.0](LICENSE). You may use, change and share it. If you let others use a changed
version over a network, offer them its source code too.

Trace is an independent project. Jira and Confluence are trademarks of Atlassian. TestRail, Zephyr, GitHub, Slack and the
other product names here belong to their owners, who don't make, sponsor or endorse Trace. The names only say what it works with.
