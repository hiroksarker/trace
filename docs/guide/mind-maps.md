# Mind maps

See what is tested, and what isn't, as a picture: a story, a feature or a run in the middle, and its tests on branches around it.

**Test Management**, then **Mind maps** in the sidebar. There are three, and each makes itself from what is already in Trace:

| Map | In the middle | On the branches |
| --- | --- | --- |
| [Feature map](#feature-map) | A feature, or the whole project | Its folders and test cases |
| [Story map](#story-map) | A story, epic or task | What it asks for, and the tests that check it |
| [Automation map](#automation-map) | An automated run | Its tests and their steps, or the pages of your app |

On every map:

- **The dot** on a test says how it went last: green passed, red failed, grey untested.
- **Choose a branch** to open or close it. A closed one shows how many tests it holds, in red when one of them failed.
- **Choose a test** to open it.
- Drag to move. Zoom with the buttons, or with Ctrl (⌘ on a Mac) and the wheel. **Show all** fits the whole map in view.

A map with more than 20 tests starts with its branches closed, so a big project is still easy to read.

## Feature map

![The Checkout feature: its folders as branches, and each test with its latest result](../images/guide/mind-feature.webp)

Pick a feature at the top, or **All features**. On the **Test cases** page, **Mind map** opens the folder you are in.

## Story map

![A story's criteria, what must never happen and open questions, with tests and drafts](../images/guide/mind-story.webp)

1. Search for a story, or choose **Mind map** beside **Tests** in a ticket.
2. Each acceptance criterion is a branch, with the tests that check it. **No test yet** marks one that nothing checks.
3. **Work out the logic with AI** reads the ticket, its parent, linked tickets and wiki pages. It adds the rules, what must never
   happen, questions to ask, and a draft test for each.
4. Choose a draft to read it, and accept or reject it. Nothing becomes a test case until you accept it.

An epic shows its stories and their tests. AI needs your team's Claude key: see [AI help](ai.md#turn-it-on).

## Automation map

![A run by feature, with the steps of the test that failed](../images/guide/mind-run.webp)

It opens with your newest automated run, from a browser or from CI. Choose another at the top.

- **By feature** shows each test. The number beside one opens its steps, and a failed test shows the step where it stopped.
- **By page of the app** shows which tests went to each page, for runs that opened pages.
- **While a run goes on**, the map fills in by itself and says what each test is doing.

A browser run has the same picture on its own page, under **Mind map**.

## Why it's there and what makes it easy

- **A gap is easy to miss in a list.** On the map, a criterion without a test is a branch that ends in a warning.
- **Nothing to draw or keep up to date.** The map is made from your tickets, tests and runs each time you open it.

## Technical notes

| | |
| --- | --- |
| Pages | `apps/web/src/mindmap`: `tree.ts` turns a feature, a ticket or a run into branches, `layout.ts` places them, `MindMap.tsx` draws them |
| API | `GET /v1/projects/:key/latest-results` (`apps/api/src/mind-map`). The rest comes from the routes of test cases, tickets, test designs and runs |
| AI | The same test design as [Generate from requirements](ai.md#generate-from-requirements), with its checks and drafts |
| Tables | None of its own. It reads `test_cases`, `test_results`, `test_designs` and `ai_drafts` |
