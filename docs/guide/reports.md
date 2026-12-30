# Reports

[Guide index](README.md) · Next: [QA practice](qa-practice.md)

**Test Management > Reports** answers what is tested, what changed and who did what.

![Reports overview: status by feature, traceability and ticket coverage](../images/guide/reports.webp)

| Report | The question it answers |
| --- | --- |
| **Overview: status by feature** | Which part of the product is failing or untested? |
| **Overview: traceability** | For each story: its tests, their latest result, and the bugs they found |
| **Overview: ticket coverage** | Which tickets have no test at all? |
| **Release report** | How did testing go for this milestone or these runs, on one page? |
| **Cases that fail most** | Where do failures come back, and which tests are flaky? |
| **Bugs found** | How bad are the bugs from failed tests, where are they, and which are open? |
| **Tester workload** | What did each person test, and what is still waiting for them? |
| **Comparison for cases** | What changed between two or more runs? |
| **Property distribution** | How are cases spread by type, priority, review status, section and automation? |
| **Activity summary** | Cases written and changed, and results recorded, per day and per person |

![Comparison for cases: each case across five runs, with one marked Fixed](../images/guide/report-comparison.webp)

In **Comparison for cases**, choose the runs at the top. Cases that got worse are marked as regressions and those that
recovered as fixed. Tick the box to see only cases whose result changed.

## Release report

![A release report: percent passed, expected end, two charts, and the failed and blocked tests](../images/guide/release-report.webp)

1. Choose a milestone, or some runs, then **Show report**. A milestone's own page has it too.
2. **Print or save as PDF**, or **Save this report** with a name and a note.
3. Keep it to yourself or share it with everyone in the project.

A saved report keeps the numbers of that moment. **Update the numbers** takes today's. Only the person who saved it can
change or delete it.

## Cases that fail most

![Cases that fail most: how often each failed, its last results, the last message and open bugs](../images/guide/report-failing.webp)

The dots are the last results, oldest first. A case that switched three times or more may be flaky.

## Why it's there and what makes it easy

- **Nothing to fill in.** Reports read the results your team and CI already record.
- **An auditor's question takes one page**: requirement, test, result and bug in one row.

## Technical notes

| | |
| --- | --- |
| Permissions | Browse project |
| Web and API | `TestReports.tsx`, `test-insights`; `apps/api/src/testing`, `apps/api/src/test-insights` |
| Tables | `test_cases`, `test_results`, `case_items`, `criterion_coverage`, `history`, `test_reports` |
| Your own charts | [Custom dashboards](search-and-dashboards.md#dashboards) |
