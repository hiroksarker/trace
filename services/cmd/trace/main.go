// Command trace is the Trace command line: work items, tests, runs and CI
// uploads from a terminal or a script, and `trace mcp`, an MCP server that
// lets AI agents such as Claude Code or Cursor work in Trace.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"time"

	"github.com/hiroksarker/trace/services/internal/client"
)

var version = "0.2.0"

const usage = `trace: project and test management from the terminal. Every command prints JSON.

Setup
  trace login --token TOKEN [--url URL] [--workspace ID] [--ingest-url URL]
                                             sign in with a token, and keep it for the next commands
  trace whoami | members | groups | projects | project KEY
                                             who you are, and who and what the workspace has

Access
  trace access KEY                           the project's roles, people and groups
  trace access-check KEY [EMAIL]             can they open it, and which rule decided (yourself without EMAIL)
  trace access-give KEY EMAIL|GROUP ROLE [--until YYYY-MM-DD|never]
                                             give a person or group a role, or change it
  trace access-block KEY EMAIL               shut one person out, even if a group or an open project lets them in
  trace access-remove KEY EMAIL|GROUP        take away what access-give or access-block did

Work items
  trace items KEY [--status S] [--state NAME] [--component NAME] [--type T] [--issue-type NAME] [--claimed true|false]
                                             a project's items
  trace workflow KEY                         the project's own statuses, in board order, with their stages
  trace workflow-set KEY < workflow.json     replace them (the JSON trace workflow prints works as a start)
  trace issue-types KEY                      the project's issue types, what each is based on, and which are subtasks
  trace issue-types-set KEY < types.json     replace them (the JSON trace issue-types prints works as a start)
  trace subtask REF TITLE [--issue-type NAME]   add a subtask under REF (the first subtask type by default)
  trace components KEY                       the project's components, with leads and open items
  trace component-add KEY NAME [--description D] [--lead MEMBER_ID]
                                             the lead gets new items nobody was chosen for
  trace component-remove KEY ID [--move-to NAME]   its items move to another component, or just leave it
  trace boards KEY                           the project's boards, with their filters and columns
  trace board KEY NAME                       one board, with the items its filter lets in
  trace board-add KEY NAME [--query TQL] [--column "Testing=Ready for QA,Ready for UAT"]...
                                             add a board; each column holds one or more statuses
  trace board-set KEY NAME [--name N] [--query TQL] [--column ...]... [--status-columns] [--position N]
                                             change a board; --status-columns gives every status its own column
  trace board-remove KEY NAME                a project keeps at least one board
  trace show REF                             one item, with its criteria, tests and history
  trace add KEY TITLE [--type task] [--priority P] [--description D] [--parent REF]
                      [--criterion TEXT]... [--release ID] [--sprint ID] [--assignee ID] [--status S]
                      [--component NAME]... [--issue-type NAME]
                                             create an item
  trace update REF [--title T] [--description D] [--state NAME] [--status S] [--priority P] [--severity S] [--assignee ID]
                   [--component NAME]... [--no-components] [--issue-type NAME] [--start DAY] [--due DAY]
                                             change an item; what you leave out stays
  trace roadmap [KEY...] [--completed 3m]    epics and releases on a timeline, with health; several keys make a portfolio; done epics hidden unless --completed
  trace move REF STATUS                      move an item to a stage: backlog, todo, in_progress, in_review or done
  trace claim REF | release REF              take an item so nobody else does, or let it go
  trace next KEY [--type T] [--claim]        the most important item in To do that nobody has
  trace criterion REF TEXT                   add an acceptance criterion

Testing
  trace case REF                             one test case, with the stories it tests
  trace case-add KEY TITLE [--step "action | expected"]... [--feature "A > B"] [--item REF]... [--auto KEY] [--precondition TEXT] [--tag T]...
                                             write a test case; --auto is the name its automated test reports under
  trace cases KEY [--feature "A > B"]       test cases, by feature folder
  trace features KEY                         the feature folders, with case counts
  trace case-map CASE_REF ITEM_REF           map a case to the story or epic it tests
  trace tests ITEM_REF                       a story's or epic's tests and their latest results, failing first
  trace cover CRITERION_ID CASE_REF          this case covers this criterion
  trace run KEY NAME [--case REF]... [--scope all|feature|item|release|sprint] [--feature F] [--item REF] [--release ID] [--sprint ID]
                                             start a run from the cases you name, or from a scope
  trace run-close RUN_REF                    close a run; its results can't change after
  trace run-show RUN_REF                     a run with every result
  trace result RUN_REF CASE_REF passed|blocked|retest|failed|untested [--message TEXT] [--minutes N]
                                             record a result
  trace bug RUN_REF CASE_REF [--severity S] [--title T]
                                             file a bug from a failed result, with its steps filled in
  trace readiness RELEASE_ID                 the score, go or no-go, and the reasons
  trace gaps KEY [--release ID]              criteria, stories and changed code with no tests
  trace case-review KEY                      weak cases, near duplicates and checks the criteria owe
  trace plan KEY RELEASE_ID                  a milestone's test plan: risk, known gaps, sign-off checklist
  trace signoff KEY RELEASE_ID --note TEXT   sign off a milestone as a person (agent tokens are refused)
  trace charters KEY [--release ID]          exploratory sessions, and the ones the stories' risk suggests
  trace charter-plan KEY KIND [--item REF]   plan a session (double_submit, slow_network, session, ...)
  trace charter ID start|done [--notes TEXT]
                                             start or finish a session, or save its notes
  trace brief RELEASE_ID [--ai] [--markdown]
                                             write the go or no-go brief (--ai: your model writes it)
  trace dashboards [ID]                      custom dashboards; with an id, one with live data
  trace dashboard-save NAME --file WIDGETS.json [--shared] [--id ID]   create or replace a dashboard
  trace audit [--action A] [--actor X] [--limit N] [--csv]   the workspace audit log (admins)
  trace sso-required on|off                  require Google or Microsoft sign-in (owners)
  trace runs KEY                             runs, newest first, with counts
  trace browser-run KEY --url URL (--tag T | --case REF...) [--name N] [--dry-run] [--no-ai]
                                             follow plain-English cases in a browser (start apps/runner to work the queue)
  trace suites KEY                           the project's test suites, with their latest runs
  trace suite-run KEY SUITE [--environment NAME] [--name N] [--dry-run] [--wait] [--timeout 30m]
                                             run a suite; with --wait, exits with 1 unless every test passed,
                                             so a pipeline can stop on it
  trace apps                                 the app marketplace, with what this workspace has installed
  trace app-install APP --url URL [--name N] [--event E...] [--project KEY...]
                                             send events to Slack, Teams, Discord, Google Chat, Mattermost or a webhook
  trace app-installs [APP] | app-test ID | app-deliveries ID | app-remove ID
                                             what is installed, a test message, what was sent, and remove
  trace rules | rule-templates               automation rules, and the ready-made ones
  trace rule-save --file RULE.json [--id ID]
                                             create a rule (when, if, then) or replace one
  trace rule-on ID | rule-off ID | rule-runs ID | rule-remove ID
                                             turn a rule on or off, see what it did, or remove it
  trace rule-run ID [--ref ITEM_REF]         run a rule now (a schedule checks its query)
  trace triage RUN_REF [--ai]                group failures by likely cause (--ai: your model reviews them)
  trace triage-show RUN_REF                  the groups from the last triage
  trace file-group RUN_REF GROUP_ID [--title T] [--severity S]   file a group as a bug or task
  trace code ITEM_REF [--ai]                 what the item's linked commits and PRs changed, risks, tests to run
  trace commits KEY [--ai]                   pushed commits that name no item, with suggested items
                                             (--ai: your model suggests too; nothing is linked until you say)
  trace link-commit COMMIT_ID ITEM_REF | ignore-commit COMMIT_ID
                                             link a commit to an item, or take it off the list
  trace picks KEY [FILE]... [--commit SHA] [--limit N] [--keys] [--run NAME]
                                             tests to run for a change; files from args or stdin
                                             (git diff --name-only main | trace picks WEB --keys)
  trace upload KEY REPORT.xml|FOLDER|"PATTERN"... [--name N] [--commit SHA] [--release ID] [--items REF,REF] [--root DIR]
                                             CI results: a report, a folder of them, or a pattern in quotes, as one run.
                                             In CI the run's name and commit come from GitHub Actions, GitLab,
                                             Bitbucket, CircleCI or Jenkins. --items maps the tests to those stories or epics
  trace tools [TOOL] [--key KEY]             the steps to send a tool's results: playwright, cypress, webdriverio,
                                             selenium, appium, junit, pytest, cucumber, robot

Import (admins; re-running skips what was already imported)
  trace import jira|testrail KEY EXPORT.csv [--dry-run]
                                             import a file; --dry-run only says what would happen
  trace jira                                 the workspace's Jira Cloud connection
  trace jira-connect SITE EMAIL              connect Jira Cloud; the API token comes from stdin
  trace jira-pull KEY [--jql Q] [--limit N] [--dry-run]
                                             import straight from Jira (default JQL: project = KEY)
  trace jira-sync KEY [--jql Q] [--wait]      copy every matching issue in the background; resumes if stopped;
                                             run again to add new issues and update changed ones
  trace jira-sync-status KEY | jira-sync-stop KEY
                                             how far the copy is, or stop it
  trace confluence-spaces KEY                Confluence spaces the Jira connection can see
  trace confluence-sync KEY [SPACE...] [--all] [--manual] [--wait]
                                             copy whole spaces into KEY's Wiki: pages, tree, files and
                                             comments; with no space, sync the linked ones again (only
                                             what changed). Linked spaces sync every hour unless --manual
  trace confluence-status KEY | confluence-stop KEY SPACE
                                             how far the copy is, or stop keeping a space in step
  trace testrail                             the workspace's TestRail connection
  trace testrail-connect SITE EMAIL          connect TestRail; the API key comes from stdin
  trace testrail-projects                    TestRail projects and suites, to pick one to pull
  trace testrail-pull KEY --project N [--suite N] [--dry-run]
                                             test cases, with steps and sections
  trace testrail-runs KEY --project N [--suite N] [--days N] [--limit N] [--dry-run]
                                             runs and their latest results; pull the cases first

Search and dashboards
  trace search 'QUERY' [--limit N]           TQL, such as: type = bug AND status != done ORDER BY priority DESC
  trace dashboard KEY                        the project dashboard numbers

AI (your workspace's own Claude key; a person accepts every draft)
  trace ai                                   show AI settings
  trace ai-key [--model M] < key.txt          set the key (read from stdin) or model; admins only
  trace draft REF                            draft test cases for a story
  trace drafts REF [--status pending|accepted|rejected|all]
                                             an item's AI drafts
  trace accept DRAFT_ID [--title T] [--precondition TEXT]
                                             make a draft a test case, with your changes
  trace reject DRAFT_ID                      turn a draft down

Agents
  trace mcp            run the MCP server on stdin and stdout

Configuration lives in ~/.config/trace/config.json; TRACE_URL, TRACE_TOKEN,
TRACE_WORKSPACE and TRACE_INGEST_URL override it.
`

