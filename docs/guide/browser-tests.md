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
| `Empty "Search"` | Takes out what is in a field |
| `Check "Remember me"`, `Uncheck "Remember me"` | Ticks or clears a box |
| `Click "Delete" in the row with "Latte"` | Clicks the one that shares a row, card or section with that text. Works for typing, ticking, pointing and seeing too |
| `Double-click "Latte"`, `Right-click "Latte"`, `Hover over "Account"` | What a mouse does besides clicking |
| `Upload "prices.csv" to "Import"` | Gives a file to a field or button. Trace makes the file: a small picture (png, jpg), a pdf, or a text file with what you put in the step's test data |
| `Accept the pop-up`, `Dismiss the pop-up`, `Answer the pop-up with "Ann"` | Says what to do with the browser's own pop-up. Write it before the step that opens one |
| `Use a phone screen`, `Use a tablet screen`, `Use a screen of 1440 x 900` | Changes the size of the page. It stays that way for the rest of the test |
| `Scroll to "Reviews"`, `Scroll to the bottom` | Loads what a page shows only when you get there |
| `Press Enter` | Presses a key |
| `Wait for "Order placed"`, `Wait 2 seconds` | Waits, up to 30 seconds |
| `See "Welcome back"`, `Should not see "Error"` | Checks the text on the page |
| `Page looks like "Checkout"` | Compares the page with the [picture you approved](test-automation.md#visual-changes) |
| `URL contains /orders`, `Title is "Orders"` | Checks the address or title |

![The video of a test that used a phone screen and accepted a pop-up](../images/guide/kitchen-run.webp)

A phone screen changes the size of the page, not the browser: it doesn't act as a touch screen. A test follows one browser
tab.

Join steps with "then", a semicolon or a new line. Quotes name what is on the page, as a person sees it.

A case with [test data](test-cases.md#test-data) runs its steps once for each row, one after another, up to 200 steps in all.
It stops at the first row that fails, and the message shows that row's values.

Tests can also send [API requests](test-automation.md#test-an-api), use values such as `{{password}}`, and run in
[suites on a schedule](test-automation.md).

A test that runs against a public site may open and request only public addresses. The machine the runner is on, and private or
internal networks, are refused, so a step can't turn the shared runner into a probe of services it isn't testing. A test whose own
site is a local or internal address (handy for development) is exempt: it may reach internal addresses, because that is the point.

With an [AI key](ai.md), a step such as "Sign in as Ann" is rewritten into these forms and shown as **Read by AI
as**. A step nobody can read blocks the case. Trace never guesses.

## Start a runner

The runner is a separate program that opens the browser. The [Mac app](../MAC-APP.md) has one built in and needs none of this.

![Connect a runner: where it runs, the command to paste, and Trace waiting for it](../images/guide/connect-runner.webp)

1. In **Automated tests**, choose **Connect a runner**.
2. Choose where it runs. **On this computer** uses your Chrome and reaches an app at `localhost`. **In Docker** keeps running in the
   background; there, an app on the same computer is at `host.docker.internal`.
3. **Make the command**, and paste it in a terminal in the folder where Trace is installed. The page says when the runner is there.

The command holds a token that runs tests as you. Trace shows it once.

The token's owner needs **Execute tests** in a project to run its cases.

A runner follows up to three tests at the same time, each in its own browser window ([`RUNNER_PARALLEL`](../CONFIGURATION.md#browser-runner)
says how many). Tests must not lean on each other: one that needs an order makes its own. Start as many runners as you like; two
never take the same test.

## Watch the tests run

![Four tests at work, each on its own screen, and those that are done](../images/guide/test-screens-live.webp)

A run opens on **Screens**: one for every test, live while it runs. Failed tests stay above those that passed.

- **Live** tests show what is on their page now, the step they are at and what they do. Choose one to watch it large, with its
  steps beside it. When it ends, its video opens.
- **Finished** tests play their video when you point at them. **Play all videos** plays every one. Choose a test to go through its video
  step by step, and **Open the result** for the cause and the errors.
- **Full screen** is made for a second monitor or a wall.

![One test, watched large while it runs](../images/guide/test-watch.webp)

![A finished run in full screen, with every video playing](../images/guide/test-screens.webp)

## See where they went: the map

![A run at work: the pages opened so far, and the test that is typing a coupon in the cart](../images/guide/test-map-live.webp)

A run that opens web pages also has a **Map**. It fills in while the tests run:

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

## See where a test failed, and run it again

![A failed test at the top of its run: the step it stopped at, the page, the likely cause and the button to run it again](../images/guide/failed-test.webp)

Failed tests are at the top of a run, each with:

- **The step it failed at**, the two before it and the first one it never came to. Under the step is what was wrong.
- **The page** it was on and a picture of it. For a test from your own code, also the file and line.
- **Watch it fail**, which plays the video from just before that step, and **See every step**.

**Run this test again** starts a new run with only that test. It runs the same way: same address, environment, sign-in and steps, or
the same test in your code. Steps you changed since run as they are now. With more than one failure, **Run these 3 again** takes all
of them. The tests that passed don't run, so they place no more orders.

The failed test then says where it ran again and how that went. While it waits or runs, it can't be started a second time from that run.

A test that needs one before it to pass can fail when it runs alone. If your Playwright project has retries or a setup project,
those still run too.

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
| Tables | `browser_jobs`, `result_shots`, `result_videos`, `result_moves`, `run_pages`, `live_screens` |
| The map | The runner sends each move to `POST /v1/runner/jobs/:id/moves`, and one picture of each page. `GET /v1/runs/:ref/map` puts them together (`apps/api/src/browser/run-map.ts`) |
| Screens | The runner sends the newest picture of each running test about once a second to `POST /v1/runner/jobs/:id/screen`. `live_screens` keeps only that one, and it is deleted when the test ends |
| Videos | Chromium records and encodes them itself, so the runner needs no other program. `RUNNER_VIDEO=off` turns them off |
| Private data | The map keeps a page's path without what follows the `?`, and the name of a field but not what was typed. A failed request is kept without what follows the `?` in its address, and without its body |
| Run again | `POST /v1/runs/:ref/rerun-tests` (`apps/api/src/browser/rerun.service.ts`). The new run keeps the old one in `rerun_of` |
| CLI | `trace browser-run SHOP --url https://staging.example.com --tag smoke --dry-run` |
| Settings | [Browser runner](../CONFIGURATION.md#browser-runner) |
