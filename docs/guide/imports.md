# Moving from Jira and TestRail

[Guide index](README.md) · Next: [People, roles and security](people-and-security.md)

Bring your tickets, pages and tests across, keep working in the old tool for as long as you need, and sync again until
you switch.

![Imports and sync: a finished copy of a Jira project, saying what it added and what it left out](../images/guide/settings-imports.webp)

## From Jira Cloud

1. Make a project with the **same key** as in Jira, so tickets keep their numbers.
2. Open **Project settings > Imports and sync**. Enter your Jira address, email and an Atlassian API token.
3. **Copy the whole project** runs in the background with a progress bar. It carries on where it stopped after a restart.
4. Read the notes at the end. They say which statuses, types and components were added, and which people weren't members.
5. **Sync changes** later brings new tickets and updates changed ones. A field someone changed in Trace keeps the Trace value, and
   the run lists those tickets.

To try a slice first, use **pull a slice by JQL** with **Preview**, which changes nothing.

What comes across: epics, stories, tasks, bugs and your own types, statuses, sprints, versions, components, labels, parents,
acceptance criteria, due dates, people who are members, and the original dates. Story points and the earlier sprints of each ticket
come too, so [sprint reports](sprints.md#a-report-for-each-team-every-sprint) have a velocity from the first day. A copy made by an
older Trace gets what it lacks the next time you press **Sync changes**, which reads every ticket once more.

Comments come with their authors, times and replies, and descriptions keep their links, tables and formatting. Links between tickets
("blocks", "duplicates" and so on) are made once both tickets are here; a kind Trace doesn't have becomes "relates to". People who
aren't members keep their names on their tickets and comments. They can't sign in or be given new work until you
[add them](people-and-security.md) with the same email, and then those tickets are theirs.

What stays in Jira: attached files, comments that only some people may see, the change history and custom fields.

## From TestRail

On the same page, connect with a TestRail API key, pick a project and its suites, preview and import. Steps, sections, types and
priorities come across. Then import **runs and results** from the last 30, 90 or 365 days, or all time. Milestones become releases.

## From Confluence

See [Wiki](docs.md#bring-pages-from-confluence). It uses the Jira connection.

## No API access?

Upload a CSV export from Jira or TestRail at the bottom of the page. [`examples/`](../../examples) has a sample of each.

## Why it's there and what makes it easy

- **No big switch-over day.** Both tools can run side by side.
- **Nothing is written back.** Trace only reads from Jira, Confluence and TestRail, so trying it can't harm them.
- **Safe to run twice.** What was already imported is skipped or updated, never doubled.

## Technical notes

| | |
| --- | --- |
| Permissions | Workspace admin to connect; Administer project to import |
| Web and API | `Integrations.tsx`; `apps/api/src/import` (mapping in `mapping.ts`) |
| Tables | `jira_settings`, `testrail_settings`, `import_syncs`, `jira_links` |
| Needs | `TRACE_SECRET_KEY`, which encrypts the tokens |
| Settings | `TRACE_SYNC_BATCH`, `JIRA_EXTRA_HOSTS`, `TESTRAIL_EXTRA_HOSTS` |
| CLI | `trace jira-sync SHOP --wait`, `trace testrail-pull SHOP --project 3 --dry-run`, `trace import jira SHOP export.csv --dry-run` |
| Not supported | Jira Data Center, and writing back to any of them |