type list []string

func (l *list) String() string     { return strings.Join(*l, ", ") }
func (l *list) Set(v string) error { *l = append(*l, v); return nil }

// parse accepts flags before, between and after positional arguments.
func parse(fs *flag.FlagSet, args []string) []string {
	var pos []string
	for {
		if err := fs.Parse(args); err != nil {
			os.Exit(2)
		}
		if fs.NArg() == 0 {
			return pos
		}
		pos = append(pos, fs.Arg(0))
		args = fs.Args()[1:]
	}
}

func need(pos []string, n int, form string) {
	if len(pos) != n {
		fmt.Fprintf(os.Stderr, "usage: trace %s\n", form)
		os.Exit(2)
	}
}

func main() {
	if len(os.Args) < 2 || os.Args[1] == "-h" || os.Args[1] == "--help" || os.Args[1] == "help" {
		fmt.Print(usage)
		return
	}
	if os.Args[1] == "version" || os.Args[1] == "--version" {
		fmt.Println(version)
		return
	}
	if os.Args[1] == "tools" {
		// Steps to read, not data: it needs no sign-in, and prints words.
		fs := flag.NewFlagSet("tools", flag.ExitOnError)
		key := fs.String("key", "KEY", "the project the results go to")
		if err := printTools(os.Stdout, strings.Join(parse(fs, os.Args[2:]), " "), *key); err != nil {
			fail(err)
		}
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	cfg, err := client.LoadConfig()
	if err != nil {
		fail(err)
	}
	c := client.New(cfg)
	cmd, args := os.Args[1], os.Args[2:]
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)

	var out any
	switch cmd {
	case "login":
		token := fs.String("token", "", "personal or agent token")
		u := fs.String("url", cfg.URL, "Trace API URL")
		ws := fs.String("workspace", "", "workspace id (default: your only workspace)")
		ingest := fs.String("ingest-url", cfg.IngestURL, "CI upload service URL")
		need(parse(fs, args), 0, "login --token TOKEN [--url URL] [--workspace ID]")
		out, err = login(ctx, client.Config{URL: *u, IngestURL: *ingest, Token: *token, Workspace: *ws})
	case "whoami":
		out, err = c.Me(ctx)
	case "members":
		out, err = c.Members(ctx)
	case "groups":
		out, err = c.Groups(ctx)
	case "access":
		pos := parse(fs, args)
		need(pos, 1, "access KEY")
		out, err = c.Access(ctx, pos[0])
	case "access-check":
		pos := parse(fs, args)
		need(pos, 1, "access-check KEY [EMAIL]")
		who := ""
		if len(pos) > 1 {
			who = pos[1]
		}
		out, err = c.AccessCheck(ctx, pos[0], who)
	case "access-give":
		until := fs.String("until", "", "the last day, as YYYY-MM-DD, or never")
		pos := parse(fs, args)
		need(pos, 3, "access-give KEY EMAIL|GROUP ROLE [--until YYYY-MM-DD|never]")
		out, err = c.AccessGive(ctx, pos[0], pos[1], strings.Join(pos[2:], " "), *until)
	case "access-block":
		pos := parse(fs, args)
		need(pos, 2, "access-block KEY EMAIL")
		out, err = c.AccessBlock(ctx, pos[0], pos[1])
	case "access-remove":
		pos := parse(fs, args)
		need(pos, 2, "access-remove KEY EMAIL|GROUP")
		out, err = c.AccessRemove(ctx, pos[0], strings.Join(pos[1:], " "))
	case "projects":
		out, err = c.Projects(ctx)
	case "project":
		pos := parse(fs, args)
		need(pos, 1, "project KEY")
		out, err = c.Project(ctx, pos[0])
	case "items":
		status := fs.String("status", "", "")
		state := fs.String("state", "", "the project's own status")
		component := fs.String("component", "", "one of the project's components")
		issueType := fs.String("issue-type", "", "one of the project's issue types")
		typ := fs.String("type", "", "")
		claimed := fs.String("claimed", "", "true or false")
		pos := parse(fs, args)
		need(pos, 1, "items KEY [--status S] [--state NAME] [--component NAME] [--type T] [--issue-type NAME] [--claimed true|false]")
		out, err = c.Items(ctx, pos[0], map[string]string{
			"status": *status, "state": *state, "component": *component, "type": *typ, "issueType": *issueType, "claimed": *claimed,
		})
	case "workflow":
		pos := parse(fs, args)
		need(pos, 1, "workflow KEY")
		out, err = c.Workflow(ctx, pos[0])
	case "workflow-set":
		pos := parse(fs, args)
		need(pos, 1, "workflow-set KEY < workflow.json   ({\"states\":[{\"id\",\"name\",\"stage\"}],\"moves\":{}})")
		var in struct {
			States []client.WorkflowStatus `json:"states"`
			Moves  map[string]string       `json:"moves"`
		}
		if derr := json.NewDecoder(io.LimitReader(os.Stdin, 1<<20)).Decode(&in); derr != nil {
			fail(fmt.Errorf("workflow-set reads JSON from stdin: %w", derr))
		}
		out, err = c.SetWorkflow(ctx, pos[0], in.States, in.Moves)
	case "issue-types":
		pos := parse(fs, args)
		need(pos, 1, "issue-types KEY")
		out, err = c.IssueTypes(ctx, pos[0])
	case "issue-types-set":
		pos := parse(fs, args)
		need(pos, 1, "issue-types-set KEY < types.json   ({\"types\":[{\"id\",\"name\",\"base\",\"subtask\"}],\"moves\":{}})")
		var in struct {
			Types []client.IssueType `json:"types"`
			Moves map[string]string  `json:"moves"`
		}
		if derr := json.NewDecoder(io.LimitReader(os.Stdin, 1<<20)).Decode(&in); derr != nil {
			fail(fmt.Errorf("issue-types-set reads JSON from stdin: %w", derr))
		}
		out, err = c.SetIssueTypes(ctx, pos[0], in.Types, in.Moves)
	case "subtask":
		issueType := fs.String("issue-type", "", "a subtask type; the project's first one by default")
		pos := parse(fs, args)
		need(pos, 2, "subtask REF TITLE [--issue-type NAME]")
		key := pos[0][:max(strings.LastIndex(pos[0], "-"), 0)]
		if *issueType == "" {
			*issueType, err = firstSubtaskType(ctx, c, key)
			if err != nil {
				fail(err)
			}
		}
		out, err = c.CreateItem(ctx, key, client.NewItem{IssueType: *issueType, Title: pos[1], ParentRef: pos[0]})
	case "components":
		pos := parse(fs, args)
		need(pos, 1, "components KEY")
		out, err = c.Components(ctx, pos[0])
	case "component-add":
		var in client.Component
		fs.StringVar(&in.Description, "description", "", "what it covers")
		fs.StringVar(&in.LeadID, "lead", "", "member id who gets unassigned items in it")
		pos := parse(fs, args)
		need(pos, 2, "component-add KEY NAME [--description D] [--lead MEMBER_ID]")
		in.Name = pos[1]
		out, err = c.AddComponent(ctx, pos[0], in)
	case "component-remove":
		moveTo := fs.String("move-to", "", "another component its items move to")
		pos := parse(fs, args)
		need(pos, 2, "component-remove KEY ID [--move-to NAME]")
		out, err = c.RemoveComponent(ctx, pos[0], pos[1], *moveTo)
	case "boards":
		pos := parse(fs, args)
		need(pos, 1, "boards KEY")
		out, err = c.Boards(ctx, pos[0])
	case "board":
		pos := parse(fs, args)
		need(pos, 2, "board KEY NAME")
		out, err = c.Board(ctx, pos[0], pos[1])
	case "board-add", "board-set":
		var cols list
		query := fs.String("query", "", "TQL inside the project, such as component = Payments")
		name := fs.String("name", "", "new name (board-set)")
		position := fs.Int("position", -1, "its place in the list, from 0 (board-set)")
		statusCols := fs.Bool("status-columns", false, "one column per status (board-set)")
		fs.Var(&cols, "column", `a column and its statuses, "Testing=Ready for QA,Ready for UAT" (repeat, in order)`)
		pos := parse(fs, args)
		need(pos, 2, cmd+` KEY NAME [--query TQL] [--column "Name=Status,Status"]...`)
		in := client.BoardInput{StatusColumns: *statusCols}
		fs.Visit(func(f *flag.Flag) {
			switch f.Name {
			case "query":
				in.Query = query
			case "position":
				in.Position = position
			}
		})
		if len(cols) > 0 {
			in.Columns, err = boardColumns(cols)
		}
		if err == nil && cmd == "board-add" {
			in.Name = pos[1]
			out, err = c.AddBoard(ctx, pos[0], in)
		} else if err == nil {
			in.Name = *name
			out, err = c.UpdateBoard(ctx, pos[0], pos[1], in)
		}
	case "board-remove":
		pos := parse(fs, args)
		need(pos, 2, "board-remove KEY NAME")
		out, err = c.RemoveBoard(ctx, pos[0], pos[1])
	case "show":
		pos := parse(fs, args)
		need(pos, 1, "show REF")
		out, err = c.Item(ctx, pos[0])
	case "add":
		var in client.NewItem
		var criteria list
		fs.StringVar(&in.Type, "type", "", "epic, story, task or bug (default task)")
		fs.StringVar(&in.IssueType, "issue-type", "", "the project's own issue type, such as \"QA Subtask\"")
		fs.StringVar(&in.Priority, "priority", "", "")
		fs.StringVar(&in.Description, "description", "", "")
		fs.StringVar(&in.ParentRef, "parent", "", "")
		fs.StringVar(&in.ReleaseID, "release", "", "")
		fs.StringVar(&in.SprintID, "sprint", "", "")
		fs.StringVar(&in.AssigneeID, "assignee", "", "")
		fs.StringVar(&in.Status, "status", "", "")
		fs.StringVar(&in.State, "state", "", "the project's own status, such as \"Ready for QA\"")
		fs.StringVar(&in.Severity, "severity", "", "")
		var components list
		fs.Var(&criteria, "criterion", "acceptance criterion (repeat)")
		fs.Var(&components, "component", "one of the project's components (repeat)")
		pos := parse(fs, args)
		need(pos, 2, "add KEY TITLE [flags]")
		in.Title, in.Criteria, in.Components = pos[1], criteria, components
		if in.Type == "" && in.IssueType == "" {
			in.Type = "task"
		}
		out, err = c.CreateItem(ctx, pos[0], in)
	case "update":
		var in client.ItemChanges
		fs.StringVar(&in.Title, "title", "", "")
		fs.StringVar(&in.Description, "description", "", "")
		fs.StringVar(&in.Status, "status", "", "")
		fs.StringVar(&in.State, "state", "", "the project's own status, such as \"Ready for QA\"")
		fs.StringVar(&in.Priority, "priority", "", "")
		fs.StringVar(&in.Severity, "severity", "", "")
		fs.StringVar(&in.AssigneeID, "assignee", "", "")
		fs.StringVar(&in.IssueType, "issue-type", "", "the project's own issue type, such as \"Customer Ask\"")
		fs.StringVar(&in.StartDate, "start", "", "roadmap start day, such as 2027-03-01")
		fs.StringVar(&in.DueDate, "due", "", "roadmap due day, such as 2027-03-31")
		var components list
		fs.Var(&components, "component", "replaces the item's components (repeat)")
		none := fs.Bool("no-components", false, "take the item out of all its components")
		pos := parse(fs, args)
		need(pos, 1, "update REF [flags]")
		if *none && len(components) > 0 {
			fail(fmt.Errorf("use --component or --no-components, not both"))
		}
		if *none || len(components) > 0 {
			cs := []string(components)
			if cs == nil {
				cs = []string{}
			}
			in.Components = &cs
		}
		out, err = c.UpdateItem(ctx, pos[0], in)
	case "roadmap":
		completed := fs.String("completed", "", "done epics to show: 1m, 3m, 6m or all (default: none)")
		keys := parse(fs, args)
		out, err = c.Roadmap(ctx, keys, *completed)
	case "move":
		pos := parse(fs, args)
		need(pos, 2, "move REF STATUS")
		out, err = c.UpdateItem(ctx, pos[0], client.ItemChanges{Status: pos[1]})
	case "claim":
		pos := parse(fs, args)
		need(pos, 1, "claim REF")
		out, err = c.Claim(ctx, pos[0])
	case "release":
		pos := parse(fs, args)
		need(pos, 1, "release REF")
		out, err = c.Release(ctx, pos[0])
	case "next":
		typ := fs.String("type", "", "")
		claim := fs.Bool("claim", false, "claim it too")
		pos := parse(fs, args)
		need(pos, 1, "next KEY [--type T] [--claim]")
		out, err = c.Next(ctx, pos[0], *typ)
		if err == nil && *claim {
			ref, _ := out.(map[string]any)["ref"].(string)
			out, err = c.Claim(ctx, ref)
		}
	case "criterion":
		pos := parse(fs, args)
		need(pos, 2, "criterion REF TEXT")
		out, err = c.AddCriterion(ctx, pos[0], pos[1])
	case "case":
		pos := parse(fs, args)
		need(pos, 1, "case REF")
		out, err = c.Case(ctx, pos[0])
	case "case-add":
		var in client.NewCase
		var steps, tags list
		fs.StringVar(&in.AutomationKey, "auto", "", "automation key")
		fs.StringVar(&in.Preconditions, "precondition", "", "")
		fs.Var(&steps, "step", `"action | expected" (repeat)`)
		fs.Var(&tags, "tag", "tag (repeat)")
		var items list
		fs.StringVar(&in.Feature, "feature", "", `feature folder, such as "Checkout > Payments"`)
		fs.Var(&items, "item", "story or epic it tests (repeat)")
		pos := parse(fs, args)
		need(pos, 2, "case-add KEY TITLE [flags]")
		in.Title, in.Tags, in.ItemRefs = pos[1], tags, items
		for _, s := range steps {
			action, expected, _ := strings.Cut(s, "|")
			in.Steps = append(in.Steps, client.TestStep{Action: strings.TrimSpace(action), Expected: strings.TrimSpace(expected)})
		}
		out, err = c.CreateCase(ctx, pos[0], in)
	case "cases":
		feature := fs.String("feature", "", "only this folder and the folders under it")
		pos := parse(fs, args)
		need(pos, 1, "cases KEY [--feature F]")
		out, err = c.Cases(ctx, pos[0], *feature)
	case "features":
		pos := parse(fs, args)
		need(pos, 1, "features KEY")
		out, err = c.Features(ctx, pos[0])
	case "case-map":
		pos := parse(fs, args)
		need(pos, 2, "case-map CASE_REF ITEM_REF")
		out, err = c.MapCase(ctx, pos[0], pos[1])
	case "tests":
		pos := parse(fs, args)
		need(pos, 1, "tests ITEM_REF")
		out, err = c.ItemTests(ctx, pos[0])
	case "run-close":
		pos := parse(fs, args)
		need(pos, 1, "run-close RUN_REF")
		out, err = c.CloseRun(ctx, pos[0])
	case "cover":
		pos := parse(fs, args)
		need(pos, 2, "cover CRITERION_ID CASE_REF")
		out, err = c.Cover(ctx, pos[0], pos[1])
	case "run":
		var in client.NewRun
		var cases list
		fs.Var(&cases, "case", "test case (repeat)")
		fs.StringVar(&in.Scope, "scope", "", "all, feature, item, release or sprint")
		fs.StringVar(&in.Feature, "feature", "", "with --scope feature")
		fs.StringVar(&in.ItemRef, "item", "", "with --scope item: a story or epic")
		fs.StringVar(&in.ReleaseID, "release", "", "")
		fs.StringVar(&in.SprintID, "sprint", "", "")
		pos := parse(fs, args)
		need(pos, 2, "run KEY NAME [flags]")
		in.Name, in.CaseRefs = pos[1], cases
		out, err = c.StartRun(ctx, pos[0], in)
	case "run-show":
		pos := parse(fs, args)
		need(pos, 1, "run-show RUN_REF")
		out, err = c.Run(ctx, pos[0])
	case "result":
		msg := fs.String("message", "", "comment")
		mins := fs.Float64("minutes", 0, "time spent")
		pos := parse(fs, args)
		need(pos, 3, "result RUN_REF CASE_REF STATUS [--message TEXT] [--minutes N]")
		out, err = c.RecordResult(ctx, pos[0], client.Result{CaseRef: pos[1], Status: pos[2], Message: *msg, DurationMs: int(*mins * 60000)})
	case "bug":
		sev := fs.String("severity", "", "")
		title := fs.String("title", "", "")
		pos := parse(fs, args)
		need(pos, 2, "bug RUN_REF CASE_REF [--severity S] [--title T]")
		out, err = c.FileBug(ctx, pos[0], pos[1], *sev, *title)
	case "readiness":
		pos := parse(fs, args)
		need(pos, 1, "readiness RELEASE_ID")
		out, err = c.Readiness(ctx, pos[0])
	case "gaps":
		rel := fs.String("release", "", "release id")
		pos := parse(fs, args)
		need(pos, 1, "gaps KEY [--release ID]")
		out, err = c.CoverageGaps(ctx, pos[0], *rel)
	case "case-review":
		pos := parse(fs, args)
		need(pos, 1, "case-review KEY")
		out, err = c.CaseReview(ctx, pos[0])
	case "plan":
		pos := parse(fs, args)
		need(pos, 2, "plan KEY RELEASE_ID")
		out, err = c.TestPlan(ctx, pos[0], pos[1])
	case "signoff":
		note := fs.String("note", "", "what you checked")
		pos := parse(fs, args)
		need(pos, 2, "signoff KEY RELEASE_ID --note TEXT")
		out, err = c.SignOff(ctx, pos[0], pos[1], *note)
	case "charters":
		rel := fs.String("release", "", "release id")
		pos := parse(fs, args)
		need(pos, 1, "charters KEY [--release ID]")
		out, err = c.Charters(ctx, pos[0], *rel)
	case "charter-plan":
		item := fs.String("item", "", "the story to explore")
		pos := parse(fs, args)
		need(pos, 2, "charter-plan KEY KIND [--item REF]")
		out, err = c.PlanCharter(ctx, pos[0], pos[1], *item)
	case "charter":
		notes := fs.String("notes", "", "what you found")
		pos := parse(fs, args)
		if len(pos) < 1 || len(pos) > 2 {
			need(pos, 1, "charter ID [start|done] [--notes TEXT]")
		}
		status := ""
		if len(pos) == 2 {
			switch pos[1] {
			case "start":
				status = "in_progress"
			case "done":
				status = "done"
			default:
				fail(fmt.Errorf("say start or done, got %q", pos[1]))
			}
		}
		out, err = c.UpdateCharter(ctx, pos[0], status, *notes)
	case "brief":
		useAI := fs.Bool("ai", false, "ask the workspace's model to write it")
		md := fs.Bool("markdown", false, "print only the Markdown, ready to paste")
		pos := parse(fs, args)
		need(pos, 1, "brief RELEASE_ID [--ai] [--markdown]")
		out, err = c.ReleaseBrief(ctx, pos[0], *useAI)
		if err == nil && *md {
			if m, ok := out.(map[string]any)["markdown"].(string); ok {
				fmt.Println(m)
				return
			}
		}
	case "audit":
		action := fs.String("action", "", "an action such as auth.login, or a group such as member")
		actor := fs.String("actor", "", "only events by this person or agent")
		limit := fs.Int("limit", 0, "how many (default 50, at most 1000)")
		csv := fs.Bool("csv", false, "print the CSV export")
		parse(fs, args)
		out, err = c.Audit(ctx, *action, *actor, *limit, *csv)
		if s, ok := out.(string); ok && err == nil {
			fmt.Print(s)
			return
		}
	case "sso-required":
		pos := parse(fs, args)
		need(pos, 1, "sso-required on|off")
		if pos[0] != "on" && pos[0] != "off" {
			fail(errors.New("say on or off"))
		}
		out, err = c.SetSSORequired(ctx, pos[0] == "on")
	case "dashboards":
		pos := parse(fs, args)
		if len(pos) > 0 {
			out, err = c.CustomDashboard(ctx, pos[0])
		} else {
			out, err = c.Dashboards(ctx)
		}
	case "dashboard-save":
		file := fs.String("file", "", "JSON file with the widgets array (- for stdin)")
		shared := fs.Bool("shared", false, "share with the workspace")
		id := fs.String("id", "", "replace this dashboard instead of creating one")
		pos := parse(fs, args)
		need(pos, 1, "dashboard-save NAME --file WIDGETS.json [--shared] [--id ID]")
		var raw []byte
		if *file == "-" {
			raw, err = io.ReadAll(io.LimitReader(os.Stdin, 1<<20))
		} else if *file != "" {
			raw, err = os.ReadFile(*file)
		} else {
			fail(errors.New("dashboard-save needs --file with a JSON array of widgets"))
		}
		if err == nil && !json.Valid(raw) {
			fail(errors.New("the widgets file is not valid JSON"))
		}
		if err == nil {
			out, err = c.SaveDashboard(ctx, *id, pos[0], *shared, json.RawMessage(raw))
		}
	case "browser-run":
		var in client.BrowserRun
		var cases list
		fs.StringVar(&in.BaseURL, "url", "", "where the app under test runs")
		fs.StringVar(&in.Tag, "tag", "", "every case with this tag")
		fs.StringVar(&in.Name, "name", "", "the run's name")
		fs.Var(&cases, "case", "a case id (repeat)")
		dry := fs.Bool("dry-run", false, "show how each step reads without starting a run")
		noAI := fs.Bool("no-ai", false, "never send unclear steps to the team's model")
		pos := parse(fs, args)
		need(pos, 1, "browser-run KEY --url URL (--tag T | --case REF...)")
		if in.BaseURL == "" || (in.Tag == "" && len(cases) == 0) {
			fail(fmt.Errorf("browser-run needs --url and --tag or --case"))
		}
		in.CaseRefs = cases
		ai := ""
		if *noAI {
			ai = "false"
		}
		out, err = c.StartBrowserRun(ctx, pos[0], in, *dry, ai)
	case "suites":
		pos := parse(fs, args)
		need(pos, 1, "suites KEY")
		out, err = c.Suites(ctx, pos[0])
	case "suite-run":
		var in client.SuiteRun
		fs.StringVar(&in.Environment, "environment", "", "the environment's name; default: the suite's own")
		fs.StringVar(&in.Name, "name", "", "the run's name")
		dry := fs.Bool("dry-run", false, "show how each step reads without starting a run")
		wait := fs.Bool("wait", false, "wait for the results, and exit with 1 unless every test passed")
		limit := fs.Duration("timeout", 30*time.Minute, "with --wait, how long to wait")
		pos := parse(fs, args)
		need(pos, 2, "suite-run KEY SUITE [--environment NAME] [--dry-run] [--wait]")
		in.Suite = pos[1]
		out, err = c.RunSuite(ctx, pos[0], in, *dry)
		if err == nil && *wait && !*dry {
			ref, _ := out.(map[string]any)["run"].(string)
			if ref == "" {
				fail(fmt.Errorf("no test in %s can be followed; see trace suite-run %s %q --dry-run", in.Suite, pos[0], in.Suite))
			}
			waitCtx, stop := context.WithTimeout(ctx, *limit)
			defer stop()
			var passed bool
			if out, passed, err = waitRun(waitCtx, c, ref, 3*time.Second); err == nil && !passed {
				_ = json.NewEncoder(os.Stdout).Encode(out)
				fail(fmt.Errorf("%s did not pass", ref))
			}
		}
	case "apps":
		parse(fs, args)
		out, err = c.Apps(ctx)
	case "app-install":
		var in client.AppInstall
		var events, projects list
		fs.StringVar(&in.URL, "url", "", "the incoming webhook address")
		fs.StringVar(&in.Name, "name", "", "a name for this install")
		fs.Var(&events, "event", "an event type (repeat); leave out for the app's defaults")
		fs.Var(&projects, "project", "a project key (repeat); leave out for every project")
		pos := parse(fs, args)
		need(pos, 1, "app-install APP --url URL")
		if in.URL == "" {
			fail(errors.New("app-install needs --url"))
		}
		in.AppID, in.Events, in.Projects = pos[0], events, projects
		out, err = c.InstallApp(ctx, in)
	case "app-installs":
		pos := parse(fs, args)
		app := ""
		if len(pos) > 0 {
			app = pos[0]
		}
		out, err = c.AppInstalls(ctx, app)
	case "app-test", "app-deliveries", "app-remove":
		pos := parse(fs, args)
		need(pos, 1, cmd+" ID")
		switch cmd {
		case "app-test":
			out, err = c.TestApp(ctx, pos[0])
		case "app-deliveries":
			out, err = c.AppDeliveries(ctx, pos[0])
		default:
			out, err = c.RemoveApp(ctx, pos[0])
		}
	case "rules":
		parse(fs, args)
		out, err = c.Rules(ctx)
	case "rule-templates":
		parse(fs, args)
		out, err = c.RuleTemplates(ctx)
	case "rule-save":
		file := fs.String("file", "", "JSON file with the rule (- for stdin)")
		id := fs.String("id", "", "replace this rule instead of creating one")
		parse(fs, args)
		var raw []byte
		if *file == "-" {
			raw, err = io.ReadAll(io.LimitReader(os.Stdin, 1<<20))
		} else if *file != "" {
			raw, err = os.ReadFile(*file)
		} else {
			fail(errors.New("rule-save needs --file with the rule as JSON"))
		}
		if err == nil && !json.Valid(raw) {
			fail(errors.New("the rule file is not valid JSON"))
		}
		if err == nil {
			out, err = c.SaveRule(ctx, *id, json.RawMessage(raw))
		}
	case "rule-run":
		ref := fs.String("ref", "", "the item to run an item rule on, such as WEB-12")
		pos := parse(fs, args)
		need(pos, 1, "rule-run ID [--ref ITEM_REF]")
		out, err = c.RunRule(ctx, pos[0], *ref)
	case "rule-on", "rule-off", "rule-runs", "rule-remove":
		pos := parse(fs, args)
		need(pos, 1, cmd+" ID")
		switch cmd {
		case "rule-on", "rule-off":
			out, err = c.EnableRule(ctx, pos[0], cmd == "rule-on")
		case "rule-runs":
			out, err = c.RuleRuns(ctx, pos[0])
		default:
			out, err = c.RemoveRule(ctx, pos[0])
		}
	case "runs":
		pos := parse(fs, args)
		need(pos, 1, "runs KEY")
		out, err = c.Runs(ctx, pos[0])
	case "triage":
		useAI := fs.Bool("ai", false, "ask the workspace's model to review the groups")
		pos := parse(fs, args)
		need(pos, 1, "triage RUN_REF [--ai]")
		out, err = c.Triage(ctx, pos[0], *useAI)
	case "triage-show":
		pos := parse(fs, args)
		need(pos, 1, "triage-show RUN_REF")
		out, err = c.TriageReport(ctx, pos[0])
	case "file-group":
		title := fs.String("title", "", "")
		sev := fs.String("severity", "", "")
		pos := parse(fs, args)
		need(pos, 2, "file-group RUN_REF GROUP_ID [--title T] [--severity S]")
		id, cerr := strconv.Atoi(pos[1])
		if cerr != nil {
			fail(fmt.Errorf("GROUP_ID must be a number, got %q", pos[1]))
		}
		out, err = c.FileTriageGroup(ctx, pos[0], id, *title, *sev)
	case "code":
		useAI := fs.Bool("ai", false, "let the workspace's model write the summary")
		pos := parse(fs, args)
		need(pos, 1, "code ITEM_REF [--ai]")
		out, err = c.CodeSummary(ctx, pos[0], *useAI)
	case "commits":
		useAI := fs.Bool("ai", false, "ask the workspace's model to suggest an item for each commit")
		pos := parse(fs, args)
		need(pos, 1, "commits KEY [--ai]")
		if *useAI {
			out, err = c.SuggestCommits(ctx, pos[0])
		} else {
			out, err = c.UnlinkedCommits(ctx, pos[0])
		}
	case "link-commit":
		pos := parse(fs, args)
		need(pos, 2, "link-commit COMMIT_ID ITEM_REF")
		out, err = c.LinkCommit(ctx, pos[0], pos[1])
	case "ignore-commit":
		pos := parse(fs, args)
		need(pos, 1, "ignore-commit COMMIT_ID")
		out, err = c.IgnoreCommit(ctx, pos[0])
	case "picks":
		commit := fs.String("commit", "", "the commit under test; Trace keeps its files to learn from results")
		limit := fs.Int("limit", 0, "most tests to return (default 50)")
		keys := fs.Bool("keys", false, "print only automation keys, one per line, for a test runner filter")
		runName := fs.String("run", "", "start a run with the picked tests")
		pos := parse(fs, args)
		if len(pos) < 1 {
			need(pos, 1, "picks KEY [FILE]... [--commit SHA] [--limit N] [--keys] [--run NAME]")
		}
		files := pos[1:]
		if len(files) == 0 {
			files = readLines(os.Stdin)
		}
		if len(files) == 0 {
			fail(errors.New("no changed files: pass them as arguments or on stdin"))
		}
		picks, perr := c.PickTests(ctx, pos[0], files, *commit, *limit)
		if perr != nil {
			fail(perr)
		}
		if *keys {
			for _, pk := range picks.Picks {
				if pk.AutomationKey != nil {
					fmt.Println(*pk.AutomationKey)
				}
			}
			return
		}
		if *runName != "" {
			refs := make([]string, 0, len(picks.Picks))
			for _, pk := range picks.Picks {
				refs = append(refs, pk.Ref)
			}
			if len(refs) == 0 {
				fail(errors.New("no tests picked; nothing to run"))
			}
			out, err = c.StartRun(ctx, pos[0], client.NewRun{Name: *runName, CaseRefs: refs})
			break
		}
		out = picks
	case "upload":
		name := fs.String("name", "", "run name")
		commit := fs.String("commit", "", "commit SHA")
		release := fs.String("release", "", "release id")
		items := fs.String("items", "", "stories or epics these tests cover, such as WEB-3,WEB-7")
		root := fs.String("root", "", "the folder the tests ran in, when it is not this one")
		pos := parse(fs, args)
		if len(pos) < 2 {
			need(nil, 2, "upload KEY REPORT.xml|FOLDER|\"PATTERN\"... [--name N] [--commit SHA] [--release ID] [--items REF,REF] [--root DIR]")
		}
		out, err = upload(ctx, c, pos[0], pos[1:], *root, *name, *commit, *release, *items, os.Stderr)
	case "import":
		dry := fs.Bool("dry-run", false, "show what would happen without importing")
		pos := parse(fs, args)
		need(pos, 3, "import jira|testrail KEY EXPORT.csv [--dry-run]")
		f, ferr := os.Open(pos[2])
		if ferr != nil {
			fail(ferr)
		}
		defer f.Close()
		out, err = c.ImportCSV(ctx, pos[1], pos[0], f, *dry)
	case "jira":
		out, err = c.Jira(ctx)
	case "jira-connect":
		pos := parse(fs, args)
		need(pos, 2, "jira-connect SITE EMAIL   (the API token is read from stdin)")
		if isTerminal(os.Stdin) {
			fmt.Fprint(os.Stderr, "Atlassian API token: ")
		}
		// The token comes from stdin so it stays out of shell history.
		b, rerr := io.ReadAll(io.LimitReader(os.Stdin, 4096))
		if rerr != nil {
			fail(rerr)
		}
		out, err = c.ConnectJira(ctx, client.JiraConnection{Site: pos[0], Email: pos[1], Token: strings.TrimSpace(string(b))})
	case "jira-pull":
		jql := fs.String("jql", "", "JQL; default: project = KEY ORDER BY updated DESC")
		limit := fs.Int("limit", 0, "most issues to read (default 1000, up to 5000)")
		dry := fs.Bool("dry-run", false, "show what would happen without importing")
		pos := parse(fs, args)
		need(pos, 1, "jira-pull KEY [--jql Q] [--limit N] [--dry-run]")
		q := *jql
		if q == "" {
			q = "project = " + pos[0] + " ORDER BY updated DESC"
		}
		out, err = c.PullJira(ctx, pos[0], q, *limit, *dry)
	case "jira-sync":
		jql := fs.String("jql", "", "JQL; default: project = KEY")
		wait := fs.Bool("wait", false, "show progress until the sync finishes")
		pos := parse(fs, args)
		need(pos, 1, "jira-sync KEY [--jql Q] [--wait]")
		q := *jql
		if q == "" {
			q = "project = " + pos[0]
		}
		s, serr := c.StartJiraSync(ctx, pos[0], q)
		if serr == nil && *wait {
			s, serr = waitSync(ctx, c, pos[0], s)
		}
		out, err = s, serr
	case "jira-sync-status":
		pos := parse(fs, args)
		need(pos, 1, "jira-sync-status KEY")
		out, err = c.JiraSyncStatus(ctx, pos[0])
	case "jira-sync-stop":
		pos := parse(fs, args)
		need(pos, 1, "jira-sync-stop KEY")
		out, err = c.StopJiraSync(ctx, pos[0])
	case "confluence-spaces":
		pos := parse(fs, args)
		need(pos, 1, "confluence-spaces KEY")
		out, err = c.ConfluenceSpaces(ctx, pos[0])
	case "confluence-sync":
		all := fs.Bool("all", false, "every space the connection can see")
		manual := fs.Bool("manual", false, "don't sync again on its own every hour")
		wait := fs.Bool("wait", false, "show progress until every sync finishes")
		pos := parse(fs, args)
		if len(pos) == 0 {
			need(pos, 1, "confluence-sync KEY [SPACE...] [--all] [--manual] [--wait]")
		}
		var links []client.ConfluenceLink
		var serr error
		if len(pos) > 1 || *all {
			links, serr = c.LinkConfluence(ctx, pos[0], pos[1:], *all, !*manual)
		} else {
			links, serr = c.SyncConfluence(ctx, pos[0])
		}
		if serr == nil && *wait {
			links, serr = waitConfluence(ctx, c, pos[0], links)
		}
		out, err = links, serr
	case "confluence-status":
		pos := parse(fs, args)
		need(pos, 1, "confluence-status KEY")
		out, err = c.ConfluenceLinks(ctx, pos[0])
	case "confluence-stop":
		pos := parse(fs, args)
		need(pos, 2, "confluence-stop KEY SPACE")
		links, lerr := c.ConfluenceLinks(ctx, pos[0])
		if lerr != nil {
			out, err = nil, lerr
			break
		}
		err = fmt.Errorf("%s is not synced into %s", pos[1], pos[0])
		for _, l := range links {
			if strings.EqualFold(l.SpaceKey, pos[1]) {
				out, err = c.StopConfluence(ctx, pos[0], l.ID)
			}
		}
	case "testrail":
		out, err = c.TestRail(ctx)
	case "testrail-connect":
		pos := parse(fs, args)
		need(pos, 2, "testrail-connect SITE EMAIL   (the API key is read from stdin)")
		if isTerminal(os.Stdin) {
			fmt.Fprint(os.Stderr, "TestRail API key: ")
		}
		b, rerr := io.ReadAll(io.LimitReader(os.Stdin, 4096))
		if rerr != nil {
			fail(rerr)
		}
		out, err = c.ConnectTestRail(ctx, client.TestRailConnection{Site: pos[0], Email: pos[1], Key: strings.TrimSpace(string(b))})
	case "testrail-projects":
		out, err = c.TestRailProjects(ctx)
	case "testrail-pull":
		project := fs.Int("project", 0, "TestRail project id (see testrail-projects)")
		suite := fs.Int("suite", 0, "one suite id; default: every suite")
		dry := fs.Bool("dry-run", false, "show what would happen without importing")
		pos := parse(fs, args)
		need(pos, 1, "testrail-pull KEY --project N [--suite N] [--dry-run]")
		if *project <= 0 {
			fail(fmt.Errorf("testrail-pull needs --project; run trace testrail-projects to see the ids"))
		}
		out, err = c.PullTestRail(ctx, pos[0], *project, *suite, *dry)
	case "testrail-runs":
		project := fs.Int("project", 0, "TestRail project id (see testrail-projects)")
		suite := fs.Int("suite", 0, "one suite id; default: every suite")
		days := fs.Int("days", 0, "only runs created in the last N days; default: all")
		limit := fs.Int("limit", 0, "at most N runs, newest first; default 100")
		dry := fs.Bool("dry-run", false, "show what would happen without importing")
		pos := parse(fs, args)
		need(pos, 1, "testrail-runs KEY --project N [--suite N] [--days N] [--limit N] [--dry-run]")
		if *project <= 0 {
			fail(fmt.Errorf("testrail-runs needs --project; run trace testrail-projects to see the ids"))
		}
		out, err = c.PullTestRailRuns(ctx, pos[0], client.TestRailRuns{Project: *project, Suite: *suite, Days: *days, Limit: *limit}, *dry)
	case "search":
		limit := fs.Int("limit", 0, "")
		pos := parse(fs, args)
		need(pos, 1, "search 'QUERY' [--limit N]")
		out, err = c.Search(ctx, pos[0], *limit)
	case "dashboard":
		pos := parse(fs, args)
		need(pos, 1, "dashboard KEY")
		out, err = c.Dashboard(ctx, pos[0])
	case "ai":
		out, err = c.AI(ctx)
	case "ai-key":
		var in client.AISettings
		fs.StringVar(&in.Model, "model", "", "Claude model ID")
		parse(fs, args)
		if in.Model == "" || !isTerminal(os.Stdin) {
			// The key comes from stdin so it stays out of shell history.
			b, rerr := io.ReadAll(io.LimitReader(os.Stdin, 4096))
			if rerr != nil {
				fail(rerr)
			}
			in.APIKey = strings.TrimSpace(string(b))
		}
		out, err = c.SetAI(ctx, in)
	case "draft":
		pos := parse(fs, args)
		need(pos, 1, "draft REF")
		out, err = c.DraftTests(ctx, pos[0])
	case "drafts":
		status := fs.String("status", "", "")
		pos := parse(fs, args)
		need(pos, 1, "drafts REF [--status S]")
		out, err = c.Drafts(ctx, pos[0], *status)
	case "accept":
		var in client.DraftEdits
		fs.StringVar(&in.Title, "title", "", "")
		fs.StringVar(&in.Preconditions, "precondition", "", "")
		pos := parse(fs, args)
		need(pos, 1, "accept DRAFT_ID [--title T] [--precondition TEXT]")
		out, err = c.AcceptDraft(ctx, pos[0], in)
	case "reject":
		pos := parse(fs, args)
		need(pos, 1, "reject DRAFT_ID")
		out, err = c.RejectDraft(ctx, pos[0])
	case "mcp":
		if err := runMCP(ctx, c); err != nil && !errors.Is(err, context.Canceled) {
			fail(err)
		}
		return
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n\n%s", cmd, usage)
		os.Exit(2)
	}
	if err != nil {
		fail(err)
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	enc.Encode(out)
}

func login(ctx context.Context, cfg client.Config) (any, error) {
	if cfg.Token == "" {
		return nil, errors.New("--token is required: make one with POST /v1/tokens or in the web app")
	}
	c := client.New(client.Config{URL: cfg.URL, Token: cfg.Token})
	me, err := c.Me(ctx)
	if err != nil {
		return nil, err
	}
	if cfg.Workspace == "" {
		wss, _ := me.(map[string]any)["workspaces"].([]any)
		if len(wss) == 1 {
			cfg.Workspace, _ = wss[0].(map[string]any)["id"].(string)
		}
	}
	path, err := client.SaveConfig(cfg)
	if err != nil {
		return nil, err
	}
	return map[string]any{"saved": path, "workspace": cfg.Workspace, "me": me}, nil
}

// isTerminal reports whether f is an interactive terminal rather than a pipe or file.
// readLines reads non-empty, trimmed lines, such as the output of git diff --name-only.
func readLines(r io.Reader) []string {
	if f, ok := r.(*os.File); ok && isTerminal(f) {
		return nil
	}
	b, err := io.ReadAll(io.LimitReader(r, 4<<20))
	if err != nil {
		fail(err)
	}
	var out []string
	for _, l := range strings.Split(string(b), "\n") {
		if l = strings.TrimSpace(l); l != "" {
			out = append(out, l)
		}
	}
	return out
}

func isTerminal(f *os.File) bool {
	st, err := f.Stat()
	return err == nil && st.Mode()&os.ModeCharDevice != 0
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "trace:", err)
	os.Exit(1)
}

