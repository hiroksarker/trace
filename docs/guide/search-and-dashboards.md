# Search and dashboards

[Guide index](README.md) · Next: [GitHub and code](github.md)

## Search

Type words in the search box to find tickets by text, or write a **TQL** query. TQL is Trace's version of Jira's JQL.

![Search: stories in SHOP that aren't done and aren't fully tested](../images/guide/search.webp)

```
type = story AND status != done AND coverage != full ORDER BY priority DESC
assignee = me AND status IN (todo, in_progress)
state = "Ready for QA" AND component = Payments
text ~ "checkout" AND updated >= -7d
```

Name a query to save it, and tick **Share with team** to show it to everyone. Saved queries are in the **Filters** menu.

| Fields | Notes |
| --- | --- |
| `type`, `issuetype`, `subtask` | `type` is the base: epic, story, task, bug. `issuetype` is your own name, such as `"QA Subtask"` |
| `status`, `state`, `resolution` | `status` is the stage: backlog, todo, in_progress, in_review, done. `state` is your own status name |
| `priority`, `severity` | none to urgent; minor, major, critical |
| `assignee`, `reporter`, `qa` | An email, `me`, or `IS EMPTY` |
| `claimed`, `claimedby` | Tickets an agent or a person has claimed |
| `project`, `release`, `sprint`, `component`, `labels` | By name; `project` by key |
| `key`, `parent`, `epic`, `linked` | By ticket, such as `epic = SHOP-1` |
| `title`, `description`, `text` | `~` means "contains"; `text` looks in both |
| `created`, `updated`, `due`, `statuschanged` | A date, or relative: `-7d`, `+3d` |
| `coverage` | `none`, `partial` or `full`: how many of its criteria have a test |
| `subtasksdone`, `opensubtasks`, `openbugs` | About what is under the ticket |
| `"Any custom field"` | In quotes, such as `"Customer impact" = High` |

Operators are `=`, `!=`, `~`, `!~`, `>`, `<`, `>=`, `<=`, `IN (…)`, `IS EMPTY` and `IS NOT EMPTY`, joined with `AND`, `OR`,
`NOT` and brackets. A mistake is pointed out with the character where it starts.

The same language filters boards, feeds dashboards, fills live lists in the Wiki and sets the conditions in automation.

## Dashboards

![A dashboard: counts, progress, a sprint burndown, top work, readiness and test runs](../images/guide/dashboard.webp)

1. Open **Dashboards > View all dashboards**, then **New dashboard**.
2. Add widgets. Each shows a preview first:

| Widget | Shows |
| --- | --- |
| Number | How many tickets match a query |
| Breakdown | Matching tickets grouped by one field |
| Open over time | Tickets open each day; a burndown when the query is a sprint |
| List | The top tickets a query finds |
| Test runs | Results of a project's recent runs |
| Release readiness | The go or no-go score |

3. Share it with the workspace or keep it private. **Make it my start page** opens it when you sign in.

## Why it's there and what makes it easy

- **Learn one language, use it everywhere.**
- **It can ask about tests.** `coverage = none` finds untested stories, which a tool that only tracks tickets can't.
- **Charts open what is behind them.** Click a number to see the tickets.

## Technical notes

| | |
| --- | --- |
| Permissions | Browse; results leave out projects you can't see |
| Web | `Search.tsx`, `CommandMenu.tsx`, `Dashboards.tsx` |
| API | `apps/api/src/query` (`tql.ts` parses a query into SQL with numbered parameters, so a value never becomes SQL), `apps/api/src/dashboards` |
| Tables | `saved_queries`, `dashboards` |
| CLI | `trace search 'type = bug AND status != done'`, `trace dashboards` |
| Add a field | One entry in `FIELDS` in `tql.ts`, and a test in `tql.test.ts` |
