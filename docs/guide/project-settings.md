# Project settings

[Guide index](README.md) · Next: [Wiki](docs.md)

Each project can follow its own way of working. **Project settings**, at the bottom left, has a tab for each
part. Changing them needs the **Administer project** permission.

## Workflow

![Workflow: the statuses in board order, each in a stage](../images/guide/settings-workflow.webp)

1. Name your statuses the way the team speaks: Spec review, Ready for QA, UAT, In prod.
2. Put each in one of five **stages**: Backlog, To do, In progress, In review, Done.
3. Limit a status to some issue types under **All types**, or make it a **side status**. A side status, such as
   Blocked, can be entered from anywhere, and the ticket goes back to where it was.

**Why stages exist:** dashboards, readiness, agents and automation read the stage, never the name. You can
rename or add statuses without breaking a report.

### Rules for moving a ticket

![Transitions: which status may move to which, who may move, and what must be true first](../images/guide/settings-transitions.webp)

Off by default. Tick **Enforce transitions in this project**, then set:

- **From and to**: which moves exist. **Step by step** and **Allow every move** fill the grid for you.
- **Who**: the roles that may move a ticket into a status.
- **Only when**: someone is assigned, all subtasks are done, no bug is open, every criterion has a test, its
  tests passed, the move has a note, it has a link, fields are filled in, or checklists are ticked.

The ticket shows only the moves you can make and says why the others are closed. The board, the CLI, agents
and automation all get the same answer.

## Issue types

![Issue types, each based on epic, story, task or bug](../images/guide/settings-issue-types.webp)

Add your own, such as QA Subtask or Customer Ask. Each is **based on** Epic, Story, Task or Bug, so reports still
understand it. Tick **Subtask** for types that sit under a ticket, and **Above epics** for a level such as Initiative.

## Fields, forms and checklists

![Fields & checklists: the Create form for one type, field by field](../images/guide/settings-fields.webp)

- **Create form**: for each type, which fields the Create window shows, their order, which are required and what
  they start with. With Jira connected, **Copy from Jira** brings a project's create screens over.
- **Custom fields**: text, paragraph, number, pick list, several choices, link, date or person. Search them by
  name, such as `"Customer impact" = High`.
- **Checklists**, such as a Definition of Ready, are ticked on the ticket and can hold back a status.
- **Resolutions** say why finished work finished: Done, Duplicate, Won't Fix and your own.

Required fields are asked for in the Create window only. The one-line add boxes, automation, imports and the
API don't ask for them.

## Limits and sprints

![Limits & sprints: tickets per person, and the statuses that count as finished](../images/guide/settings-limits.webp)

Set how many tickets one person should hold at once; the board warns when someone is over. If your releases
don't line up with sprints, choose which statuses count as finished for the sprint.

## Components

![Components with a description and a lead](../images/guide/settings-components.webp)

The parts of your product. A ticket can be in several. A component's **lead** gets its new tickets that nobody
was assigned.

## The other tabs

| Tab | Guide |
| --- | --- |
| People, Permissions | [People, roles and security](people-and-security.md) |
| Test case rules | [Test cases](test-cases.md#rules-and-review) |
| Result statuses | [Test runs](test-runs.md#your-own-result-statuses) |
| Repositories | [GitHub and code](github.md) |
| Imports and sync | [Moving from Jira and TestRail](imports.md) |

## Delete a project

![Delete project: a field to type the project's key in](../images/guide/delete-project.webp)

An admin of the project opens **Delete project** and types its key. Its tickets, test cases, runs, Wiki pages and files
go with it, for everyone. **This can't be undone**: after it, only a [backup](../INSTALL.md#day-to-day) of the whole server has them.
Agents and scripts can't do it. The audit log keeps who deleted it, and how many tickets and test cases it had.

## Technical notes

| | |
| --- | --- |
| Web | `Workflow.tsx`, `Transitions.tsx`, `IssueTypes.tsx`, `WorkRules.tsx`, `create/FormEditor.tsx`, `Components.tsx` |
| API | `apps/api/src/workflow`, `work-rules`, `issue-types`, `components` |
| Tables | `workflow_states`, `workflow_transitions`, `item_types`, `custom_fields`, `create_forms`, `checklists`, `item_checks`, `components` |
| Example | `scripts/seed-ownership-workflow.sh` sets up a full workflow with Dev, Review and QA subtasks |
| CLI | `trace workflow SHOP > workflow.json`, edit it, `trace workflow-set SHOP < workflow.json`; the same for `issue-types` |
