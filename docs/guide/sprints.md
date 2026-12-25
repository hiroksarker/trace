# Backlog, sprints and Scrum

[Guide index](README.md) · Next: [Releases and readiness](releases.md)

The backlog is the ranked list of what to do next. Sprints take work from the top of it.

![The backlog: product goal on top, the running sprint, and rows with points and refinement](../images/guide/backlog.webp)

## Plan

1. Open **Backlog** and drag tickets into order. The order is kept for everyone, and the board follows it.
2. Give each one **story points** in the box at the end of its row.
3. Fix rows that say **Needs refinement**. A ticket is ready once it has points and a description, and a story
   also has acceptance criteria. Hover to see what is missing.
4. Drag tickets into a planned sprint. Its header compares the points with your **velocity**, the average of
   the last three sprints.
5. **Start sprint** asks for a goal and dates, and warns about tickets that aren't refined.

The quick filters (people, version, epic, type, label) narrow every sprint and the backlog together.

## During the sprint

![The Summary of the running sprint: work by status, points done, recent activity](../images/guide/summary.webp)

**Summary** shows the running sprint only: what was completed, updated and created this week, what is due soon,
the work by status, points done, open bugs and test results. Every number opens the list behind it.

## Finish and learn

**Complete sprint** leaves finished work in the sprint and asks where the rest goes: the next sprint, a new one
or the backlog. Then come the two Scrum events that most tools leave out:

- **Sprint Review**: was the goal met, partly met or not, and what did stakeholders say?
- **Retrospective**: what went well, what to improve, and what the team commits to. Each improvement becomes a
  task labelled `retro-action`, and the next **Start sprint** lists those still open.

![Past sprints: each goal and its verdict, review notes, retrospective and improvements](../images/guide/sprint-past.webp)

**Past sprints**, at the foot of the backlog, keeps all of it, with how often the goal was met.

The **Product Goal** above the backlog is the one thing the sprints work toward. Mark it achieved or abandon it
before setting the next; earlier goals stay in its history.

## A report for each team, every sprint

![The sprint report of one team: highlights, velocity, capacity, the last sprint and the plan](../images/guide/sprint-report.webp)

**Sprint reports** in the sidebar fills in the page many teams write by hand each sprint. For each team it shows:

| Section | What it answers |
| --- | --- |
| Highlights | What needs attention: too much planned, too many production bugs, tickets carried over again, tickets without points |
| Velocity | Points planned and finished in recent sprints, and the average |
| Capacity | Points available, less carried-over work, planned work, production bugs and unplanned work. What remains should be 0 |
| Last sprint | What was finished, what was not and what was taken out. While you plan ahead, this is the sprint still running |
| This sprint | The plan, grouped into carried over, planned, production bugs and unplanned |
| People | Each person's tickets and points |
| Notes | Anything the tickets can't say, such as days off |

### Set it up once

1. Open **Sprint reports > Teams and layout** and choose **Add a team**.
2. Pick its people. For a QA team, match tickets by QA assignee instead of assignee. A team can also have a filter, such as
   `component = Payments`, for work that isn't assigned yet.
3. Type a capacity, or leave it empty to use the team's velocity. **Set aside** keeps part of it free for production bugs and
   unplanned work.
4. Under **What the report shows**, hide or reorder sections, choose the ticket columns, set the two targets and say which
   bugs count as production bugs.

![Teams and layout: which sections and columns to show, the targets, and what a production bug is](../images/guide/sprint-report-layout.webp)

### Each sprint

1. Before planning, choose the planned sprint at the top. It lists what the running sprint still has open, says whether the plan
   fits once that carries over, and shows how many more points there is room for.
   ![Planning ahead: what the running sprint still has open, and whether the next plan fits](../images/guide/sprint-report-next.webp)

2. Click the capacity to change it for this sprint only, when someone is away.
3. The report follows the tickets during the sprint. When the sprint is completed it is **kept as it was**, so later edits don't
   change it. **Rebuild** works it out again if a ticket was wrong.
4. **Copy for Confluence** copies tables with links that paste into Confluence, Google Docs or an email. **Print or PDF** puts
   each team on its own page.

![All teams side by side, and which tickets count for more than one team](../images/guide/sprint-report-teams.webp)

A ticket counts for every team it matches, so a story can be Web's to build and QA's to test. Work that no team matches is
listed under **No team**, so nothing goes missing. Without teams, the report covers the whole project.

## Why it's there and what makes it easy

- **Improvements don't get lost.** They become tickets rather than notes nobody reopens.
- **"Ready" is checked, not argued about.** The refinement mark uses the same three rules for every ticket.
- **The sprint report writes itself.** The sums come from the tickets, so nobody copies points into a table or gets one wrong.
- **It stays fast.** The backlog loads 100 tickets at a time and searches on the server.

## Technical notes

| | |
| --- | --- |
| Permissions | Edit work items to rank and size; Manage releases and sprints to start and complete sprints and set the goal, teams, capacity and report layout. Everyone who can open the project can read reports |
| Points | 0 to 40 in the list, or any value up to 999 |
| Rule | One running sprint per project, unless Jira brings more |
| Unplanned | Not in the sprint when it started. For sprints from Jira, created after the start day |
| Not counted | Subtasks, whose points belong to their parent |
| Web | `Backlog.tsx`, `Scrum.tsx`, `Dashboard.tsx`, `sprint-report/` |
| API | `apps/api/src/projects` (`sprints.ts`, `scrum.ts`), `apps/api/src/sprint-reports` (`report.ts` holds the rules) |
| Tables | `sprints`, `product_goals`, `work_items`, `sprint_items`, `teams`, `team_members`, `sprint_team_plans`, `sprint_reports` |
| Settings | Statuses that count as finished for the sprint: Project settings > Limits & sprints |
