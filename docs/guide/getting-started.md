# Getting started

[Guide index](README.md) · Next: [Your work and notifications](your-work.md)

Trace has three areas, always in the top bar: **Work** (tickets, boards, releases),
**Wiki** (pages) and **Test Management** (cases, runs, reports). They share the same tickets, tests and
releases, so nothing has to be copied from one to another.

## Sign in

![The sign-in page, with Google, Microsoft, a company sign-in and a password](../images/guide/sign-in.webp)

1. Open your team's Trace address.
2. Sign in with your email and password, or **Continue with Google**, **Microsoft** or your company's own sign-in when
   the server offers them.
3. New here? An admin sends you an invite link. It works once, for 7 days, and asks you to choose a password.
4. Forgot your password? Choose **Forgot your password?**. The server emails you a link, or tells you to ask
   an admin when it has no email set up.

You land on [For you](your-work.md), unless you have picked a dashboard as your start page.

## Find your way around

| Where | What is there |
| --- | --- |
| **Top bar** | The three areas, For you, My work, your projects, saved filters, dashboards, Automation, Apps, **Create**, search, the notification bell, settings (admins) and your account |
| **Left side** | The pages of the open project: Summary, Backlog, Board, Roadmap, Releases and Flow report in Work; the page tree in the Wiki; a list of its own in Test Management |
| **The green dot** | Live updates are on. Boards, tickets and runs change by themselves when a teammate changes something |

### Keyboard shortcuts

| Key | Does |
| --- | --- |
| <kbd>Ctrl</kbd> or <kbd>Cmd</kbd> + <kbd>K</kbd> | Opens the command menu: jump to a ticket, a project or a page |
| <kbd>/</kbd> | Moves to the search box |
| <kbd>C</kbd> | Creates a work item in the open project |
| <kbd>M</kbd> | Starts a comment on the open ticket |
| <kbd>Esc</kbd> | Closes what is open |

[All shortcuts](shortcuts.md) has the rest, such as those for writing.

![The command menu, finding tickets by a word](../images/guide/command-menu.webp)

### Light or dark

![The board in dark mode](../images/guide/dark-board.webp)

Click your picture in the top right corner and pick a **Theme**: Light, Dark, or Device, which follows your computer or
phone. The choice is kept in this browser. Printed pages are always light.

### Your language

![The board in German, with the language menu open](../images/guide/language-board.webp)

Trace speaks English, German, French, Spanish, Italian, Polish, Chinese (Simplified), Japanese and Korean.

1. Click your picture in the top right corner.
2. Pick a **Language**. The page opens again in it. On the sign-in page, the same menu is at the bottom.

Each person picks their own, so one team can work in several languages. The choice is kept in this browser.

**What your team writes stays as it was written:** tickets, comments, test cases, Wiki pages, and the names of epics,
sprints and releases. Only Trace's own words change.

![A ticket in Japanese: the labels are translated, the ticket's own text is not](../images/guide/language-ticket.webp)

Good to know:

- The statuses, issue types, priorities and roles Trace comes with are shown in your language. They are saved in English,
  so searches still say `status = in_progress`. If your team gives one another name, that name shows as you wrote it.
- These are still English in every language: notifications and emails, error messages from the server, the reasons
  behind a readiness score or a case review, the processes in the project plan, and what AI writes.
- Dates follow the language too.

**Technical notes.** Pages are written in English, and the build (`apps/web/i18n.ts`) finds their text. The translations
are in `apps/web/src/i18n`, one JSON file for each language, and only the one in use is downloaded. A text with no
translation yet shows in English. [Contributing](../CONTRIBUTING.md#text-and-languages) says how to correct a
translation or add a language.

## Make your first project

Everything in Trace lives in a **project**, which has a short key such as `SHOP`. Its tickets are `SHOP-1`,
`SHOP-2` and so on, its test cases `SHOP-TC-1` and its test runs `SHOP-RUN-1`.

Choose **Create project** in the **Projects** menu, on the left of For you, or in the command menu. Give it a name;
Trace suggests a key from it, which you can change now but not later. **Private** lets in only the people you add,
**Open** everyone in the workspace. Anyone in the workspace but viewers can make a project.

![Create project](../images/guide/create-project.webp)

Scripts can do the same with `POST /v1/projects` and `{"key":"SHOP","name":"Web shop"}`
([API](../API.md)).

Whoever creates a project administers it. A new project starts with five statuses (Backlog, To do,
In progress, In review, Done), the usual issue types, one board and five roles, so a team can start at once
and change them later in [Project settings](project-settings.md).

Coming from Jira? Give the project **the same key** and its tickets keep their numbers. See
[Moving from Jira and TestRail](imports.md).

**Want something to click on first?** Choose **Add a demo project** under **Create project**, or on For you while you
have no project yet. It makes an online shop with tickets, test cases, a test run and a Wiki that documents it. When you
are done with it, [delete it](project-settings.md#delete-a-project).

The shop that these pages show is another one, for a server of its own: see [Contributing](../CONTRIBUTING.md#demo-data).

![The demo project's Wiki: a start page with links to the requirements, the guide and the test strategy](../images/guide/demo-project.webp)

## On a phone

![The board, the backlog and the test cases on a phone](../images/guide/phone.webp)

Open the same address in the phone's browser. The button at the top left opens the menu. The board's columns scroll
sideways.

## Why it works this way

- **Familiar on purpose.** The board, backlog and releases follow Jira, and test management follows TestRail,
  so most people need no training.
- **One ticket, one place.** The plan, the tests, the bugs, the code and the pages about a ticket are on the
  ticket.
- **Only what you may use.** If your role can't do something, Trace says which permission is missing rather
  than failing without a reason.

A person with the Viewer role sees the same board, with **Create** switched off:

![The board as a viewer sees it, with Create switched off](../images/guide/viewer-board.webp)
