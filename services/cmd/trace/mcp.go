package main

import (
	"context"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/hiroksarker/trace/services/internal/client"
)

const instructions = `Trace is a project and test management tool. Work items have ids like WEB-12,
test cases WEB-TC-4 and test runs WEB-RUN-2. Before working on an item, call claim_item so no
other agent takes it, and release_item when you stop. Every change you make is recorded in the
item's history under your agent name.`

type (
	keyIn struct {
		Key string `json:"key" jsonschema:"project key, such as WEB"`
	}
	boardIn struct {
		Key   string `json:"key" jsonschema:"project key, such as WEB"`
		Board string `json:"board" jsonschema:"the board's name, such as QA board (see list_boards)"`
	}
	searchIn struct {
		Query string `json:"query" jsonschema:"TQL query, such as: type = bug AND status != done ORDER BY priority DESC. Fields: project type status (stage) state (the project's own status) priority severity assignee (or me) release sprint title description text claimed claimedby created updated coverage (none, partial, full) label component (the project's components, such as Payments) issuetype (the project's own type, such as QA Subtask) subtask (true or false) key. Operators: = != ~ !~ > >= < <= IN, NOT IN, IS EMPTY, AND, OR, NOT, parentheses, ORDER BY"`
		Limit int    `json:"limit,omitempty" jsonschema:"most items to return, 1-500; default 100"`
	}
	browserRunIn struct {
		Key string `json:"key" jsonschema:"project key, such as WEB"`
		client.BrowserRun
		DryRun bool `json:"dryRun,omitempty" jsonschema:"only show how each step reads"`
	}
	suiteRunIn struct {
		Key string `json:"key" jsonschema:"project key, such as WEB"`
		client.SuiteRun
		DryRun bool `json:"dryRun,omitempty" jsonschema:"only show how each step reads"`
	}
	roadmapIn struct {
		Keys      []string `json:"keys,omitempty" jsonschema:"project keys, such as [WEB, APP]; leave out for every project"`
		Completed string   `json:"completed,omitempty" jsonschema:"done epics are left out; 1m, 3m or 6m keeps those finished that recently, all keeps every one"`
	}
	refIn struct {
		Ref string `json:"ref" jsonschema:"work item id, such as WEB-12"`
	}
	caseRefIn struct {
		Ref string `json:"ref" jsonschema:"test case id, such as WEB-TC-4"`
	}
	runRefIn struct {
		Ref string `json:"ref" jsonschema:"test run id, such as WEB-RUN-2"`
	}
	releaseIn struct {
		ReleaseID string `json:"releaseId" jsonschema:"release id from get_project"`
	}
	listItemIn struct {
		Key       string `json:"key" jsonschema:"project key, such as WEB"`
		Status    string `json:"status,omitempty" jsonschema:"backlog, todo, in_progress, in_review or done"`
		State     string `json:"state,omitempty" jsonschema:"the project's own status by name, such as Ready for QA"`
		Component string `json:"component,omitempty" jsonschema:"one of the project's components by name, such as Payments"`
		Type      string `json:"type,omitempty" jsonschema:"epic, story, task or bug"`
		IssueType string `json:"issueType,omitempty" jsonschema:"one of the project's issue types by name, such as QA Subtask"`
		Claimed   string `json:"claimed,omitempty" jsonschema:"true or false"`
	}
	createItemIn struct {
		Key string `json:"key" jsonschema:"project key, such as WEB"`
		client.NewItem
	}
	updateItemIn struct {
		Ref string `json:"ref" jsonschema:"work item id, such as WEB-12"`
		client.ItemChanges
	}
	nextIn struct {
		Key   string `json:"key" jsonschema:"project key, such as WEB"`
		Type  string `json:"type,omitempty" jsonschema:"only this item type"`
		Claim bool   `json:"claim,omitempty" jsonschema:"also claim the item"`
	}
	criterionIn struct {
		Ref  string `json:"ref" jsonschema:"work item id, such as WEB-12"`
		Text string `json:"text"`
	}
	coverIn struct {
		CriterionID string `json:"criterionId" jsonschema:"acceptance criterion id from get_item"`
		CaseRef     string `json:"caseRef" jsonschema:"test case id, such as WEB-TC-4"`
	}
	createCaseIn struct {
		Key string `json:"key" jsonschema:"project key, such as WEB"`
		client.NewCase
	}
	startRunIn struct {
		Key string `json:"key" jsonschema:"project key, such as WEB"`
		client.NewRun
	}
	resultIn struct {
		RunRef string `json:"runRef" jsonschema:"test run id, such as WEB-RUN-2"`
		client.Result
	}
	bugIn struct {
		RunRef   string `json:"runRef" jsonschema:"test run id, such as WEB-RUN-2"`
		CaseRef  string `json:"caseRef" jsonschema:"the failed test case, such as WEB-TC-4"`
		Severity string `json:"severity,omitempty" jsonschema:"minor, major or critical (default major)"`
		Title    string `json:"title,omitempty"`
	}
	triageIn struct {
		RunRef string `json:"runRef" jsonschema:"test run id, such as WEB-RUN-2"`
		UseAI  bool   `json:"useAi,omitempty" jsonschema:"ask the workspace's model to review the rule-based groups"`
	}
	fileGroupIn struct {
		RunRef   string `json:"runRef" jsonschema:"test run id, such as WEB-RUN-2"`
		Group    int    `json:"group" jsonschema:"group id from triage_run"`
		Title    string `json:"title,omitempty"`
		Severity string `json:"severity,omitempty" jsonschema:"minor, major or critical; bugs only"`
	}
	codeIn struct {
		Ref   string `json:"ref" jsonschema:"work item id, such as WEB-12"`
		UseAI bool   `json:"useAi,omitempty" jsonschema:"let the workspace's model write the summary, check the acceptance criteria and suggest tests; the risk level stays the rules'"`
	}
	commitsIn struct {
		Key   string `json:"key" jsonschema:"project key, such as WEB"`
		UseAI bool   `json:"useAi,omitempty" jsonschema:"also ask the workspace's model which item each commit belongs to; links nothing"`
	}
	linkCommitIn struct {
		ID  string `json:"id" jsonschema:"the unlinked commit's id from list_unlinked_commits"`
		Ref string `json:"ref" jsonschema:"work item id to link it to, such as WEB-12"`
	}
	casesIn struct {
		Key     string `json:"key" jsonschema:"project key, such as WEB"`
		Feature string `json:"feature,omitempty" jsonschema:"only this feature folder and the folders under it"`
	}
	mapCaseIn struct {
		CaseRef string `json:"caseRef" jsonschema:"test case, such as WEB-TC-4"`
		ItemRef string `json:"itemRef" jsonschema:"the story or epic it tests, such as WEB-3"`
	}
	itemIn struct {
		Ref string `json:"ref" jsonschema:"story, epic or task id, such as WEB-3"`
	}
	picksIn struct {
		Key    string   `json:"key" jsonschema:"project key, such as WEB"`
		Files  []string `json:"files" jsonschema:"paths the change touches, as git diff --name-only prints them"`
		Commit string   `json:"commit,omitempty" jsonschema:"the commit under test; Trace keeps its files to learn from later results"`
		Limit  int      `json:"limit,omitempty"`
	}
	gapsIn struct {
		Key       string `json:"key" jsonschema:"project key, such as WEB"`
		ReleaseID string `json:"releaseId,omitempty" jsonschema:"only stories in this release"`
	}
	briefIn struct {
		ReleaseID string `json:"releaseId"`
		UseAI     bool   `json:"useAi,omitempty" jsonschema:"ask the workspace's model to write the brief; the verdict stays the rules'"`
	}
	dashboardIn struct {
		ID string `json:"id" jsonschema:"dashboard id, from list_dashboards"`
	}
	noIn struct{}
)

