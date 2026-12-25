# Boards

[Guide index](README.md) · Next: [Backlog, sprints and Scrum](sprints.md)

A board shows the running sprint, or all open work, as cards you drag from status to status.

![The board of the running sprint, with its goal, points and five columns](../images/guide/board.webp)

## Use it

1. Open the project, then **Board**.
2. Drag a card to another column to move it. A card you may not move goes back, with the reason.
3. Click a card to open the ticket.
4. Narrow the cards by text or component. Tick **Show subtasks**, where a sprint has them, to see them as cards.

The strip on top has the sprint's goal, days left and points done. Changes by other people appear by themselves.

## Rows across the board

![The board in rows, one for each person](../images/guide/board-rows.webp)

Pick **Rows by assignee**, **by epic** or **by priority** beside the filters. Each person, epic or priority gets a row,
with the work that has none last. Jira calls these swimlanes.

1. Drag a card to another row to change its assignee, epic or priority. Drop it in another column too, and both change.
2. Click a row's name to fold it away.

A subtask stays under its story, so moving it to another epic's row changes only its column. Your browser remembers the choice.

## More than one board

![A QA board with its own columns, showing stories and bugs only](../images/guide/board-qa.webp)

Developers and testers rarely need the same view, so a project can have several boards. Pick one from the list
beside the filter. Each has its own filter and columns, and a column can hold several statuses.

![Board settings: name, filter, sprint or open work, and columns](../images/guide/board-settings.webp)

Admins open **Board settings** with the gear:

1. **Filter** is a [search](search-and-dashboards.md), such as `component = Payments`. Empty means all work.
2. **Shows** picks the running sprint (Scrum) or open work in any sprint (Kanban).
3. **Columns** are one per status, or your own. Dropping a card in your own column gives it that column's first status.
4. A column can have a work-in-progress limit. The board warns when it is over; it never blocks anyone.

## How long work takes

![The Flow report: average time in each status](../images/guide/flow.webp)

**Flow report** shows how long tickets stay in each status over 7 to 90 days, and which came back to a status
they had left, such as a second trip through review. Use it in a retrospective to see where work waits.

## Why it's there and what makes it easy

- **One set of tickets, many views.** A QA board is a filter over the same work, so it can't go out of date.
- **The board knows the rules.** Moves follow the project's [workflow](project-settings.md#workflow), and the
  CLI, agents and automation get the same answer.
- **Limits advise, people decide.**

## Technical notes

| | |
| --- | --- |
| Permissions | Transition work items to move cards; Administer project to change boards |
| Web | `App.tsx`, `BoardSettings.tsx`, `FlowReport.tsx` |
| API | `apps/api/src/boards`, `apps/api/src/workflow` |
| Tables | `boards`, `workflow_states`, `workflow_transitions` |
| CLI | `trace boards SHOP`, `trace board SHOP "QA board"`, `trace board-add SHOP "QA board" --query 'type = bug'` |
| Without sprints | A project with no sprints shows open work and work done in the last two weeks |
