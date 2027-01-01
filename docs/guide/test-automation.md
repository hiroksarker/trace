# Test automation

[Guide index](README.md) · Next: [Reports](reports.md)

Let Trace run your tests: in suites, on a schedule, against any environment. It can walk through your app and draft the
first tests, [plan them from your code](#test-plan-from-your-code), or run the ones that are [in your code](#tests-in-your-code).

![Automated tests: how many passed, the latest runs, what runs next and the runners](../images/guide/autotests.webp)

Find it in **Test Management**, under **Test automation**. You need a [runner](browser-tests.md#start-a-runner), the
program that opens the browser. The Mac app has one built in.

## Start in five minutes

1. **Environments** › **Add environment**: your app's address, and the test account it needs.
2. **Explore an app**: a runner walks through it. Tick the drafted tests you want and choose **Add tests**.
3. **Test suites** › **Add suite**: name it, such as Smoke, and choose its tests by tag or one by one.
4. **Run** it. The run opens with every step as it is done.
5. **Schedules** › **Add schedule**: every hour, day, week or month.

## Environments

![Two environments with their values](../images/guide/environments.webp)

An environment is where your app runs, such as staging. Tests use its values by name: `Type "{{password}}" into
"Password"`. The same test then works on every environment.

Tick **Secret** for a password or key. It is stored encrypted, never shown again, and hidden in messages and screenshots.
Anyone who can run tests can use it in a test, as with secrets in a CI tool, so give it an account made for testing.

`{{random}}` is always there: a new value for each test, for names that must be unique.

### A site that asks before it opens

Some sites, often staging, open a small window of the browser that wants a user and a password before you see any page. Write
them under **Login the browser asks for** in the environment, and choose that environment when you explore or run tests.

![Exploring stopped at a site that asks for a login, with a button to add it](../images/guide/explore-login.webp)

**Add the login** opens the environment, ready to fill in.

![An environment with the login its site asks the browser for](../images/guide/environment-login.webp)

- The password is stored encrypted and never shown again. The runner gives it to that site only, not to others a page loads from.
  If you change the address to another site, Trace asks for the password again.
- A sign-in form on a page of your app is something else. Use the values and [a test that signs in](#sign-in-once) for that.
- It is not part of **Download as Playwright**, and not used by tests in your own code. Set `httpCredentials` there yourself.
- The runner has to be as new as Trace. Update Trace on its computer, and start it again.

## Explore an app

No tests yet? Give a runner the address. It opens every page it can reach, up to 50, and Trace shows which tests each
part of each page can have. It opens pages only: it presses no buttons and sends no forms.

![A page with its parts numbered, and the tests that are possible in each](../images/guide/explore-app.webp)

1. Open **Explore an app**, choose where the app runs and the page to start at, and choose **Explore**. To see pages behind
   a sign-in, name a test that signs in under **Follow this test first**.
2. Watch the map grow, page by page. The runner follows links, and then the pages in the app's `sitemap.xml` that no link
   leads to.

   ![The map of an app while a runner walks through it](../images/guide/explore-live.webp)

3. Choose a page on the map. Its picture has a number on each part: a menu, a form, a table, a list. Beside it are the tests
   for that part. Point at one to see what it touches.
4. Some tests end with a button the runner never pressed, so they say **Needs an answer**. Write the text the page should show
   then, such as `Order placed`.
5. Tick the tests you want, choose **Add**, and then **Run**. Until you add one, it is only a draft.

| Mark | Means |
|---|---|
| **Must**, **Should**, **Could** | How much the test matters: sending a form comes before how a page looks |
| **The same as on …** | A menu or footer that is on every page is tested once |
| A green outline or tick | A test case has this already, also after you explore again |

**Test flows** go over several pages, the way a visitor does. Each is drawn on the pages it goes over before it ever ran.

![A flow from the front page to a placed order, drawn on the pages it goes over](../images/guide/explore-flows.webp)

**Problems** lists broken links, script errors and failed requests.

With an [AI key](ai.md), **Draft journeys with AI** writes longer tests from what the runner saw. Trace leaves out any that
name a button or page that isn't there. A draft becomes a test case only when you add it.

## Tests in your code

Do you already have tests in a git project? Trace finds them, runs them on your own computer, and shows them like any other
run: live screens, videos, the map and why one failed. Nothing in your code changes.

1. Open **Tests in your code**. Under **Connect your computer**, say which folder holds your git projects, and paste the command
   in a terminal.
2. Tick one project or several, and choose **Add**. The runner reads their tests. None runs yet.
3. Tick the tests you want, or none for all of them, and choose **Run**. One run can hold tests of several projects.

![Choosing git projects from a folder on this computer](../images/guide/code-projects.webp)

![The tests in two git projects, with their last results](../images/guide/code-tests.webp)

![Playwright tests from a git project while they run](../images/guide/code-run.webp)

| Tool | Listed and run | Live screens, video, map |
| --- | --- | --- |
| Playwright | Yes | Yes, without changing your settings |
| Vitest, Jest | Yes | No, as they open no page. You see results and errors |
| Cypress | Not yet: Trace says that it is there | |

Another tool, or tests that run in CI? [Send their results](test-tools.md) instead: that works for any tool.

Good to know:

- Trace uses the tools installed in the project. When one is missing it says so; run `npm install` there and read the tests again.
- Trace never sees the code itself: only the names of tests, their files, their results, and what the browser showed. A
  [test plan](#test-plan-from-your-code) adds what the pages say and hold.
- **Only you** can choose from the projects on your computer. After you add one, everyone who can manage test runs in this Trace
  project can run its tests **on your computer**, as you. They can't change what a test does.
- Each test becomes a test case the first time it runs, in a folder named after its project and file. One that CI already reports
  under the same name keeps its test case.
- Each run reads the code again first, so it takes what is in the folder now, saved or committed.
- Tests wait when your computer is off, and start when the runner is back.
- No tests in the code yet? Choose **Plan tests from the code** beside the project. Or start the app and choose **Look at the
  running app**: Trace fills in the address it most likely answers at, and [drafts the first tests](#explore-an-app).

## Test plan from your code

Trace can work out which tests a web app needs from its code. The runner on your computer reads which pages there are, what can
be filled in and pressed, which rules the forms have, and what the app says then. That becomes a plan: use cases, tests with a
goal, and steps. It takes a few seconds and needs no AI.

1. Add your git project under **Tests in your code**, and choose **Make a test plan** beside it.
2. Read the plan. Each step is something to **do** (a square) or to **check** (a circle), and names the line of code it comes
   from.
3. Start your app. Choose where it runs, tick some tests or none for the whole plan, and choose **Run**.

![A test plan by use case. The open test failed at the check whose rule was taken out of the code](../images/guide/code-plan.webp)

A failed test shows the check that didn't hold, and the line of code that promised it. **Must**, **Should** and **Could** say what
matters most.

**Map** shows what belongs together: the files, the pages they make, and the tests that go there. Point at a file to see which
tests a change to it touches.

![Files, pages and tests, joined by lines that say how each test went](../images/guide/code-plan-map.webp)

Choose a page to see which of its rules and buttons have a test.

![The Checkout page on the map: its tests, its rules and its button](../images/guide/code-plan-page.webp)

- **Edit** changes the title, goal, use case or steps. **Leave out** takes a test out of the plan. Both stay when the code is read
  again.
- **Read the code again** after a change brings new tests in, and marks those the code no longer calls for.
- **Needs an answer** means that the code doesn't say what the page shows at the end, often because a server decides. Write what it
  should be, and the test can run.
- Tests that sign in type `{{user}}` and `{{password}}`. Put both in the [environment](#environments) you choose.
- A test becomes a test case the first time it runs, in a folder for the project and use case. Change the steps in the test case and
  yours are the ones that run.
- Pages are drawn from the code until a run has opened them. Then you see how they looked.

It reads React Router, Next.js, Vue Router, Nuxt, SvelteKit and plain HTML. It follows what the code says, so it can't know what
only a server knows, and it takes the words of the app as they are now: read the plan before you trust it. For what it misses,
[explore the running app](#explore-an-app).

Trace gets file names and line numbers, page addresses, and the names, rules and messages of what is on the pages. The code itself
stays on your computer.

## Test suites

![Editing a suite: its environment, its tag and its tests](../images/guide/suite-edit.webp)

A suite can take every test with a tag, tests you pick, or both. Browser and API tests can share one.

- **Check steps** shows whether a runner can follow each test, and starts nothing.
- **Download as Playwright** gives you the suite as a code file you own. Values come from the environment, as `TEST_USER`.

### Sign in once

![A suite that signs in once with a test](../images/guide/suite-sign-in.webp)

Name a test that signs in under **Sign in once with this test**. The runner follows it first in every run, and all the other
tests start signed in. They need no sign-in steps, run faster, and your app sees one sign-in instead of twenty.

- If signing in fails, the other tests are marked blocked and say why. It isn't tried again, so the account isn't locked.
- The sign-in stays in the runner's memory until its next run. It is never sent to Trace.
- Keep a test that signs out in another suite: it can end the sign-in for the rest.
- An app that keeps its sign-in only for one tab (in session storage) has to sign in in each test.

## Schedules

![Three schedules, one of them paused](../images/guide/test-schedules.webp)

Pick a time zone, and an end date if you like. A finished run tells your [chat apps and rules](apps-and-automation.md) as any run does.

Trace skips a turn while the run before is still waiting. It pauses a schedule after 10 runs in a row without one passing
test, and says why.

## Healed steps

![A button renamed from Log in to Sign in, waiting for a person](../images/guide/heals.webp)

Someone renames "Log in" to "Sign in". The runner finds the button again, carries on and tells you. **Update the test**
puts the new name in the test case. **Keep the old name** means you won't be asked about that name again.

Only the names of buttons and fields are healed, never what a test expects to see. Turn it off for a suite with **Heal steps**.

## Visual changes

![The cart as approved next to the cart now, with the changed part outlined](../images/guide/visual-changes.webp)

Some mistakes are only seen: a button that moved, a colour that is gone, text on top of text. Add this step to any test:

| Step you write | What happens |
| --- | --- |
| `Page looks like "Checkout"` | Compares what is on the screen with the approved picture of that name |
| `Full page looks like "Checkout"` | The whole page, also what you scroll to |
| `Page looks like "Cart", ignoring "Total" and "Date"` | Covers those parts first, for what changes every time |

1. The first run takes the picture and passes. It waits in **Visual changes** until you **Approve** it.
2. When the page looks different later, the test fails, and the steps after it still run.
3. Compare the two side by side or with the slider, then decide. **Approve the new look** if you meant it. **It's a bug** keeps
   the old picture, and the test fails until the page is right again.

![The slider: the approved page on the left, the page now on the right](../images/guide/visual-slider.webp)

Tiny differences in how a letter is drawn are left out. Fonts still differ between a Mac and a Linux computer, so run
these tests on one kind of runner. Trace tells you when the two pictures came from different ones.

## Test an API

Write the steps in plain English, on their own or between browser steps:

| Step you write | What happens |
| --- | --- |
| `Send POST /api/orders with {"pizza": "Margherita"}` | Sends a request. GET, PUT, PATCH and DELETE work too, and a long body can go in the step's test data |
| `Set header "Authorization" to "Bearer {{apiKey}}"` | Sends the header with every request after it |
| `Status is 201`, `Response takes under 500 ms` | Checks the answer |
| `Response "total" is 25`, `Response contains "placed"` | Checks what it says |
| `Save response "id" as "orderId"` | Keeps a value for later steps, as `{{orderId}}` |
| `Cleanup: send DELETE /api/orders/{{orderId}}` | Runs at the end even if a step before it failed |

![An API test's steps, with what each request answered](../images/guide/api-run.webp)

## In CI

Stop a pipeline when a suite fails:

```sh
trace suite-run WEB Smoke --environment Staging --wait
```

It prints the failures and exits with 1 unless every test passed.

## Why it's there and what makes it easy

- **Tests that run by themselves** find a break before your users do.
- **No code to look after.** Tests stay readable, and a renamed button doesn't stop them.
- **You decide.** Drafts and healed names wait for a person, and you can leave with your tests as Playwright code.

## Technical notes

| | |
| --- | --- |
| Permissions | Manage test runs for suites, schedules, environments and exploring. Manage test cases to accept drafts, healed names and pictures. Execute tests for the runner's token |
| Code | `apps/api/src/test-automation`, `apps/api/src/browser`, `apps/web/src/autotests`, `apps/runner` |
| Code on your computer | The runner starts only the project's own `playwright test`, `vitest run` and `jest`, in the folders given with `--projects`, without the Trace token. Playwright's trace, kept in a folder of the runner's own, gives the screens, the map and the video. The newest runner with a name takes the work |
| Tables | `runner_folders`, `code_projects`, `code_tests`, `test_suites`, `test_suite_cases`, `suite_schedules`, `test_environments`, `app_explorations`, `exploration_drafts`, `exploration_pictures`, `step_heals`, `test_pictures`, `browser_runners` |
| CLI | `trace suites WEB`, `trace suite-run WEB Smoke --wait` |
| Runner | Update it with Trace: an older one isn't given API steps, values, explorations, pictures to compare, or tests that start signed in |
| Comparing | [pixelmatch](https://github.com/mapbox/pixelmatch), open source, inside the runner. Pictures stay in your database |
| Settings | Secrets need [`TRACE_SECRET_KEY`](../CONFIGURATION.md). Admins can turn the pages off in Settings |