// waitRun polls a run until every test has a result, printing progress to stderr. It gives the
// run's counts, and whether every test passed.
func waitRun(ctx context.Context, c *client.Client, ref string, every time.Duration) (map[string]any, bool, error) {
	said := -1
	for {
		raw, err := c.Run(ctx, ref)
		if err != nil {
			return nil, false, err
		}
		b, _ := json.Marshal(raw)
		var run struct {
			Name        string  `json:"name"`
			CompletedAt *string `json:"completed_at"`
			Results     []struct {
				CaseRef, Title, Status, Message string
			} `json:"results"`
		}
		if err := json.Unmarshal(b, &run); err != nil {
			return nil, false, err
		}
		counts := map[string]int{}
		failures := []map[string]string{}
		for _, r := range run.Results {
			counts[r.Status]++
			if r.Status != "passed" {
				failures = append(failures, map[string]string{"case": r.CaseRef, "title": r.Title, "status": r.Status, "message": r.Message})
			}
		}
		if done := len(run.Results) - counts["untested"]; done != said {
			said = done
			fmt.Fprintf(os.Stderr, "%s: %d of %d tests done\n", ref, done, len(run.Results))
		}
		if run.CompletedAt != nil {
			return map[string]any{"run": ref, "name": run.Name, "summary": counts, "failures": failures}, len(run.Results) > 0 && len(failures) == 0, nil
		}
		select {
		case <-ctx.Done():
			return nil, false, fmt.Errorf("%s is still waiting for results (%d of %d); is a runner connected?", ref, said, len(run.Results))
		case <-time.After(every):
		}
	}
}

