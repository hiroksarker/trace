# Browser tests in plain English

[Guide index](README.md) · Next: [Test automation](test-automation.md)

Write steps the way you would tell a tester, and Trace follows them in a real browser.

![A browser run: every step with its time and a screenshot, and one failed case](../images/guide/browser-run.webp)

## Use it

1. Write a [test case](test-cases.md) with steps like those below.
2. In **Test runs & results**, choose **Set up a run**. Give your app's address, and the cases or a tag.
3. **Preview** shows how each step was read. Fix anything it couldn't read.
4. Start it. A runner opens Chromium, follows the steps and reports each one with a screenshot.

| Step you write | What happens |
| --- | --- |
| `Go to /login` | Opens the page |
| `Type "ann@example.com" into "Email"` | Fills the field with that label or placeholder |
| `Click "Sign in"` | Clicks the button, link or tab with that text |
| `Select "Visa" from "Card type"` | Picks from a list |
| `Check "Remember me"`, `Uncheck "Remember me"` | Ticks or clears a box |
| `Press Enter` | Presses a key |
| `Wait for "Order placed"`, `Wait 2 seconds` | Waits, up to 30 seconds |
| `See "Welcome back"`, `Should not see "Error"` | Checks the text on the page |
| `Page looks like "Checkout"` | Compares the page with the [picture you approved](test-automation.md#visual-changes) |
| `URL contains /orders`, `Title is "Orders"` | Checks the address or title |

Join steps with "then", a semicolon or a new line. Quotes name what is on the page, as a person sees it.

A case with [test data](test-cases.md#test-data) runs its steps once for each row, one after another, up to 200 steps in all.
It stops at the first row that fails, and the message shows that row's values.

Tests can also send [API requests](test-automation.md#test-an-api), use values such as `{{password}}`, and run in
[suites on a schedule](test-automation.md).

With an [AI key](ai.md), a step such as "Sign in as Ann" is rewritten into these forms and shown as **Read by AI
as**. A step nobody can read blocks the case. Trace never guesses.

## Start a runner

The runner is a separate program, so it can sit wherever it can reach both Trace and your app:

```sh
docker compose --profile runner up -d       # set RUNNER_TOKEN and RUNNER_WORKSPACE in .env first
```

The [Mac app](../MAC-APP.md) has one built in and needs none of this.

The token's owner needs **Execute tests** in a project to run its cases.

Start as many as you like. Each takes one case at a time and two never take the same one.

## Watch the tests run

![A run at work: the pages opened so far, and the test that is typing a coupon in the cart](../images/guide/test-map-live.webp)

A run that opens web pages has a **Map** beside its **List**. It fills in while the tests run:

- **Each page** the tests opened is there once, with a picture. Pages that differ only by an id, such as `/orders/12` and
  `/orders/13`, are one page.
- **Lines** show which page led to which. A line is red when a test that took it failed.
- **Marks** on a page show what was clicked, typed in or checked. Point at one to see what it is.
- **A dot with the test's name** shows where each running test is now. The bar at the bottom says what it is doing.
- **Failed here** marks the page where a test stopped.

![The map of a finished run, with one page where a test failed](../images/guide/test-map.webp)

Point at a test in the list to see only its path, and choose it to open its result. Drag to move the map, zoom with the
buttons or with Ctrl (⌘ on a Mac) and the wheel, or choose a page to see it large. After that, **Follow the run** keeps
the running test in view again.

The map is for web pages. A run with only API requests has none, and runs from before this feature show as a list.

## Watch the video

![A video of a test, at the step that failed](../images/guide/play-steps.webp)

Open a test in the run and choose **Watch the video**. It starts just before the step that failed. The marks under it are
the steps: choose one, or use the arrow keys, to jump. Trace keeps the videos of the last five runs of each test. For an
older run, **Play the steps** shows its screenshots one after another.

Values marked secret show as dots when they are typed.

## Find out why a test failed

![A failed test: the likely cause, what the server answered and the button that copies a fix prompt](../images/guide/why-it-failed.webp)

- **Newly failed** means the test passed the time before, against the same address. The top of the run also counts what is
  still failing and what is fixed.
- **Likely cause** says whether to look at the app, the test or the environment, and why Trace thinks so. It comes from
  rules, so it needs no AI key. Check it before you act on it.
- Under the failed step are the **requests that failed** and the **errors the page wrote** while the step ran.
- **Copy fix prompt** copies the steps, the errors and the likely cause. Paste it into the coding agent that has your code.
  At the top of the run you can copy one for every failure together.

## Why it's there and what makes it easy

- **A tester who doesn't code can automate a check**, and anyone can read it.
- **One case, two uses.** The same words work for a person and for the browser.
- **A video and a picture of every step** show what went wrong without running it again.

## Technical notes

| | |
| --- | --- |
| Permissions | Manage test runs |
| Reading steps | `apps/api/src/browser/steps.ts`: a list of patterns with unit tests. Add a phrase there |
| Runner | `apps/runner` (Node, `playwright-core`), and `POST /v1/runner/claim` |
| Tables | `browser_jobs`, `result_shots`, `result_videos`, `result_moves`, `run_pages` |
| The map | The runner sends each move to `POST /v1/runner/jobs/:id/moves`, and one picture of each page. `GET /v1/runs/:ref/map` puts them together (`apps/api/src/browser/run-map.ts`) |
| Videos | Chromium records and encodes them itself, so the runner needs no other program. `RUNNER_VIDEO=off` turns them off |
| Private data | The map keeps a page's path without what follows the `?`, and the name of a field but not what was typed. A failed request is kept without what follows the `?` in its address, and without its body |
| CLI | `trace browser-run SHOP --url https://staging.example.com --tag smoke --dry-run` |
| Settings | [Browser runner](../CONFIGURATION.md#browser-runner) |
