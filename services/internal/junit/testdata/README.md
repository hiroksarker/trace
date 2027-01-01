# Reports the tools wrote

Every file here was written by the tool itself, running small tests against a made-up pizza shop on 1 January 2027. The parser's
tests read them, and `scripts/tools-e2e.sh` sends them to a running Trace.

One thing was changed by hand: Maven writes the settings of the computer it ran on at the top of each file, and that block was
taken out of the five files that had it. Nothing else was edited.

| Folder | Written by | What really ran |
| --- | --- | --- |
| `playwright` | Playwright 1.63, in two projects, `chromium` and `mobile` | 8 tests in each: 5 passed, 1 flaky, 1 failed, 1 skipped. `default.xml` has no options, `with-project.xml` has `includeProjectInTestName`, `retries.xml` has `includeRetries` |
| `cypress` | mocha-junit-reporter 2.2 with Mocha 11, the reporter Cypress uses. **Not Cypress itself:** its download was not reachable | 8 tests in two spec files: 5 passed, 1 flaky, 1 failed, 1 skipped. The reporter leaves the skipped one out and shows the flaky one as passed. `switched` has `testCaseSwitchClassnameAndName` |
| `webdriverio` | WebdriverIO 10.3 with Mocha, `@wdio/junit-reporter`, its own file names | 8 tests in two spec files: 5 passed, 1 flaky, 1 failed, 1 skipped |
| `appium` | Appium 3.9 through WebdriverIO, driving a desktop Chromium. **Not a phone:** there was none | The same 8 tests |
| `pytest` | pytest 9.2. `xunit2.xml` is the default, `xunit1.xml` has `junit_family=xunit1`, `reruns.xml` has pytest-rerunfailures | 14 tests: 9 passed, 2 failed, 1 failed in its clean-up, 1 skipped, 1 expected to fail. One of the failed passes when run again |
| `selenium-pytest` | Selenium 4.55 for Python with pytest, in Chromium | 10 tests: 7 passed, 2 failed, 1 skipped |
| `junit5-maven` | JUnit 5.11 with Maven Surefire 3.5 and `rerunFailingTestsCount` 1, a file for each class | 12 tests: 8 passed, 1 flaky, 1 failed, 1 threw, 1 disabled |
| `selenium-junit5` | Selenium 4.27 for Java with JUnit 5 and Maven, in Chromium | 7 tests: 4 passed, 1 failed, 1 threw, 1 disabled |
| `testng` | TestNG 7.10 with Maven Surefire. `TEST-TestSuite.xml` is Surefire's, `junitreports` is TestNG's own, `testng-results.xml` is TestNG's other format, which Trace does not read | 12 tests: 8 passed, 2 failed, 2 skipped |
| `robotframework` | Robot Framework 7.5 with `--xunit`. `output.xml` is Robot's own format, which Trace does not read | 8 tests: 6 passed, 1 failed, 1 skipped |
| `cucumber-js` | cucumber-js 13.3, `--format junit` | 11 scenarios: 6 passed, 1 flaky, 1 failed, 1 skipped, 1 with a step that waits, 1 with a step that has no code. Two have the same feature and name |
| `cucumber-jvm` | Cucumber 7.20 for Java, `junit` plugin | 8 scenarios: 6 passed, 1 failed, 1 with a step that has no code |