// waitSync polls a sync until it stops running, printing progress to stderr.
func waitSync(ctx context.Context, c *client.Client, key string, s *client.JiraSync) (*client.JiraSync, error) {
	for s != nil && s.Status == "running" {
		total := "?"
		if s.Total != nil {
			total = fmt.Sprint(*s.Total)
		}
		fmt.Fprintf(os.Stderr, "\r%d of %s read, %d new, %d updated, %d unchanged   ", s.Fetched, total, s.Created, s.Updated, s.Skipped)
		select {
		case <-ctx.Done():
			return s, ctx.Err()
		case <-time.After(2 * time.Second):
		}
		var err error
		if s, err = c.JiraSyncStatus(ctx, key); err != nil {
			return nil, err
		}
	}
	fmt.Fprintln(os.Stderr)
	return s, nil
}

// waitConfluence shows each space's progress until none is running.
func waitConfluence(ctx context.Context, c *client.Client, key string, links []client.ConfluenceLink) ([]client.ConfluenceLink, error) {
	for {
		running := false
		parts := []string{}
		for _, l := range links {
			s := l.Sync
			if s == nil {
				continue
			}
			if s.Status == "running" {
				running = true
			}
			if s.Phase == "listing" && s.Status == "running" {
				parts = append(parts, l.SpaceKey+": reading the page list")
			} else {
				parts = append(parts, fmt.Sprintf("%s: %d of %d pages, %d files, %d comments", l.SpaceKey, s.Copied, s.Due, s.Attachments, s.Comments))
			}
		}
		fmt.Fprintf(os.Stderr, "\r%s   ", strings.Join(parts, "; "))
		if !running {
			fmt.Fprintln(os.Stderr)
			return links, nil
		}
		select {
		case <-ctx.Done():
			return links, ctx.Err()
		case <-time.After(2 * time.Second):
		}
		var err error
		if links, err = c.ConfluenceLinks(ctx, key); err != nil {
			return nil, err
		}
	}
}

