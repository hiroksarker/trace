# Tickets

[Guide index](README.md) · Next: [Boards](boards.md)

A ticket (a "work item") is an epic, story, task, bug, subtask or one of your project's own types. Its page
holds what to build, how it is tested, what broke and which code changed.

## Create one

![The Create window: summary, description with formatting, status, priority and links](../images/guide/create.webp)

1. Press <kbd>C</kbd> or **Create** in the top bar.
2. Choose the project and type at the top, then write a summary. Only the summary is needed, unless your
   project asks for more.
3. Write the description as you would a document: type `/` for blocks (lists, tables, panels, code), `@` for
   people, and paste pictures straight in.
4. Tick **Create another** to keep the window open for the next one.

Each issue type can have its own form. See [Project settings](project-settings.md#fields-forms-and-checklists).

## Read and change it

![A story: description, attachments, checklists and subtasks on the left, its fields on the right](../images/guide/ticket.webp)

The work is on the left and its fields are on the right. Click a value to change it; there is no edit mode for
the whole page.

- **Status**, at the top right, offers only the moves you may make, and says why the others are closed.
- **My pinned fields** keeps the fields you use most on top. Only you see your pins.
- **Checklists**, such as a Definition of Done, are ticked on the ticket and can hold back a status.
- **Attachments** sort into images, documents and videos. Drop a file anywhere on the page to add it.
- **Subtasks** show a progress bar, and their status, priority and person change in place.
- The icons at the top watch, star, copy the link, clone, or widen the page to full screen.

## Talk about it

![Activity: a comment that mentions a teammate, a reaction and a reply](../images/guide/ticket-activity.webp)

**Activity** has **Comments**, **History** (who changed what, with the old and new value) and **Work log**.
Press <kbd>M</kbd> to comment, reply in a thread, mention people with `@`, and react. Log time as `2h 30m`; a
day counts as 8 hours.

With an [AI key](ai.md), Trace can suggest a reply, write a status update, summarise a long thread or improve
the description. Nothing is saved until you save it.

### Undo a change

![The History of a ticket, with Undo beside each change](../images/guide/ticket-undo.webp)

Under **Activity > History**, **Undo** sets back what one change did, such as a wrong assignee or due date. If something newer changed
the same field, Trace asks first. Undo is a normal edit: it needs the same permission, follows the workflow and shows in the
history. Comments, files and logged work have their own buttons.

## See its tests

![The Tests part of a story: failing first, with the run and the message](../images/guide/ticket-tests.webp)

- **Acceptance criteria** say what "done" means. Link each one to the test cases that cover it. One with no
  test says so.
- **Tests** lists every case for this ticket with its latest result, failing first, and where the result came
  from: a manual run, CI, TestRail or the browser runner.
- **Bugs found** lists bugs filed against it, with severity and status.

## See its code

![The Development panel, with commits, a merged pull request and a commit that may belong here](../images/guide/ticket-development.webp)

Branches, commits, pull requests, builds and deployments that name the ticket show here by themselves.
See [GitHub and code](github.md).

## Epics, links and parents

![An epic: its child stories with subtasks done and open bugs, and what it blocks](../images/guide/epic.webp)

- An **epic** groups stories, tasks and bugs. **Subtasks** go under a story, task or bug. A type can also sit
  above epics, such as Initiative.
- **Link** any two tickets, across projects too: blocks, relates to, duplicates, clones, causes, or was found in.

## Why it's there and what makes it easy

- **You can answer "is it really done?" on one page.** Status, criteria, tests, bugs and code sit together.
- **Every change has a name on it.** The history says which person, agent or rule did it, and what the value was before.
- **Nothing to learn for Jira users.** The layout, the types and the shortcuts are where they expect them.

## Technical notes

| | |
| --- | --- |
| Permissions | Create work items, Edit work items, Transition work items; commenting needs only Browse project |
| Limits | Title 300 characters; attachment 25 MB |
| Web | `StoryPanel.tsx`, `ticket/`, `create/`, `editor/` |
| API | `apps/api/src/work-items`, `activity`, `issue-types`; for example `GET /v1/items/SHOP-2`, `PATCH /v1/items/SHOP-2` |
| Tables | `work_items`, `acceptance_criteria`, `work_item_links`, `item_comments`, `item_attachments`, `item_worklogs`, `history` |
| CLI | `trace show SHOP-2`, `trace add SHOP "Title" --type story`, `trace move SHOP-2 in_review` |
| Events | `work_item.created`, `work_item.updated`, `work_item.linked`, `work_item.claimed`, `work_item.released` |
