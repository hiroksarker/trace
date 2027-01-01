# The Trace guide

What each part of Trace does, why it is there and how to use it, with a picture of every feature.

> Every picture shows a made-up web shop called Acme Shop, with made-up people. There are no real tickets, pages or customers
> here. [Contributing](../CONTRIBUTING.md#retake-the-pictures) says how to retake them.

**New to Trace?** Read [Getting started](getting-started.md) and [Your work](your-work.md), then the page for your role:
[Tickets](tickets.md) and [GitHub](github.md) for developers, [Test cases](test-cases.md) and [Test runs](test-runs.md) for testers,
[Sprints](sprints.md) and [Releases](releases.md) for product owners, [Project plan](project-plan.md) for project managers, and [People and security](people-and-security.md) for admins.

Looking for a quick answer? Try [Questions and answers](../FAQ.md).

## Start

| Guide | What is in it |
| --- | --- |
| [Getting started](getting-started.md) | Sign in, find your way, shortcuts, make a project |
| [Your work and notifications](your-work.md) | For you, My work, the bell, email |
| [Working offline](offline.md) | What works without a connection, and what happens when you are back |
| [Offline and online](offline-and-online.md) | Browser or Mac app, how work gets from your computer to the team's Trace, and what to do when it doesn't |
| [Keyboard shortcuts](shortcuts.md) | Every key, on one page |

## Plan and build

| Guide | What is in it |
| --- | --- |
| [Tickets](tickets.md) | Create, read, discuss and link work; its tests and its code |
| [Boards](boards.md) | Drag and drop, several boards, work limits, the Flow report |
| [Backlog, sprints and Scrum](sprints.md) | Ranking, points, velocity, a report for each team, Product Goal, review and retrospective |
| [Releases and readiness](releases.md) | Plan a release, approvals, the go or no-go score |
| [Roadmap](roadmap.md) | Epics on a timeline, dependencies, several projects |
| [Project plan, registers and budget](project-plan.md) | The PMBOK Guide's 40 processes, risks, changes, costs, AI drafts |
| [Project settings](project-settings.md) | Workflow, issue types, fields, forms, checklists, components |
| [Wiki](docs.md) | Pages that know about the work, editing together, Confluence |

## Test

| Guide | What is in it |
| --- | --- |
| [Test cases](test-cases.md) | Write, organise and review cases |
| [Test runs and results](test-runs.md) | Runs, plans, milestones, CI results, failure triage, test picks |
| [Browser tests in plain English](browser-tests.md) | Steps a browser follows, with screenshots |
| [Results from your test tools](test-tools.md) | Playwright, Cypress, WebdriverIO, Selenium, Appium, JUnit, Pytest, Cucumber, Robot Framework: the steps for each |
| [Test automation](test-automation.md) | Suites, schedules, exploring an app for tests, API tests, visual changes, steps that heal, environments |
| [Mind maps](mind-maps.md) | A feature, a story or a run as a picture, with its tests and what nothing tests |
| [Reports](reports.md) | Coverage, traceability, comparison, activity |
| [QA practice](qa-practice.md) | Case review, sign-off, exploratory sessions |
| [AI help](ai.md) | Drafts, generating tests, and testing your own AI |

## Connect and run

| Guide | What is in it |
| --- | --- |
| [Search and dashboards](search-and-dashboards.md) | TQL, saved filters, widgets |
| [GitHub and code](github.md) | The Development panel, code risk, webhooks |
| [Apps and automation](apps-and-automation.md) | Slack, Teams, webhooks, rules and SLA timers |
| [Moving from Jira and TestRail](imports.md) | Copy, sync, CSV |
| [Copy a project to another Trace](copy-a-project.md) | From the Mac app to the team's Trace, and up to date again later |
| [People, roles and security](people-and-security.md) | Invites, permissions, audit log, tokens |

## Why Trace is built this way

Most teams plan in one tool, test in another and write in a third, so nobody can say whether a release is ready without a
meeting. Trace keeps all three in one place. Six ideas run through every page:

1. **One ticket, one truth.** The plan, tests, bugs, code and pages for a ticket are links in one database, not copies.
2. **Familiar first.** Planning looks like Jira, testing like TestRail, pages like Confluence, so a team can move without training.
3. **Evidence over opinion.** Readiness, risk and coverage come from what the team recorded, with the reasons shown.
4. **Say why.** A blocked move, a missing permission or a failed import explains itself.
5. **AI assists, people decide.** It drafts and explains, and never sets a verdict or saves its own work.
6. **Yours to run.** It works on one computer or without internet, and every feature is free.

## For developers

| Document | What is in it |
| --- | --- |
| [Architecture](../ARCHITECTURE.md) | How the system is built and why |
| [Database reference](../reference/DATABASE.md) | Every table and column |
| [Endpoint reference](../reference/ENDPOINTS.md) | Every API route and the permission it needs |
| [API guide](../API.md) | How to call the API, with bodies |
| [The `trace` command and AI agents](../CLI.md) | Work from a terminal, a script, CI or an AI agent |
| [For AI agents](../../AGENTS.md) | The page to give to Claude Code, Cursor or another agent |
| [Contributing](../CONTRIBUTING.md) | Set up, make a change, test it, open a pull request |
