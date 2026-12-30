# Test runs and results

[Guide index](README.md) · Next: [Browser tests in plain English](browser-tests.md)

A run is a set of cases tested together, by hand, by CI or in a browser. All three show in one place.

## Overview

![The Test Management overview: 14 days of results, milestones, open runs and activity](../images/guide/test-overview.webp)

## Start a run

1. Open **Test runs & results**, then **Add test run**.
2. Choose the cases: all of them, one feature, a story or epic, or a sprint or release.
3. Choose a milestone and who tests, then start.

![A run: 40% passed, tests by folder, and one failed test with its steps](../images/guide/test-run.webp)

Click a test and record **Passed**, **Blocked**, **Retest** or **Failed**, with a comment and the time it took.
Every result is kept, so a test that failed and then passed shows both. A failed test **files a bug** with its
steps, message, story and release already filled in.

Tests are grouped by folder, each with how far it is. Click a folder to close it. Search, or show only **My tests**,
another person's or those nobody has. **Focus on this run** hides everything else on the page.

Tick several tests to give them one result or one tester. **Rerun** starts again with every test or only those not
passed. A closed run can't change.

### Test with the keyboard

With a test open, one key gives its result and opens the next test that needs one:

| Key | Does |
| --- | --- |
| `P` `F` `B` `R` | Passed, Failed, Blocked, Retest |
| `J` `K` or the arrows | The test below or above |
| `Ctrl` or `⌘` and `Enter` | In the comment: saves the result with it, and goes to the next |

**Undo** takes the last one back.

### What to test first

![Test first: a retest whose bug was fixed is at the top, with the reasons beside each test](../images/guide/run-first.webp)

**Test first** puts the tests likeliest to fail at the top and says why: a bug found by it was fixed or is still open,
it failed last time, it keeps switching, it never ran or not for a while, or its case is critical. Fixed rules decide,
so it needs no AI and no setup.

### Activity, progress and defects

![Progress: 65% done, the expected end, 44 minutes of work left, and a line of tests left per day](../images/guide/run-progress.webp)

- **Activity**: results per day, and each result with who gave it.
- **Progress**: tests left per day, the expected end and the work left. The end comes from how many tests finish on a
  day of testing, and skips the weekdays your team doesn't test. The work left comes from how long the tests took
  before, or the case's estimate. After 3 days without results it says so instead of guessing a date.
- **Defects**: the bugs filed from this run, open and worst first.

## Tests with rows of data

![A test with four rows of data: two cards passed, one failed and one is still to test](../images/guide/run-rows.webp)

A case with [test data](test-cases.md#test-data) repeats for each row. Click a row to see the steps with its values, then
add its result. The test passes when every row has passed, and one failed row fails it. **Give every row one result**
fills them all in at once.

A run keeps the rows it started with, so changing the case later doesn't change old results.

## Test plans

![A test plan with one run for each browser](../images/guide/test-runs.webp)

**Add test plan** starts several runs together, such as one for each browser or tester. The plan shows their
combined progress and closes as one.

## Todo

![Todo: the tests one person still has to run](../images/guide/test-todo.webp)

The tests assigned to each person that still need a result.

## Milestones

![Milestones: each release with its runs and combined progress](../images/guide/milestones.webp)

Milestones are your [releases](releases.md), with every run that tests them.

![One milestone: percent done, expected end, work left and its runs](../images/guide/milestone.webp)

Click a milestone to see its runs together: activity, progress and defects as for one run, its tickets with whether
their tests pass, and a [release report](reports.md#release-report). A test that was run again in a rerun counts once,
with its newest result.

## Results from CI

Upload a JUnit XML report from Playwright, Cypress, pytest, Jest or anything else that writes one:

```sh
trace upload SHOP results.xml --name "CI #812" --commit "$GITHUB_SHA" --items SHOP-3
```

or without the CLI:

```sh
curl -X POST "http://localhost:3001/v1/projects/SHOP/junit?name=CI%20%23812&commit=$GITHUB_SHA&items=SHOP-3" \
  -H "Authorization: Bearer $TRACE_TOKEN" -H "X-Trace-Workspace: $WORKSPACE" --data-binary @results.xml
```

Each test matches a case by its automation key. A test Trace hasn't seen becomes a new case tagged `automated`.
Put a ticket's key in a test's name, or in `--items`, and its result shows on that ticket.

## Why did it fail?

![Failure triage: five failures in four groups, each with a likely cause and a button to file it](../images/guide/test-triage.webp)

**Group failures by cause** sorts a run's failures by their error and gives each group a likely cause, from the
message and the test's past results:

| Cause | Typical sign |
| --- | --- |
| Product bug | A check on the product's behaviour failed, and it passed before |
| Test bug | A locator, a fixture or the test's own code broke |
| Environment | Connection refused, timeouts, a full disk, 502 and 503 answers |
| Flaky | It keeps switching between passed and failed |

File one bug for a problem instead of one for each test. Anything that isn't a product bug is filed as a task.
No AI is needed. **Review with AI** is optional.

## Which tests should I run?

**Pick tests for a change** takes the files a pull request changes and ranks the tests most likely to catch a
problem, with the reason for each. In CI:

```sh
git diff --name-only origin/main | trace picks SHOP --keys
```

prints automation keys for your test runner's filter.

## Your own result statuses

![Result statuses: the five built in, and two added by the team](../images/guide/settings-result-statuses.webp)

Add statuses such as Flaky or Expected failure in **Project settings > Result statuses**, and say which built-in
one each counts as. Pass rates and readiness keep working.

## Technical notes

| | |
| --- | --- |
| Permissions | Manage test runs to add, assign and close; Execute tests to record results and file bugs |
| Web | `Runs.tsx`, `TestRun.tsx`, `RunPlans.tsx`, `TestPicks.tsx`, `TestManagement.tsx`, `test-insights` |
| API | `apps/api/src/testing`, `triage` (`classify.ts`), `picks` (`score.ts`), `test-insights` (`insight.ts`: forecast and test first) |
| CI | `services/cmd/ingest`, `services/internal/junit` (Go), reports up to 50 MB |
| Tables | `test_runs`, `test_results`, `run_plans`, `result_statuses`, `run_triage`, `commit_files` |
| Events | `test_run.completed`, `test_run.triaged`, `test_result.failed`, `test_result.blocked`, `test_result.passed`, `defect.created` |
| Triage and picks | Fixed rules. The patterns and weights are constants at the top of `classify.ts` and `score.ts` |
