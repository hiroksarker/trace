#!/usr/bin/env bash
# Sends the report of every test tool in services/internal/junit/testdata to a running Trace with `trace upload`, and
# checks what Trace made of each: how many tests, how many passed, failed, were skipped and were flaky, that a second
# upload makes no new test cases, that a test can name its test case, and that a case made under an old key is found again.
# Prints a table of the results, and fails if one is not as the tool's own run says (testdata/README.md).
#
# Usage: API=http://localhost:3000 INGEST=http://localhost:3001 scripts/tools-e2e.sh
# Needs a Trace that lets a new account sign up (a fresh one, or ALLOW_SIGNUP=true), curl, jq and Go.
set -euo pipefail
cd "$(dirname "$0")/.."
API=${API:-http://localhost:3000}
INGEST=${INGEST:-http://localhost:3001}
DATA=services/internal/junit/testdata
BIN=$(mktemp -d)
trap 'rm -rf "$BIN"' EXIT
(cd services && go build -o "$BIN/trace" ./cmd/trace)

S=$(curl -fsS -X POST "$API/v1/auth/signup" -H 'content-type: application/json' \
  -d "{\"email\":\"tools$RANDOM$RANDOM@example.com\",\"name\":\"Tools check\",\"password\":\"$(openssl rand -base64 18)\",\"workspaceName\":\"Tools check\"}")
export TRACE_URL=$API TRACE_INGEST_URL=$INGEST TRACE_TOKEN=$(echo "$S" | jq -r .token) TRACE_WORKSPACE=$(echo "$S" | jq -r .workspace.id)
# The run's name comes from the table below, not from a CI system this happens to run in.
unset GITHUB_ACTIONS GITLAB_CI BITBUCKET_BUILD_NUMBER CIRCLECI JENKINS_URL

call() {
  curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' -H "authorization: Bearer $TRACE_TOKEN" -H "x-trace-workspace: $TRACE_WORKSPACE" ${3:+-d "$3"}
}

wrong=0
n=0
echo "| Tool | What was uploaded | Files | Tests | Passed | Failed | Skipped | Flaky | New cases | Again | |"
echo "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"

# check NAME "FILES" "tests passed failed skipped flaky files new" [flags for trace upload]
# FILES is what is typed after `trace upload KEY`, from the testdata folder. "new" is how many test cases the first
# upload makes. Each tool gets a project of its own, so the numbers are its own.
check() {
  local name=$1 files=$2 want=$3
  shift 3
  n=$((n + 1))
  local key=${KEY:-T$n}
  call POST /v1/projects "{\"key\":\"$key\",\"name\":\"$name\",\"access\":\"open\"}" >/dev/null
  if [ -n "${BEFORE:-}" ]; then $BEFORE "$key"; fi
  # $files is left unquoted on purpose: it can be several paths, and a pattern in it is for trace to read.
  local out again got
  set -f
  out=$(cd "$DATA" && "$BIN/trace" upload "$key" $files --name "$name" "$@" 2>/dev/null)
  again=$(cd "$DATA" && "$BIN/trace" upload "$key" $files --name "$name, again" "$@" 2>/dev/null)
  set +f
  got=$(echo "$out" | jq -r '[.total, (.counts.passed // 0), (.counts.failed // 0), (.counts.skipped // 0), (.flaky | length), .files, .createdCases] | join(" ")')
  local mark=ok
  if [ "$got" != "$want" ] || [ "$(echo "$again" | jq -r .createdCases)" != 0 ]; then
    mark="**WRONG**, wanted $want"
    wrong=$((wrong + 1))
  fi
  set -- $got
  echo "| $name | \`$files\` | $6 | $1 | $2 | $3 | $4 | $5 | $7 | $(echo "$again" | jq -r .createdCases) new | $mark |"
  LAST=$out
}

check "Playwright, two browsers" "playwright/default.xml" "8 6 1 1 0 1 8"
check "Playwright, a case for each browser" "playwright/with-project.xml" "16 12 2 2 0 1 16"
check "Playwright with includeRetries" "playwright/retries.xml" "8 6 1 1 1 1 8"
check "Cypress's reporter, a file for each spec" "cypress/default" "7 6 1 0 0 2 7" --root /tmp/fixtures-js/cypress
check "Cypress's reporter, names the other way round" "cypress/switched/*.xml" "7 6 1 0 0 2 7" --root /tmp/fixtures-js/cypress

# A case that an upload before this change made for a WebdriverIO test, with the browser's version in its key.
old_case() { call POST "/v1/projects/$1/cases" '{"title":"shows three pizzas on the menu","steps":[{"action":"Open the menu","expected":"Three pizzas"}],"automationKey":"chrome.159_0_8154_112.linux.Pizza_shop > shows three pizzas on the menu"}' >/dev/null; }
BEFORE=old_case check "WebdriverIO, .log files, with a case under its old key" "webdriverio" "8 6 1 1 1 2 7"
check "Appium through WebdriverIO" "appium" "8 6 1 1 1 2 8"

# Four cases a person wrote. The pytest report has a test that names the fourth: record_property("test_id", "SHOP-TC-4").
written() { for t in "Menu lists pizzas" "Cart adds a pizza" "Cart shows its total" "Checkout is recorded"; do call POST "/v1/projects/$1/cases" "{\"title\":\"$t\",\"steps\":[{\"action\":\"Do it\",\"expected\":\"It works\"}]}" >/dev/null; done; }
KEY=SHOP BEFORE=written check "pytest, with a test that names SHOP-TC-4" "pytest/xunit2.xml" "14 9 3 2 0 1 13"
PYTEST=$LAST
check "pytest, xunit1" "pytest/xunit1.xml" "14 9 3 2 0 1 14"
check "pytest with pytest-rerunfailures" "pytest/reruns.xml" "14 10 2 2 0 1 14"
check "Selenium with pytest" "selenium-pytest/junit.xml" "10 7 2 1 0 1 10"
check "JUnit 5 with Maven, a file for each class" "junit5-maven/TEST-*.xml" "12 9 2 1 1 3 12"
check "Selenium with JUnit 5" "selenium-junit5" "7 4 2 1 0 1 7"
check "TestNG with Maven" "testng/TEST-*.xml" "12 8 2 2 0 1 12"
check "Robot Framework, the folder with output.xml in it" "robotframework" "8 6 1 1 0 1 8"
check "Cucumber for JavaScript" "cucumber-js/junit.xml" "10 6 3 1 0 1 10"
check "Cucumber for Java" "cucumber-jvm/cucumber-junit.xml" "8 6 2 0 0 1 8"

echo
# The test that named SHOP-TC-4 put its result on that case, which a person wrote.
run=$(echo "$PYTEST" | jq -r .run)
named=$(call GET "/v1/runs/$run" | jq -r '[.results[]? // .tests[]? | select((.caseRef // .ref // "") == "SHOP-TC-4") | .status] | join(",")' 2>/dev/null || true)
if [ "$named" = passed ]; then
  echo "The pytest test that names SHOP-TC-4 put its result on that case: passed."
else
  echo "**WRONG**: SHOP-TC-4 has \"$named\" in $run, wanted passed."
  wrong=$((wrong + 1))
fi

# A file that was named itself and is another format is refused, with words that say what to do.
if said=$(cd "$DATA" && "$BIN/trace" upload SHOP robotframework/output.xml 2>&1); then
  echo "**WRONG**: Robot's output.xml was taken."
  wrong=$((wrong + 1))
else
  echo "Robot's output.xml alone is refused: \`$said\`"
fi

echo
if [ "$wrong" -gt 0 ]; then
  echo "$wrong wrong"
  exit 1
fi
echo "All $n uploads are as the tools' own runs say."
