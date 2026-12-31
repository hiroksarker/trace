# Questions and answers

Short answers, with a link to the long one.

- [Before you start](#before-you-start)
- [Your data](#your-data)
- [Working with it](#working-with-it)
- [When something looks wrong](#when-something-looks-wrong)
- [Words Trace uses](#words-trace-uses)

## Before you start

**What does it cost?** Nothing. Every feature is free to host yourself, online or offline, under the [AGPL-3.0](../LICENSE). Someone who hosts Trace for
others may charge for [some features](LICENCES.md).

**What do I need?** One computer with Docker, or a Mac with Apple silicon and the [Mac app](MAC-APP.md), which needs no Docker. Trace is 26 MB and idles in about 100 MB of memory, database included
([how it was measured](SELF-HOSTING.md#how-much-room-it-takes)).

**Does it need the internet?** Only to download it. There is an [install without internet](SELF-HOSTING.md#no-internet-air-gapped) too.
AI, GitHub, Jira and chat apps need a connection, if you turn them on. [Offline and online](guide/offline-and-online.md) compares the ways to work without it.

**Can I use it alone?** Yes. Install it, sign in, and skip the parts about teammates.

**Is there a phone app?** Not yet. Trace runs in the browser. On an https address, Chrome and Edge can install it as an app.

**Can I move from Jira or TestRail?** Yes, with your ticket numbers. See [Moving from Jira and TestRail](guide/imports.md).
You can keep both for a while and sync.

**Which languages does it speak?** Nine. Each person [picks their own](guide/getting-started.md#your-language). What people write is never translated.

## Your data

**Where is it?** In one Postgres database, in a Docker volume on your computer. [Where everything is](INSTALL.md#where-everything-is) has the names.

**Does Trace send anything home?** No. There is no tracking and no account with us.

**What does the AI see?** Nothing, until an admin adds the team's own Claude key. Then only what a request needs, such as one ticket.
Nothing it writes is saved until a person accepts it. See [AI help](guide/ai.md).

**How do I back it up?** Two files: the database and `.env`. See [Back up](INSTALL.md#back-up).

**Can I start on my Mac and move to the team's Trace later?** Yes: [copy the project](guide/copy-a-project.md), and again whenever you want.

**Does my Mac's Trace sync with the team's by itself?** No. You press **Copy again**, and it goes one way. Changes you make offline in
a browser do go by themselves. See [Offline and online](guide/offline-and-online.md#which-one-do-i-need).

**How do I get my data out?** The backup is a normal Postgres dump that any Postgres can open. The [API](API.md) and
the [`trace` command](CLI.md) give everything as JSON, and test cases export as CSV.

**What stays on my laptop?** What you opened, for [working offline](guide/offline.md). Signing out clears it.

## Working with it

**How do I make a project?** Choose **Create project** in the Projects menu. See [Make your first project](guide/getting-started.md#make-your-first-project).

**Who can see my project?** Only people added to it. A new project is private, even to workspace admins. See
[People and security](guide/people-and-security.md).

**Can I rename statuses, types and fields?** Yes, for each project. See [Project settings](guide/project-settings.md).

**Can I undo?** Yes. A ticket's **History** has **Undo** on each change.

**Can an AI agent work in Trace?** Yes, with its own name in the history. See [AGENTS.md](../AGENTS.md).

**Can I turn parts off?** Yes. An admin turns optional features off under **Settings > Features**. Nothing in them is deleted.

## When something looks wrong

Problems with the install itself are in [Installing Trace](INSTALL.md#when-something-goes-wrong).

| What you see | Why, and what to do |
| --- | --- |
| **Offline** at the top | Your computer can't reach Trace. Keep working: [what happens then](guide/offline.md) |
| **1 to check** at the top | A change you made offline needs you. Click it |
| The dot at the top is grey | Live updates are off. Pages still work; reload to see changes. If it stays, a proxy may block WebSockets on `/mqtt` |
| "needs the ... permission" | Your project role doesn't allow it. A project admin can change it under Project settings, People |
| A project is missing | You are not in it. Ask whoever runs it to add you |
| A ticket won't move | The status has rules, such as "someone is assigned". The message names what is missing |
| **Create** is off | Your role can only look |
| A release says no-go at 95 | An open critical bug always means no-go. The reasons are listed under the score |
| No emails | The server has no `SMTP_URL`. The bell still has everything. See [Email](CONFIGURATION.md#email-notifications) |
| GitHub commits don't show | The branch, commit or pull request must name the ticket, such as `SHOP-12`. Then look at the webhook under Project settings, Repositories |
| A plain-English test is **Blocked** | The runner couldn't read a step, or no runner is on. See [Browser tests](guide/browser-tests.md) |

Still stuck? Open an issue with what you did, what you expected and what you saw. Leave out passwords, tokens and customer data.

## Words Trace uses

| Word | Means | In other tools |
| --- | --- | --- |
| Ticket, work item | One thing to do: an epic, story, task, bug or your own type | Jira issue |
| Acceptance criterion | One thing that must be true before a story is done | |
| Workspace | Your team: its people and projects | Jira site |
| Project | Tickets, tests and pages under one key, such as `SHOP` | Jira project, TestRail project, Confluence space |
| Status and stage | A status is your own name, such as "Ready for QA". Each belongs to one of five stages, so reports work in every project | Jira status and category |
| Test case | Steps and what should happen | TestRail case |
| Run | Cases tested together, with their results | TestRail run |
| Milestone | A release, seen from testing | TestRail milestone |
| Readiness | A score for a release: 40% criteria covered, 40% tests passing, 20% bugs | |
| TQL | The search language, such as `type = bug AND status != done` | Jira's JQL |
| Agent | A program that works in Trace under its own name, such as `agent:claude` | |