// tool registers a handler whose result is passed through as JSON.
func tool[In any](s *mcp.Server, name, desc string, fn func(context.Context, In) (any, error)) {
	mcp.AddTool(s, &mcp.Tool{Name: name, Description: desc},
		func(ctx context.Context, _ *mcp.CallToolRequest, in In) (*mcp.CallToolResult, any, error) {
			out, err := fn(ctx, in)
			return nil, out, err
		})
}

// newMCPServer builds the MCP server: one tool per Trace operation.
func newMCPServer(c *client.Client) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: "trace", Version: version}, &mcp.ServerOptions{Instructions: instructions})

	tool(s, "whoami", "Your account, how your changes are attributed, and your workspaces.",
		func(ctx context.Context, _ noIn) (any, error) { return c.Me(ctx) })
	tool(s, "list_members", "People in the workspace, with the ids used for assignees.",
		func(ctx context.Context, _ noIn) (any, error) { return c.Members(ctx) })
	tool(s, "list_projects", "Projects in the workspace.",
		func(ctx context.Context, _ noIn) (any, error) { return c.Projects(ctx) })
	tool(s, "get_project", "A project with its releases and sprints.",
		func(ctx context.Context, in keyIn) (any, error) { return c.Project(ctx, in.Key) })
	tool(s, "get_workflow", "A project's own statuses in board order, each with its stage (backlog, todo, in_progress, in_review, done). Move an item with update_item state.",
		func(ctx context.Context, in keyIn) (any, error) { return c.Workflow(ctx, in.Key) })
	tool(s, "get_issue_types", "A project's issue types in order, each based on epic, story, task or bug. Items of a subtask type need a parent (parentRef). get_item lists an item's subtasks.",
		func(ctx context.Context, in keyIn) (any, error) { return c.IssueTypes(ctx, in.Key) })
	tool(s, "list_boards", "A project's boards, as in Jira: each has a filter (TQL inside the project) and columns, each holding one or more statuses. Statuses in no column (unmapped) stay off that board.",
		func(ctx context.Context, in keyIn) (any, error) { return c.Boards(ctx, in.Key) })
	tool(s, "get_board", "One board by name, with its columns and the refs its filter lets in (null means all of the project's work). An item shows in the column holding its status.",
		func(ctx context.Context, in boardIn) (any, error) { return c.Board(ctx, in.Key, in.Board) })
	tool(s, "get_roadmap", "Epics and releases on one timeline for one or more projects (a portfolio). Each epic has start and end days (set on it, or borrowed from its release and sprints: see startFrom and endFrom), progress, open bugs and health: done, late, at_risk, on_track or unscheduled. Done epics are left out unless completed keeps them. Set an epic's dates with update_item startDate and dueDate.",
		func(ctx context.Context, in roadmapIn) (any, error) { return c.Roadmap(ctx, in.Keys, in.Completed) })
	tool(s, "list_components", "A project's components (the parts of the product, such as Payments), with their leads and how many open items each has.",
		func(ctx context.Context, in keyIn) (any, error) { return c.Components(ctx, in.Key) })
	tool(s, "list_items", "Work items in a project, optionally filtered.",
		func(ctx context.Context, in listItemIn) (any, error) {
			return c.Items(ctx, in.Key, map[string]string{
				"status": in.Status, "state": in.State, "component": in.Component, "type": in.Type, "issueType": in.IssueType,
				"claimed": in.Claimed,
			})
		})
	tool(s, "search_items", "Find work items across the workspace with a TQL query, like Jira's JQL.",
		func(ctx context.Context, in searchIn) (any, error) { return c.Search(ctx, in.Query, in.Limit) })
	tool(s, "get_item", "One work item with its acceptance criteria, test coverage and history.",
		func(ctx context.Context, in refIn) (any, error) { return c.Item(ctx, in.Ref) })
	tool(s, "create_item", "Create a work item. Give stories acceptance criteria.",
		func(ctx context.Context, in createItemIn) (any, error) { return c.CreateItem(ctx, in.Key, in.NewItem) })
	tool(s, "update_item", "Change a work item: title, description, status, issue type, priority, severity, assignee or components.",
		func(ctx context.Context, in updateItemIn) (any, error) {
			return c.UpdateItem(ctx, in.Ref, in.ItemChanges)
		})
	tool(s, "claim_item", "Claim a work item so no other agent or person takes it. Fails if someone else holds it.",
		func(ctx context.Context, in refIn) (any, error) { return c.Claim(ctx, in.Ref) })
	tool(s, "release_item", "Release your claim on a work item.",
		func(ctx context.Context, in refIn) (any, error) { return c.Release(ctx, in.Ref) })
	tool(s, "next_item", "The highest-priority unclaimed item in To do, optionally claiming it.",
		func(ctx context.Context, in nextIn) (any, error) {
			item, err := c.Next(ctx, in.Key, in.Type)
			if err != nil || !in.Claim {
				return item, err
			}
			ref, _ := item.(map[string]any)["ref"].(string)
			return c.Claim(ctx, ref)
		})
	tool(s, "add_criterion", "Add an acceptance criterion to a work item.",
		func(ctx context.Context, in criterionIn) (any, error) { return c.AddCriterion(ctx, in.Ref, in.Text) })
	tool(s, "get_case", "One test case with the stories it covers.",
		func(ctx context.Context, in caseRefIn) (any, error) { return c.Case(ctx, in.Ref) })
	tool(s, "create_case", "Create a test case with steps.",
		func(ctx context.Context, in createCaseIn) (any, error) { return c.CreateCase(ctx, in.Key, in.NewCase) })
	tool(s, "link_coverage", "Mark that a test case covers an acceptance criterion.",
		func(ctx context.Context, in coverIn) (any, error) { return c.Cover(ctx, in.CriterionID, in.CaseRef) })
	tool(s, "start_run", "Start a manual test run, TestRail style: from a list of cases, every case, one feature folder, a story or epic (an epic includes its stories), or everything covering a sprint or release.",
		func(ctx context.Context, in startRunIn) (any, error) { return c.StartRun(ctx, in.Key, in.NewRun) })
	tool(s, "get_run", "A test run with every result and a summary.",
		func(ctx context.Context, in runRefIn) (any, error) { return c.Run(ctx, in.Ref) })
	tool(s, "record_result", "Record the result of one test case in a run.",
		func(ctx context.Context, in resultIn) (any, error) { return c.RecordResult(ctx, in.RunRef, in.Result) })
	tool(s, "file_bug", "File a bug from a failed result, prefilled with steps and linked to the story.",
		func(ctx context.Context, in bugIn) (any, error) {
			return c.FileBug(ctx, in.RunRef, in.CaseRef, in.Severity, in.Title)
		})
	tool(s, "start_browser_run", "Runs test cases written in plain English in a real browser, through a Trace runner. Steps use phrases such as: Go to \"/login\"; Type \"ann@example.com\" into \"Email\"; Click \"Sign in\"; See \"Welcome back\"; URL contains \"/menu\". Unclear steps go to the team's model; a case with a step nobody can read is blocked, not guessed. Use dryRun first to see how each step reads; results arrive on the run (get_run) as the runner reports.",
		func(ctx context.Context, in browserRunIn) (any, error) {
			return c.StartBrowserRun(ctx, in.Key, in.BrowserRun, in.DryRun, "")
		})
	tool(s, "list_suites", "The project's test suites, such as Smoke or Regression, with their tags, environments and latest runs.",
		func(ctx context.Context, in keyIn) (any, error) { return c.Suites(ctx, in.Key) })
	tool(s, "run_suite", "Runs a test suite, browser and API tests alike, through a Trace runner. Results arrive on the run (get_run) as the runner reports; triage_run groups the failures.",
		func(ctx context.Context, in suiteRunIn) (any, error) {
			return c.RunSuite(ctx, in.Key, in.SuiteRun, in.DryRun)
		})
	tool(s, "list_runs", "Test runs in a project, newest first, with pass and fail counts.",
		func(ctx context.Context, in keyIn) (any, error) { return c.Runs(ctx, in.Key) })
	tool(s, "triage_run", "Group a run's failures by likely cause (product bug, test bug, environment, flaky) with a draft bug for each group.",
		func(ctx context.Context, in triageIn) (any, error) { return c.Triage(ctx, in.RunRef, in.UseAI) })
	tool(s, "file_triage_group", "File one triage group: a bug for a product bug, a task otherwise. Each group can be filed once.",
		func(ctx context.Context, in fileGroupIn) (any, error) {
			return c.FileTriageGroup(ctx, in.RunRef, in.Group, in.Title, in.Severity)
		})
	tool(s, "list_cases", "Test cases with their feature folder and the stories or epics they are mapped to.",
		func(ctx context.Context, in casesIn) (any, error) { return c.Cases(ctx, in.Key, in.Feature) })
	tool(s, "map_case", "Map a test case to the story or epic it tests, so the item shows the case and its latest result.",
		func(ctx context.Context, in mapCaseIn) (any, error) { return c.MapCase(ctx, in.CaseRef, in.ItemRef) })
	tool(s, "item_tests", "A story's, epic's or task's test cases with their latest result (manual, CI pipeline, TestRail or browser), failing first. An epic includes its stories' tests.",
		func(ctx context.Context, in itemIn) (any, error) { return c.ItemTests(ctx, in.Ref) })
	tool(s, "code_summary", "Summarise the GitHub commits and pull requests linked to a work item: what changed, risks with the files they rest on, tests to run, and (with useAi) how the code lines up with the acceptance criteria and which tests to add.",
		func(ctx context.Context, in codeIn) (any, error) { return c.CodeSummary(ctx, in.Ref, in.UseAI) })
	tool(s, "list_unlinked_commits", "Commits pushed to GitHub that name no work item, each with the items it most likely belongs to and why. Check the reasons before linking.",
		func(ctx context.Context, in commitsIn) (any, error) {
			if in.UseAI {
				return c.SuggestCommits(ctx, in.Key)
			}
			return c.UnlinkedCommits(ctx, in.Key)
		})
	tool(s, "link_commit", "Link an unlinked commit to a work item, so it shows on that item with its other GitHub links.",
		func(ctx context.Context, in linkCommitIn) (any, error) { return c.LinkCommit(ctx, in.ID, in.Ref) })
	tool(s, "pick_tests", "Rank the tests most likely to catch a regression in a change, from changed files and past failures, with reasons.",
		func(ctx context.Context, in picksIn) (any, error) {
			return c.PickTests(ctx, in.Key, in.Files, in.Commit, in.Limit)
		})
	tool(s, "coverage_gaps", "Acceptance criteria with no test, stories with no criteria, recently changed code no test relates to, and tests not run for 30 days.",
		func(ctx context.Context, in gapsIn) (any, error) { return c.CoverageGaps(ctx, in.Key, in.ReleaseID) })
	tool(s, "release_brief", "Write a go or no-go brief for a release: verdict, risks with evidence, what must be fixed, and what to do next.",
		func(ctx context.Context, in briefIn) (any, error) { return c.ReleaseBrief(ctx, in.ReleaseID, in.UseAI) })
	tool(s, "list_dashboards", "Custom dashboards you can open: your own and the ones shared with the workspace.",
		func(ctx context.Context, _ noIn) (any, error) { return c.Dashboards(ctx) })
	tool(s, "get_dashboard", "A custom dashboard with live data for every widget: counts, breakdowns, open-over-time trends, lists, test runs and release readiness.",
		func(ctx context.Context, in dashboardIn) (any, error) { return c.CustomDashboard(ctx, in.ID) })
	tool(s, "release_readiness", "A release's readiness score, go or no-go verdict, and the reasons.",
		func(ctx context.Context, in releaseIn) (any, error) { return c.Readiness(ctx, in.ReleaseID) })

	return s
}

func runMCP(ctx context.Context, c *client.Client) error {
	return newMCPServer(c).Run(ctx, &mcp.StdioTransport{})
}
