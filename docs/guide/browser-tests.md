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

## Watch a run

![A run playing step by step](../images/guide/play-steps.webp)

Open a test in the run and choose **Play the steps**. It shows the screenshots one after another. Use the arrow keys to go
step by step.

## Why it's there and what makes it easy

- **A tester who doesn't code can automate a check**, and anyone can read it.
- **One case, two uses.** The same words work for a person and for the browser.
- **A picture of every step** shows what went wrong without running it again.

## Technical notes

| | |
| --- | --- |
| Permissions | Manage test runs |
| Reading steps | `apps/api/src/browser/steps.ts`: a list of patterns with unit tests. Add a phrase there |
| Runner | `apps/runner` (Node, `playwright-core`), and `POST /v1/runner/claim` |
| Tables | `browser_jobs`, `result_shots` |
| CLI | `trace browser-run SHOP --url https://staging.example.com --tag smoke --dry-run` |
| Settings | [Browser runner](../CONFIGURATION.md#browser-runner) |