// firstSubtaskType names the project's first subtask issue type.
func firstSubtaskType(ctx context.Context, c *client.Client, key string) (string, error) {
	raw, err := c.IssueTypes(ctx, key)
	if err != nil {
		return "", err
	}
	b, _ := json.Marshal(raw)
	var types []client.IssueType
	if err := json.Unmarshal(b, &types); err != nil {
		return "", err
	}
	for _, t := range types {
		if t.Subtask {
			return t.Name, nil
		}
	}
	return "", fmt.Errorf("%s has no subtask issue type; add one with trace issue-types-set", key)
}

// boardColumns reads --column values such as "Testing=Ready for QA,Ready for UAT".
func boardColumns(cols []string) ([]client.BoardColumn, error) {
	out := make([]client.BoardColumn, 0, len(cols))
	for _, c := range cols {
		name, states, ok := strings.Cut(c, "=")
		if !ok || strings.TrimSpace(name) == "" {
			return nil, fmt.Errorf(`--column %q: write it as "Name=Status,Status"`, c)
		}
		col := client.BoardColumn{Name: strings.TrimSpace(name), States: []string{}}
		for _, s := range strings.Split(states, ",") {
			if s = strings.TrimSpace(s); s != "" {
				col.States = append(col.States, s)
			}
		}
		out = append(out, col)
	}
	return out, nil
}
