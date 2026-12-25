# Copy a project to another Trace

[Guide index](README.md) · Before: [Moving from Jira and TestRail](imports.md) · See also: [Offline and online](offline-and-online.md)

Start a project on your own, such as in the [Mac app](../MAC-APP.md), and put it on your team's Trace when it is ready. Copy again
later to bring that one up to date.

![Project settings, Copy to another Trace: what the last copy did and what it left alone](../images/guide/copy-to-trace.webp)

## How to do it

1. Open **Project settings > Copy to another Trace**.
2. Enter the other Trace's address, and the email and password you use there. You need to be an admin there. If you are in several
   workspaces, choose one.
3. **Connect**, then **Copy now**. It runs in the background, and you can leave the page.
4. On the other Trace, the project starts private. Add people under **Project settings > People**.
5. Changed something here? **Copy again**. Only what is new or different changes there.

Both sides need a Trace version that has this page.

## What comes across

| Copied | Not copied |
| --- | --- |
| Tickets with their comments, files, links, work logs and history | Who may open the project |
| Sprints, releases, boards, teams, components | Repository, Jira, TestRail and Confluence connections |
| Workflow, issue types, fields and checklists | Automation rules, apps and dashboards, which belong to the workspace |
| Test cases, runs, results and screenshots | Stars, watching and notifications |
| Wiki pages with their versions and files | AI suggestions nobody has decided on |
| The project plan, registers and budget | |

## When people work on both

- **It goes one way.** Nothing that changes on the other Trace comes back.
- **A field someone changed there stays.** The page lists those tickets and pages, so you can sort them out.
- **New on both sides?** If a number is taken there, yours gets the next free one, and the page says which. A mention of the old number in a
  text is not rewritten.
- **People are matched by email.** Someone who isn't a member there is left out of the ticket's assignee. Add them there and copy again.
- **Deleted here** means deleted there for links, criteria, files and work logs, unless they were changed there. Tickets, tests and pages stay.

## Technical notes

| | |
| --- | --- |
| Permissions | Workspace admin and Administer project here; workspace admin there |
| Web and API | `projects/CopyToTrace.tsx`; `apps/api/src/project-copy` (`tables.ts` says what is copied) |
| Tables | `project_copy_targets` here; `project_copies`, `project_copy_rows` there |
| Needs | `TRACE_SECRET_KEY` here, which encrypts the token |
| Sign-in | Your password is used once and not kept. Trace makes itself a token for that workspace, good for a year, and ends it when you disconnect. If you sign in with Google, Microsoft or SAML, paste a [token](people-and-security.md#tokens-for-scripts-and-agents) |
| Address | Public and https. The Mac app may also copy to a Trace on the same computer or network; on a server, name it in `WEBHOOK_EXTRA_HOSTS` |
| Limits | A file over 25 MB, or one row over 9 MB, is left out and named |
