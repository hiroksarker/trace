# Results from your test tools

[Guide index](README.md) · Next: [Test automation](test-automation.md)

Do you already have automated tests, in Playwright, Cypress, Selenium or another tool? Keep them as they are. After each run, one
command sends the results to Trace: every test becomes a test case, and every run a test run, next to the ones people do by hand.

![The page with a tool to choose, and the steps for it](../images/guide/tool-results.webp)

Find it in **Test Management**, under **Test automation** › **Results from your tools**. Choose your tool, and copy each step.
In a terminal, `trace tools` lists the tools and `trace tools cypress` shows the steps for one.

- [How it works](#how-it-works)
- [Playwright](#playwright)
- [Cypress](#cypress)
- [WebdriverIO](#webdriverio)
- [Selenium](#selenium)
- [Appium](#appium)
- [JUnit](#junit)
- [Pytest](#pytest)
- [Cucumber](#cucumber)
- [Robot Framework](#robot-framework)
- [Many files, one run](#many-files-one-run)
- [How Trace tells tests apart](#how-trace-tells-tests-apart)
- [Tests that ran more than once](#tests-that-ran-more-than-once)
- [Send a result to a test case you wrote](#send-a-result-to-a-test-case-you-wrote)
- [In CI](#in-ci)
- [When something goes wrong](#when-something-goes-wrong)

## How it works

1. **Your tool writes a report** in JUnit XML, a format that nearly every test tool can write.
2. **`trace upload` sends it.** Give it a file, a folder, or a pattern in quotes.
3. **Trace makes a run.** A test it has not seen becomes a test case, tagged `automated`. The next run finds it again.

The [`trace` command](../CLI.md#install-it) is one file with nothing else to install. It needs to know where Trace is and who is
sending: **Make a token for CI** on the page gives you the three settings to keep as secrets in your CI.

## Playwright

Browser tests in JavaScript or TypeScript.

1. Add the JUnit reporter to your settings. In `playwright.config.ts`:

   ```js
   reporter: [['junit', { outputFile: 'reports/junit.xml', includeRetries: true }]],
   ```

2. Run your tests.

   ```sh
   npx playwright test
   ```

3. Send the results to Trace.

   ```sh
   trace upload WEB reports/junit.xml
   ```

Checked with Playwright 1.63.

Good to know:

- A test that runs in several browsers is one test case. It fails when it fails in any of them, and says in which.
- For a test case for each browser, add includeProjectInTestName: true to the reporter.
- With includeRetries, a test that passed only on a second try is marked flaky. Leave it out if your Playwright doesn't know it.
- A test is the same test case here and in Tests in your code.

## Cypress

Browser tests in JavaScript or TypeScript.

1. Run your tests with the JUnit reporter. Cypress writes a file for each spec, and [hash] gives each its own name.

   ```sh
   npx cypress run --reporter junit --reporter-options "mochaFile=reports/junit-[hash].xml"
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB reports
   ```

Checked with mocha-junit-reporter 2.2, the reporter Cypress uses. Cypress itself is not run by us yet.

Good to know:

- Trace reads every file in the folder as one run.
- The same words in two spec files are two test cases: the spec file is part of what tells them apart.
- Cypress leaves skipped tests out of its report. Add includePending=true to the reporter options to see them.
- A test that Cypress tried again shows its last result only.

## WebdriverIO

Browser and mobile tests in JavaScript or TypeScript.

1. Install the JUnit reporter.

   ```sh
   npm install --save-dev @wdio/junit-reporter
   ```

2. Add it to your settings. In `wdio.conf.js`:

   ```js
   reporters: [['junit', { outputDir: './reports' }]],
   ```

3. Run your tests.

   ```sh
   npx wdio run wdio.conf.js
   ```

4. Send the results to Trace.

   ```sh
   trace upload WEB reports
   ```

Checked with WebdriverIO 10.3 with Mocha.

Good to know:

- WebdriverIO writes a file for each spec, named wdio-0-0-junit-reporter.log. Trace reads them as one run.
- A new browser version doesn't make new test cases: Trace tells tests apart by spec file and title, not by browser.
- A test that passed only on a second try is marked flaky.

## Selenium

Selenium drives the browser. The tool that runs your tests writes the results, so choose that one.

![Selenium, with a choice of what runs the tests](../images/guide/tool-results-selenium.webp)

### Selenium: Java with JUnit 5 and Maven

1. Run your tests. Maven writes a file for each test class, with nothing to set.

   ```sh
   mvn test
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB "target/surefire-reports/TEST-*.xml"
   ```

Checked with Selenium 4.27 for Java, JUnit 5.11, Maven Surefire 3.5.

### Selenium: Python with pytest

1. Run your tests and ask for a report.

   ```sh
   pytest --junitxml=reports/junit.xml
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB reports/junit.xml
   ```

Checked with Selenium 4.55 for Python, pytest 9.2.

### Selenium: Java with TestNG and Maven

1. Run your tests.

   ```sh
   mvn test
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB "target/surefire-reports/TEST-*.xml"
   ```

Checked with TestNG 7.10, Maven Surefire 3.5.

Good to know:

- With WebdriverIO or Cucumber, follow that tool's steps instead.
- The quotes matter: they let Trace find the files, so the command is the same on every computer.

## Appium

Appium drives the phone or the app. The tool that runs your tests writes the results, so choose that one.

### Appium: WebdriverIO

1. Install the JUnit reporter.

   ```sh
   npm install --save-dev @wdio/junit-reporter
   ```

2. Add it to your settings. In `wdio.conf.js`:

   ```js
   reporters: [['junit', { outputDir: './reports' }]],
   ```

3. Run your tests.

   ```sh
   npx wdio run wdio.conf.js
   ```

4. Send the results to Trace.

   ```sh
   trace upload WEB reports
   ```

Checked with Appium 3.9 through WebdriverIO 10.3, with a desktop browser. Not run on a phone by us yet.

### Appium: Python with pytest

1. Run your tests and ask for a report.

   ```sh
   pytest --junitxml=reports/junit.xml
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB reports/junit.xml
   ```

Checked with pytest 9.2. Not run with Appium by us yet.

### Appium: Java with JUnit 5 and Maven

1. Run your tests.

   ```sh
   mvn test
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB "target/surefire-reports/TEST-*.xml"
   ```

Checked with JUnit 5.11, Maven Surefire 3.5. Not run with Appium by us yet.

Good to know:

- The results look the same as without Appium: it has no report of its own.
- The same test on two phones is one test case, with the worst of its results.

## JUnit

Tests in Java or Kotlin.

### JUnit: Maven

1. Run your tests. Maven writes a file for each test class, with nothing to set.

   ```sh
   mvn test
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB "target/surefire-reports/TEST-*.xml"
   ```

Checked with JUnit 5.11, Maven Surefire 3.5.

### JUnit: Gradle

1. Run your tests. Gradle writes a file for each test class, with nothing to set.

   ```sh
   gradle test
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB build/test-results/test
   ```

From the tool's documentation. Not run by us yet.

Good to know:

- Each row of a test with parameters is its own test case, such as pricePerPizza(String, int)[2].
- To mark flaky tests, let Maven try again: <rerunFailingTestsCount>1</rerunFailingTestsCount> in the Surefire settings.
- Trace shows the method's name. A @DisplayName is not in Maven's report.

## Pytest

Tests in Python.

1. Run your tests and ask for a report.

   ```sh
   pytest --junitxml=reports/junit.xml
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB reports/junit.xml
   ```

Checked with pytest 9.2, also with pytest-xdist and pytest-rerunfailures.

Good to know:

- Each set of parameters is its own test case, such as test_item_price[Funghi-10].
- To send a result to a test case you wrote in Trace, name it in the test: record_property("test_id", "WEB-TC-4").
- A test that passed and whose clean-up failed is failed.
- An expected failure (xfail) shows as skipped, as pytest writes it.

## Cucumber

Scenarios in plain words, with steps in code.

### Cucumber: JavaScript

1. Run your scenarios with the JUnit format.

   ```sh
   npx cucumber-js --format junit:reports/junit.xml
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB reports/junit.xml
   ```

Checked with cucumber-js 13.3.

### Cucumber: Java with Maven

1. Add the JUnit plugin to your settings. In `src/test/resources/junit-platform.properties`:

   ```properties
   cucumber.plugin=junit:reports/cucumber-junit.xml
   ```

2. Run your scenarios.

   ```sh
   mvn test
   ```

3. Send the results to Trace.

   ```sh
   trace upload WEB reports/cucumber-junit.xml
   ```

Checked with Cucumber 7.20 for Java.

Good to know:

- Each scenario is a test case, and each row of an outline is one too.
- A scenario with a step that has no code yet is failed, and says which step.
- Give every feature its own name: two features with the same name and the same scenario are one test case.

## Robot Framework

Tests written with keywords.

1. Run your tests and ask for an xUnit file as well.

   ```sh
   robot --xunit xunit.xml --outputdir reports .
   ```

2. Send the results to Trace.

   ```sh
   trace upload WEB reports/xunit.xml
   ```

Checked with Robot Framework 7.5.

Good to know:

- Trace reads xunit.xml. Robot's own output.xml is another format, and is left out.
- A test with a template is one test case, whatever its rows.
- Keywords and tags are not in the xUnit file, so Trace shows the test and its error only.

## Many files, one run

Cypress, WebdriverIO, Maven and Gradle write a file for each spec, class or worker. Give `trace upload` all of them and they make
one run:

| You type | Trace reads |
| --- | --- |
| `trace upload WEB reports/junit.xml` | That file |
| `trace upload WEB reports` | Every `.xml` file in the folder and the folders in it, and WebdriverIO's `junit-reporter.log` files |
| `trace upload WEB "reports/**/*.xml"` | Every file the pattern matches. `**` stands for any folders |
| `trace upload WEB a.xml b.xml` | Both |

Put a pattern in quotes, so `trace` reads it and not your shell. In a folder or a pattern, a file in another format is left out and
named, such as Robot's `output.xml`. A file you name itself has to be a report.

## How Trace tells tests apart

Each test has a key, and a test case keeps it. The next run finds the test case by that key, so its history stays in one place.

| Tool | The key | Example |
| --- | --- | --- |
| Playwright | Spec file, then the titles | `menu.spec.ts > Pizza shop › shows the cart total` |
| Cypress | Spec file, then the whole title | `cypress/e2e/menu.cy.js > Pizza shop cart shows the cart total` |
| WebdriverIO | Spec file, then suite and test | `test/menu.spec.js > Pizza shop › shows the cart total` |
| JUnit, TestNG | Class, then method | `com.example.cart.CartTest > totalOfTwoPizzas` |
| Pytest | Module and class, then function | `tests.test_menu.TestMenu > test_has_three_items` |
| Cucumber | Feature, then scenario | `Pizza cart > Order two pizzas` |
| Robot Framework | Suite, then test | `Shop.Cart > Order Two Pizzas` |
| Any other | The report's `classname`, then its `name` | |

- **Rename a test or move its file** and Trace sees a new test. The old test case keeps its history.
- **Cypress and WebdriverIO** got their spec file into the key with this version. A test case that an earlier upload made is found
  under its old key and keeps its history.
- Cypress writes the whole path of a spec file. `trace upload` tells it from the folder you run it in, so the key is the same on
  your computer and in CI. Run it somewhere else? Add `--root`, with the folder the tests ran in.

## Tests that ran more than once

A test can be in one run several times: in two browsers, with several rows of data under one name, or tried again after it failed.
It stays one test case with the worst of its results, so a failure in one browser is never hidden by a pass in another.

| What the tool wrote | What Trace shows |
| --- | --- |
| Passed in Chromium, failed on mobile | Failed, and the message says where |
| Failed, then passed when the tool tried again (Playwright with `includeRetries`, Maven, Gradle, WebdriverIO) | Passed, marked **flaky** in the answer of `trace upload`, with what went wrong the first time |
| Failed every time | Failed |
| Passed, and the clean-up after it failed (pytest) | Failed |

Cypress, pytest-rerunfailures and Cucumber don't say in their report that a test was tried again, so such a test shows as passed.

## Send a result to a test case you wrote

Did a person write the test case first? Name it in the test, and the result goes there instead of making a new case:

- **In the name:** `WEB-TC-4 pays by card`.
- **In a property named `test_id`,** where the tool has properties. In pytest: `record_property("test_id", "WEB-TC-4")`.

A test that names a ticket, such as `WEB-12 pays by card`, shows on that ticket. `--items WEB-3,WEB-4` does that for a whole run.

## In CI

Send the results also when tests failed: those are the ones you want to see. For GitHub Actions:

```yaml
- run: npx playwright test
- if: ${{ !cancelled() }}
  run: trace upload WEB reports/junit.xml
  env:
    TRACE_URL: https://trace.example.com
    TRACE_INGEST_URL: https://trace-ci.example.com   # the results service, port 3001 on one computer
    TRACE_TOKEN: ${{ secrets.TRACE_TOKEN }}
    TRACE_WORKSPACE: ${{ secrets.TRACE_WORKSPACE }}
```

In GitHub Actions, GitLab, Bitbucket, CircleCI and Jenkins the run gets its name, such as `GitHub Actions #812`, and its commit
by itself. `--name` and `--commit` say otherwise. [The trace command](../CLI.md#in-ci) has the rest.

## When something goes wrong

| It says | Do this |
| --- | --- |
| `… is not JUnit XML` | The file is another format. Follow the steps for your tool above, which make it write JUnit XML |
| `no report files in …` | The tests wrote nowhere, or somewhere else. Look at the folder after a run |
| `no files match …` | Check the pattern, and that it is in quotes |
| `report has no test cases` | The tool ran no tests. Its own output says why |
| `no token` | Set `TRACE_TOKEN`, or run `trace login` |
| Every run makes new test cases | Something in the key changes each time. See [how Trace tells tests apart](#how-trace-tells-tests-apart) |

## Why it's there and what makes it easy

- **One place for every result.** Tests by hand and tests in code count towards the same coverage and the same release.
- **Nothing to change in your tests.** A reporter and one command.
- **The same steps everywhere:** on the page, in the terminal and here.

## Technical notes

| | |
| --- | --- |
| Permissions | Execute tests, to send results |
| Code | `services/internal/junit` reads the reports, `services/internal/ingest` makes the run, `services/cmd/trace/upload.go` finds the files, `apps/web/src/autotests/ToolResults.tsx` is the page |
| The steps | `apps/web/src/autotests/testTools.json`, with a copy for `trace tools` in `services/cmd/trace` |
| Checked against | A report that each tool wrote itself, in `services/internal/junit/testdata`. `scripts/tools-e2e.sh` sends them all to a running Trace |
| Tables | `test_runs`, `test_results` (`attempts` counts the tries), `test_cases` (`automation_key`) |
| Limits | 50 MB and 2,000 files in one upload |
| API | `POST /v1/projects/KEY/junit` on the results service: one report as the body, or a form with a file for each |
