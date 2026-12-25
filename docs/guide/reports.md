# Reports

[Guide index](README.md) · Next: [QA practice](qa-practice.md)

**Test Management > Reports** answers what is tested, what changed and who did what.

![Reports overview: status by feature, traceability and ticket coverage](../images/guide/reports.webp)

| Report | The question it answers |
| --- | --- |
| **Overview: status by feature** | Which part of the product is failing or untested? |
| **Overview: traceability** | For each story: its tests, their latest result, and the bugs they found |
| **Overview: ticket coverage** | Which tickets have no test at all? |
| **Comparison for cases** | What changed between two or more runs? |
| **Property distribution** | How are cases spread by type, priority, review status, section and automation? |
| **Activity summary** | Cases written and changed, and results recorded, per day and per person |

![Comparison for cases: each case across five runs, with one marked Fixed](../images/guide/report-comparison.webp)

In **Comparison for cases**, choose the runs at the top. Cases that got worse are marked as regressions and those that
recovered as fixed. Tick the box to see only cases whose result changed.

## Why it's there and what makes it easy

- **Nothing to fill in.** Reports read the results your team and CI already record.
- **An auditor's question takes one page**: requirement, test, result and bug in one row.

## Technical notes

| | |
| --- | --- |
| Permissions | Browse project |
| Web and API | `TestReports.tsx`; `apps/api/src/testing` |
| Tables | `test_cases`, `test_results`, `case_items`, `criterion_coverage`, `history` |
| Your own charts | [Custom dashboards](search-and-dashboards.md#dashboards) |
