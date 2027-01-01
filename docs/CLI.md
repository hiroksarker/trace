# The `trace` command and AI agents

Work with Trace from a terminal, a script or CI, and let AI agents work in it.

- [Install it](#install-it)
- [Sign in](#sign-in)
- [Daily work](#daily-work)
- [Testing](#testing)
- [In CI](#in-ci)
- [Use it in scripts](#use-it-in-scripts)
- [AI agents](#ai-agents)
- [When something goes wrong](#when-something-goes-wrong)
- [Every command](reference/CLI.md)

## Install it

One file, with nothing else to install.

**From a release:** when a [release](https://github.com/hiroksarker/trace/releases) has these files, download the one for your computer:

| Computer | File |
| --- | --- |
| Mac with an M chip | `trace-darwin-arm64` |
| Mac with Intel | `trace-darwin-amd64` |
| Linux | `trace-linux-amd64` or `trace-linux-arm64` |
| Windows | `trace-windows-amd64.exe` |

On a Mac or Linux, make it runnable and put it on your path. Use your file's name:

```sh
chmod +x trace-linux-amd64 && sudo mv trace-linux-amd64 /usr/local/bin/trace
```

**From the code,** with [Go](https://go.dev/dl/) installed:

```sh
cd services && go build -o ~/bin/trace ./cmd/trace
```

## Sign in

The command signs in with a **token**. There are two kinds:

| Kind | For | In the history |
| --- | --- | --- |
| `personal` | You, on your computer | Your name |
| `agent` | A program: CI, a script, an AI agent. It works in one workspace only | `agent:<name>` |

Make one with your password. Trace shows it once:

```sh
API=http://localhost:8080
SESSION=$(curl -s $API/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"your password"}' | jq -r .token)
WS=$(curl -s $API/v1/me -H "authorization: Bearer $SESSION" | jq -r '.workspaces[0].id')
curl -s $API/v1/tokens -H "authorization: Bearer $SESSION" -H 'content-type: application/json' \
  -d "{\"name\":\"claude\",\"kind\":\"agent\",\"workspaceId\":\"$WS\"}"
```

Then:

```sh
trace login --url http://localhost:8080 --token trc_...
trace whoami
```

Keep a token like a password. It lasts a year unless you send `expiresInDays`. To end one, `DELETE /v1/tokens/<id>`.

## Daily work

```sh
trace next WEB --claim                 # take the most important ticket nobody has
trace show WEB-12                      # read it: criteria, tests, history
trace add WEB "Checkout page" --type story --criterion "Shows the total" --criterion "Card payment works"
trace update WEB-12 --state "Ready for QA"
trace search 'type = bug AND status != done ORDER BY priority DESC'
```

| To | Run |
| --- | --- |
| See your projects | `trace projects` |
| See a project's own statuses | `trace workflow WEB` |
| Add a subtask | `trace subtask WEB-12 "Check the receipt"` |
| Put an epic on the roadmap | `trace update WEB-3 --start 2027-03-01 --due 2027-04-30` |
| Find stories without tests | `trace search 'type = story AND coverage != full'` |
| Let someone into a project | `trace access-give WEB sam@example.com Developer --until 2027-03-31` |
| See why someone can't open it | `trace access-check WEB sam@example.com` |

## Testing

```sh
trace case-add WEB "Pay with a saved card" --feature "Checkout > Payments" --item WEB-3 --step "Pay | Order placed"
trace run WEB "Epic regression" --scope item --item WEB-1
trace result WEB-RUN-9 WEB-TC-4 failed --message "Page blank on first load" --minutes 5
trace bug WEB-RUN-9 WEB-TC-4 --severity major
```

| To | Run |
| --- | --- |
| See a ticket's tests, failing first | `trace tests WEB-3` |
| Pick the tests for a change | `git diff --name-only main \| trace picks WEB --keys` |
| Group a run's failures by cause | `trace triage WEB-RUN-7` |
| Find what has no tests | `trace gaps WEB` |
| Ask if a release may go | `trace readiness <release id>`, or `trace brief <release id> --markdown` |
| Run a test suite, and stop the pipeline if it fails | `trace suite-run WEB Smoke --wait` |
| Run plain-English tests in a browser | `trace browser-run WEB --url https://staging.example.com --tag smoke` |

## In CI

Any tool that writes JUnit XML works. [Results from your test tools](guide/test-tools.md) has the steps for Playwright, Cypress,
WebdriverIO, Selenium, Appium, JUnit, Pytest, Cucumber and Robot Framework, and `trace tools` shows them in a terminal. For GitHub Actions:

```yaml
- run: npx playwright test --reporter=junit > results.xml
- if: ${{ !cancelled() }}   # failures are what you want to see
  run: trace upload WEB results.xml
  env:
    TRACE_URL: https://trace.example.com
    TRACE_INGEST_URL: https://trace-ci.example.com   # the ingest service, port 3001 on one computer
    TRACE_TOKEN: ${{ secrets.TRACE_TOKEN }}
```

The run gets its name, such as `GitHub Actions #812`, and its commit from GitHub Actions, GitLab, Bitbucket, CircleCI or Jenkins.
`--name` and `--commit` say otherwise. A tool that writes many files? Give the folder, or a pattern in quotes:
`trace upload WEB "target/surefire-reports/TEST-*.xml"`.

`--items WEB-3,WEB-4` shows the results on those tickets.

## Use it in scripts

- Every command prints **JSON**, so it goes well with `jq`: `trace search 'assignee = me' | jq -r '.items[].ref'`.
- Errors go to standard error with a non-zero exit code, and say what to fix.
- `TRACE_URL`, `TRACE_TOKEN`, `TRACE_WORKSPACE` and `TRACE_INGEST_URL` win over `~/.config/trace/config.json`.
- Secrets are read from standard input, so they stay out of your shell history: `trace ai-key < key.txt`.

## AI agents

`trace mcp` gives Claude Code, Cursor or any other MCP client the same operations as tools.

**Claude Code:**

```sh
claude mcp add trace -e TRACE_URL=http://localhost:8080 -e TRACE_TOKEN=trc_... -- trace mcp
```

**Cursor and others,** in their MCP settings:

```json
{ "mcpServers": { "trace": { "command": "trace", "args": ["mcp"], "env": { "TRACE_URL": "http://localhost:8080", "TRACE_TOKEN": "trc_..." } } } }
```

Then ask in your own words: *"Take the next bug in WEB, fix it and record the test result."*

Use an **agent** token for each agent. Then:

- its changes carry its name, and any person can undo them,
- it can **claim** a ticket, so two agents never do the same one,
- it can't sign off a release, and it has no tool to accept AI drafts. A person decides those.

[AGENTS.md](../AGENTS.md) is the page to give to an agent. [Every tool](reference/CLI.md#mcp-tools) is in the reference.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| `command not found: trace` | The file isn't on your path. Run it with its full path, or move it as [above](#install-it) |
| 401 | The token is wrong or was ended. Make a new one and run `trace login` |
| 403, naming a permission | The token's owner lacks it in that project |
| 404 for a project that exists | That person or agent isn't in the project. A project is hidden from people outside it |
| It asks for a workspace | A personal token can see several. Add `--workspace <id>` to `trace login` |
