package client

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// NewItem is the body of POST /projects/{key}/items.
type NewItem struct {
	Type        string   `json:"type,omitempty" jsonschema:"epic, story, task or bug; leave out when giving issueType"`
	IssueType   string   `json:"issueType,omitempty" jsonschema:"the project's own issue type by name, such as QA Subtask (see get_issue_types); a subtask type needs parentRef"`
	Title       string   `json:"title"`
	Description string   `json:"description,omitempty"`
	Status      string   `json:"status,omitempty" jsonschema:"backlog, todo, in_progress, in_review or done (default backlog)"`
	State       string   `json:"state,omitempty" jsonschema:"the project's own status by name, such as Ready for QA (see get_workflow); sets status too"`
	Priority    string   `json:"priority,omitempty" jsonschema:"none, low, medium, high or urgent"`
	Severity    string   `json:"severity,omitempty" jsonschema:"bugs only: minor, major or critical"`
	ParentRef   string   `json:"parentRef,omitempty" jsonschema:"parent work item, such as WEB-12"`
	ReleaseID   string   `json:"releaseId,omitempty"`
	SprintID    string   `json:"sprintId,omitempty"`
	AssigneeID  string   `json:"assigneeId,omitempty" jsonschema:"member id from list_members"`
	Criteria    []string `json:"criteria,omitempty" jsonschema:"acceptance criteria, one sentence each"`
	Components  []string `json:"components,omitempty" jsonschema:"the project's components by name, such as Payments (see list_components); with no assignee, the component lead gets the item"`
}

// ItemChanges is the body of PATCH /items/{ref}. Empty fields are left alone.
type ItemChanges struct {
	Title       string `json:"title,omitempty"`
	Description string `json:"description,omitempty"`
	Status      string `json:"status,omitempty" jsonschema:"backlog, todo, in_progress, in_review or done"`
	State       string `json:"state,omitempty" jsonschema:"the project's own status by name, such as Ready for QA (see get_workflow); sets status too"`
	IssueType   string `json:"issueType,omitempty" jsonschema:"the project's own issue type by name (see get_issue_types); changes the base type too"`
	Priority    string `json:"priority,omitempty" jsonschema:"none, low, medium, high or urgent"`
	Severity    string `json:"severity,omitempty" jsonschema:"minor, major or critical"`
	AssigneeID  string `json:"assigneeId,omitempty" jsonschema:"member id from list_members"`
	StartDate   string `json:"startDate,omitempty" jsonschema:"roadmap start day, such as 2027-03-01"`
	DueDate     string `json:"dueDate,omitempty" jsonschema:"roadmap due day, such as 2027-03-31; an epic without one ends with its release or sprints"`
	// A pointer, so an empty list (no components) is sent while nil leaves them alone.
	Components *[]string `json:"components,omitempty" jsonschema:"replaces the item's components, by name (see list_components); an empty list removes them all"`
}

// TestStep is one step of a test case.
type TestStep struct {
	Action   string `json:"action"`
	Expected string `json:"expected,omitempty"`
}

// NewCase is the body of POST /projects/{key}/cases.
type NewCase struct {
	Title         string     `json:"title"`
	Preconditions string     `json:"preconditions,omitempty"`
	Steps         []TestStep `json:"steps,omitempty"`
	AutomationKey string     `json:"automationKey,omitempty" jsonschema:"name the automated test reports under, such as 'checkout.spec.ts > pays by card'"`
	Tags          []string   `json:"tags,omitempty"`
	Feature       string     `json:"feature,omitempty" jsonschema:"feature folder, as a TestRail section path such as 'Checkout > Payments'"`
	ItemRefs      []string   `json:"itemRefs,omitempty" jsonschema:"stories or epics this case tests, such as WEB-3"`
}

// NewRun is the body of POST /projects/{key}/runs.
type NewRun struct {
	Name      string   `json:"name"`
	CaseRefs  []string `json:"caseRefs,omitempty" jsonschema:"test cases to include, such as WEB-TC-4"`
	Scope     string   `json:"scope,omitempty" jsonschema:"all (every case), feature (a folder), item (a story or epic and its stories), sprint or release"`
	Feature   string   `json:"feature,omitempty" jsonschema:"with scope feature: the folder, such as 'Checkout > Payments'"`
	ItemRef   string   `json:"itemRef,omitempty" jsonschema:"with scope item: the story or epic, such as WEB-3"`
	ReleaseID string   `json:"releaseId,omitempty"`
	SprintID  string   `json:"sprintId,omitempty"`
}

// Result is the body of POST /runs/{ref}/results.
type Result struct {
	CaseRef    string `json:"caseRef"`
	Status     string `json:"status" jsonschema:"passed, blocked, retest, failed, untested or skipped"`
	Message    string `json:"message,omitempty" jsonschema:"the tester's comment"`
	DurationMs int    `json:"durationMs,omitempty" jsonschema:"time spent, in milliseconds"`
}

func p(s string) string { return url.PathEscape(s) }

func (c *Client) Me(ctx context.Context) (any, error) { return c.Call(ctx, "GET", "/me", nil) }
func (c *Client) Members(ctx context.Context) (any, error) {
	return c.Call(ctx, "GET", "/members", nil)
}

// Access shows a project's roles, people and groups.
func (c *Client) Access(ctx context.Context, key string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(key)+"/access", nil)
}

// AccessCheck says whether someone (an email or member id; empty for yourself) can open a project, and why.
func (c *Client) AccessCheck(ctx context.Context, key, who string) (any, error) {
	path := "/projects/" + p(key) + "/access/check"
	if who == "" {
		return c.Call(ctx, "GET", path, nil)
	}
	kind, id, err := c.grantee(ctx, who)
	if err != nil {
		return nil, err
	}
	if kind != "members" {
		return nil, fmt.Errorf("%s is a group; give a person's email", who)
	}
	return c.Call(ctx, "GET", path+"?userId="+url.QueryEscape(id), nil)
}

// AccessGive gives a person (an email) or a group (its name) a role in a project. until is empty to keep
// the end date there is, "never" for none, or the last day as YYYY-MM-DD, in this computer's time zone.
func (c *Client) AccessGive(ctx context.Context, key, who, role, until string) (any, error) {
	kind, id, err := c.grantee(ctx, who)
	if err != nil {
		return nil, err
	}
	out, err := c.Access(ctx, key)
	if err != nil {
		return nil, err
	}
	body := map[string]any{}
	for _, r := range list(out, "roles") {
		if strings.EqualFold(fmt.Sprint(r["name"]), role) {
			body["roleId"] = r["id"]
		}
	}
	if body["roleId"] == nil {
		return nil, fmt.Errorf("%s has no role named %q; trace access %s lists them", key, role, key)
	}
	switch until {
	case "":
	case "never":
		body["expiresAt"] = nil
	default:
		day, err := time.ParseInLocation("2006-01-02", until, time.Local)
		if err != nil {
			return nil, errors.New("--until takes a date such as 2027-01-31, or never")
		}
		body["expiresAt"] = day.AddDate(0, 0, 1).Add(-time.Second).UTC().Format(time.RFC3339)
	}
	return c.Call(ctx, "PUT", "/projects/"+p(key)+"/access/"+kind+"/"+id, body)
}

// AccessBlock shuts one person out of a project, whatever their groups give them.
func (c *Client) AccessBlock(ctx context.Context, key, who string) (any, error) {
	kind, id, err := c.grantee(ctx, who)
	if err != nil {
		return nil, err
	}
	if kind != "members" {
		return nil, fmt.Errorf("%s is a group; block people one by one, or remove the group", who)
	}
	return c.Call(ctx, "PUT", "/projects/"+p(key)+"/access/members/"+id+"/block", nil)
}

// AccessRemove takes a person's own row, a block included, or a group out of a project.
func (c *Client) AccessRemove(ctx context.Context, key, who string) (any, error) {
	kind, id, err := c.grantee(ctx, who)
	if err != nil {
		return nil, err
	}
	return c.Call(ctx, "DELETE", "/projects/"+p(key)+"/access/"+kind+"/"+id, nil)
}

// Groups lists the workspace's groups.
func (c *Client) Groups(ctx context.Context) (any, error) {
	return c.Call(ctx, "GET", "/groups", nil)
}

// grantee finds a person by email or id, or a group by name, and says which kind of row they have.
func (c *Client) grantee(ctx context.Context, who string) (kind, id string, err error) {
	people, err := c.Members(ctx)
	if err != nil {
		return "", "", err
	}
	for _, m := range list(people, "") {
		if strings.EqualFold(fmt.Sprint(m["email"]), who) || m["id"] == who {
			return "members", fmt.Sprint(m["id"]), nil
		}
	}
	groups, err := c.Groups(ctx)
	if err != nil {
		return "", "", err
	}
	for _, g := range list(groups, "") {
		if strings.EqualFold(fmt.Sprint(g["name"]), who) {
			return "groups", fmt.Sprint(g["id"]), nil
		}
	}
	return "", "", fmt.Errorf("nobody and no group here is called %q", who)
}

// list reads a JSON array of objects: v itself, or its field.
func list(v any, field string) []map[string]any {
	if field != "" {
		m, _ := v.(map[string]any)
		v = m[field]
	}
	items, _ := v.([]any)
	out := make([]map[string]any, 0, len(items))
	for _, i := range items {
		if m, ok := i.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

func (c *Client) Projects(ctx context.Context) (any, error) {
	return c.Call(ctx, "GET", "/projects", nil)
}
func (c *Client) Project(ctx context.Context, key string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(key), nil)
}

// Items lists work items; filter keys: status, type, claimed (true/false), releaseId, sprintId.
func (c *Client) Items(ctx context.Context, key string, filter map[string]string) (any, error) {
	q := url.Values{}
	for k, v := range filter {
		if v != "" {
			q.Set(k, v)
		}
	}
	path := "/projects/" + p(key) + "/items"
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	return c.Call(ctx, "GET", path, nil)
}

func (c *Client) Item(ctx context.Context, ref string) (any, error) {
	return c.Call(ctx, "GET", "/items/"+p(ref), nil)
}
func (c *Client) CreateItem(ctx context.Context, key string, in NewItem) (any, error) {
	return c.Call(ctx, "POST", "/projects/"+p(key)+"/items", in)
}
func (c *Client) UpdateItem(ctx context.Context, ref string, in ItemChanges) (any, error) {
	return c.Call(ctx, "PATCH", "/items/"+p(ref), in)
}
func (c *Client) Claim(ctx context.Context, ref string) (any, error) {
	return c.Call(ctx, "POST", "/items/"+p(ref)+"/claim", nil)
}
func (c *Client) Release(ctx context.Context, ref string) (any, error) {
	return c.Call(ctx, "DELETE", "/items/"+p(ref)+"/claim", nil)
}
func (c *Client) Next(ctx context.Context, key, itemType string) (any, error) {
	path := "/projects/" + p(key) + "/next"
	if itemType != "" {
		path += "?type=" + url.QueryEscape(itemType)
	}
	return c.Call(ctx, "GET", path, nil)
}
func (c *Client) AddCriterion(ctx context.Context, ref, text string) (any, error) {
	return c.Call(ctx, "POST", "/items/"+p(ref)+"/criteria", map[string]string{"text": text})
}
func (c *Client) Cover(ctx context.Context, criterionID, caseRef string) (any, error) {
	return c.Call(ctx, "POST", "/criteria/"+p(criterionID)+"/coverage", map[string]string{"testCaseRef": caseRef})
}
func (c *Client) Case(ctx context.Context, ref string) (any, error) {
	return c.Call(ctx, "GET", "/cases/"+p(ref), nil)
}
func (c *Client) CreateCase(ctx context.Context, key string, in NewCase) (any, error) {
	return c.Call(ctx, "POST", "/projects/"+p(key)+"/cases", in)
}
func (c *Client) StartRun(ctx context.Context, key string, in NewRun) (any, error) {
	return c.Call(ctx, "POST", "/projects/"+p(key)+"/runs", in)
}
func (c *Client) Run(ctx context.Context, ref string) (any, error) {
	return c.Call(ctx, "GET", "/runs/"+p(ref), nil)
}
func (c *Client) RecordResult(ctx context.Context, runRef string, in Result) (any, error) {
	return c.Call(ctx, "POST", "/runs/"+p(runRef)+"/results", in)
}
func (c *Client) FileBug(ctx context.Context, runRef, caseRef, severity, title string) (any, error) {
	body := map[string]string{}
	if severity != "" {
		body["severity"] = severity
	}
	if title != "" {
		body["title"] = title
	}
	return c.Call(ctx, "POST", "/runs/"+p(runRef)+"/results/"+p(caseRef)+"/defect", body)
}

// Cases lists test cases, optionally in one feature folder and the folders under it.
func (c *Client) Cases(ctx context.Context, key, feature string) (any, error) {
	path := "/projects/" + p(key) + "/cases"
	if feature != "" {
		path += "?feature=" + url.QueryEscape(feature)
	}
	return c.Call(ctx, "GET", path, nil)
}
func (c *Client) Features(ctx context.Context, key string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(key)+"/features", nil)
}

// MapCase maps a test case to the story or epic it tests.
func (c *Client) MapCase(ctx context.Context, caseRef, itemRef string) (any, error) {
	return c.Call(ctx, "POST", "/cases/"+p(caseRef)+"/items", map[string]string{"ref": itemRef})
}

// ItemTests lists a story's, epic's or task's test cases with their latest results, failing first.
func (c *Client) ItemTests(ctx context.Context, ref string) (any, error) {
	return c.Call(ctx, "GET", "/items/"+p(ref)+"/tests", nil)
}
func (c *Client) CloseRun(ctx context.Context, ref string) (any, error) {
	return c.Call(ctx, "POST", "/runs/"+p(ref)+"/close", map[string]any{})
}
func (c *Client) Readiness(ctx context.Context, releaseID string) (any, error) {
	return c.Call(ctx, "GET", "/releases/"+p(releaseID)+"/readiness", nil)
}

// ---- AI (each workspace uses its own model key) ----

// AISettings changes the workspace's model or key. Empty fields keep the stored value.
type AISettings struct {
	Model  string `json:"model,omitempty"`
	APIKey string `json:"apiKey,omitempty"`
}

// JiraConnection is a Jira Cloud site with an Atlassian account's email and API token.
type JiraConnection struct {
	Site  string `json:"site"`
	Email string `json:"email"`
	Token string `json:"token"`
}

func (c *Client) Jira(ctx context.Context) (any, error) {
	return c.Call(ctx, "GET", "/jira/settings", nil)
}

// ConnectJira checks the token with Jira and stores it, encrypted, for the workspace.
func (c *Client) ConnectJira(ctx context.Context, in JiraConnection) (any, error) {
	return c.Call(ctx, "PUT", "/jira/settings", in)
}

// PullJira imports issues matching JQL straight from the connected Jira site.
func (c *Client) PullJira(ctx context.Context, projectKey, jql string, limit int, dryRun bool) (any, error) {
	body := map[string]any{"jql": jql}
	if limit > 0 {
		body["limit"] = limit
	}
	return c.Call(ctx, "POST", "/projects/"+p(projectKey)+"/import/jira-api?dryRun="+fmt.Sprint(dryRun), body)
}

// WorkflowStatus is one of a project's own statuses, tied to a stage.
type WorkflowStatus struct {
	ID    string `json:"id,omitempty"`
	Name  string `json:"name"`
	Stage string `json:"stage"`
	Items int    `json:"items,omitempty"`
}

// Workflow lists a project's own statuses in board order.
func (c *Client) Workflow(ctx context.Context, projectKey string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(projectKey)+"/workflow", nil)
}

// SetWorkflow replaces a project's statuses. Removed statuses with items need a move:
// removed status id -> the status (id or name) its items go to.
func (c *Client) SetWorkflow(ctx context.Context, projectKey string, states []WorkflowStatus, moves map[string]string) (any, error) {
	return c.Call(ctx, "PUT", "/projects/"+p(projectKey)+"/workflow", map[string]any{"states": states, "moves": moves})
}

// IssueType is one of a project's own issue types, based on epic, story, task or bug.
type IssueType struct {
	ID      string `json:"id,omitempty"`
	Name    string `json:"name"`
	Base    string `json:"base"`
	Subtask bool   `json:"subtask"`
	Items   int    `json:"items,omitempty"`
}

// IssueTypes lists a project's issue types in order.
func (c *Client) IssueTypes(ctx context.Context, projectKey string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(projectKey)+"/issue-types", nil)
}

// SetIssueTypes replaces a project's issue types. Removed types with items need a move:
// removed type id -> the type (id or name) its items become.
func (c *Client) SetIssueTypes(ctx context.Context, projectKey string, types []IssueType, moves map[string]string) (any, error) {
	return c.Call(ctx, "PUT", "/projects/"+p(projectKey)+"/issue-types", map[string]any{"types": types, "moves": moves})
}

// BoardColumn is one column of a board: one or more statuses, by name or id.
type BoardColumn struct {
	Name   string   `json:"name" jsonschema:"the column's name, such as Testing"`
	States []string `json:"states" jsonschema:"the statuses in it, by name (see get_workflow); a status goes in one column"`
}

// BoardInput creates or changes a board. Columns nil keeps them; set StatusColumns for one per status.
type BoardInput struct {
	Name          string        `json:"name,omitempty"`
	Query         *string       `json:"query,omitempty"`
	Columns       []BoardColumn `json:"-"`
	StatusColumns bool          `json:"-"`
	Position      *int          `json:"position,omitempty"`
}

func (b BoardInput) body() map[string]any {
	out := map[string]any{}
	if b.Name != "" {
		out["name"] = b.Name
	}
	if b.Query != nil {
		out["query"] = *b.Query
	}
	if b.Position != nil {
		out["position"] = *b.Position
	}
	if b.StatusColumns {
		out["columns"] = nil
	} else if b.Columns != nil {
		out["columns"] = b.Columns
	}
	return out
}

// Boards lists a project's boards with their filters and columns.
func (c *Client) Boards(ctx context.Context, projectKey string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(projectKey)+"/boards", nil)
}

// Board returns one board (by id or name) with the refs its filter lets in (null for all).
func (c *Client) Board(ctx context.Context, projectKey, board string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(projectKey)+"/boards/"+url.PathEscape(board), nil)
}

// AddBoard adds a board to a project (admins).
func (c *Client) AddBoard(ctx context.Context, projectKey string, in BoardInput) (any, error) {
	return c.Call(ctx, "POST", "/projects/"+p(projectKey)+"/boards", in.body())
}

// UpdateBoard renames a board, or changes its filter, columns or place in the list (admins).
func (c *Client) UpdateBoard(ctx context.Context, projectKey, board string, in BoardInput) (any, error) {
	return c.Call(ctx, "PATCH", "/projects/"+p(projectKey)+"/boards/"+url.PathEscape(board), in.body())
}

// RemoveBoard removes a board; a project keeps at least one.
func (c *Client) RemoveBoard(ctx context.Context, projectKey, board string) (any, error) {
	return c.Call(ctx, "DELETE", "/projects/"+p(projectKey)+"/boards/"+url.PathEscape(board), nil)
}

// Component is one part of the product a project is split into, such as Payments.
type Component struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	LeadID      string `json:"leadId,omitempty"`
}

// Components lists a project's components with their leads and item counts.
func (c *Client) Components(ctx context.Context, projectKey string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(projectKey)+"/components", nil)
}

// AddComponent adds a component to a project (admins).
func (c *Client) AddComponent(ctx context.Context, projectKey string, comp Component) (any, error) {
	return c.Call(ctx, "POST", "/projects/"+p(projectKey)+"/components", comp)
}

// RemoveComponent removes a component; its items move to moveTo (a name or id) when given.
func (c *Client) RemoveComponent(ctx context.Context, projectKey, id, moveTo string) (any, error) {
	path := "/projects/" + p(projectKey) + "/components/" + url.PathEscape(id)
	if moveTo != "" {
		path += "?moveTo=" + url.QueryEscape(moveTo)
	}
	return c.Call(ctx, "DELETE", path, nil)
}

// JiraSync is a whole-project copy from Jira, run by the server in batches.
type JiraSync struct {
	ID      string  `json:"id"`
	Status  string  `json:"status"`
	Query   string  `json:"query"`
	Total   *int    `json:"total"`
	Fetched int     `json:"fetched"`
	Created int     `json:"created"`
	Updated int     `json:"updated"`
	Skipped int     `json:"skipped"`
	Cursor  *string `json:"cursor"`
	// A later run reads issues after AfterKey and issues updated in Jira since Since.
	AfterKey *string  `json:"afterKey"`
	Since    *string  `json:"since"`
	Warnings []string `json:"warnings"`
	Error    *string  `json:"error"`
}

func (c *Client) syncCall(ctx context.Context, method, projectKey string, body any) (*JiraSync, error) {
	out, err := c.Call(ctx, method, "/projects/"+p(projectKey)+"/import/jira-api/sync", body)
	if err != nil {
		return nil, err
	}
	m, ok := out.(map[string]any)
	if !ok || m["id"] == nil {
		return nil, nil
	}
	b, _ := json.Marshal(m)
	var s JiraSync
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, err
	}
	return &s, nil
}

// StartJiraSync starts (or resumes) copying every issue that matches JQL into a project.
func (c *Client) StartJiraSync(ctx context.Context, projectKey, jql string) (*JiraSync, error) {
	return c.syncCall(ctx, "POST", projectKey, map[string]any{"jql": jql})
}

// JiraSyncStatus is the project's latest sync, or nil when it has none.
func (c *Client) JiraSyncStatus(ctx context.Context, projectKey string) (*JiraSync, error) {
	return c.syncCall(ctx, "GET", projectKey, nil)
}

// StopJiraSync stops a running sync after its current batch; starting it again resumes.
func (c *Client) StopJiraSync(ctx context.Context, projectKey string) (*JiraSync, error) {
	return c.syncCall(ctx, "DELETE", projectKey, nil)
}

// ConfluenceSync is one run of a Confluence space's sync into a project's Wiki.
type ConfluenceSync struct {
	ID          string   `json:"id"`
	Status      string   `json:"status"`
	Phase       string   `json:"phase"`
	Listed      int      `json:"listed"`
	Due         int      `json:"due"`
	Copied      int      `json:"copied"`
	Created     int      `json:"created"`
	Updated     int      `json:"updated"`
	Removed     int      `json:"removed"`
	Attachments int      `json:"attachments"`
	Comments    int      `json:"comments"`
	Warnings    []string `json:"warnings"`
	Error       *string  `json:"error"`
}

// ConfluenceLink is a Confluence space kept in step with a project's Wiki.
type ConfluenceLink struct {
	ID        string          `json:"id"`
	SpaceKey  string          `json:"spaceKey"`
	SpaceName string          `json:"spaceName"`
	Auto      bool            `json:"auto"`
	Pages     int             `json:"pages"`
	Sync      *ConfluenceSync `json:"sync"`
}

func (c *Client) confluenceLinks(ctx context.Context, method, path string, body any) ([]ConfluenceLink, error) {
	out, err := c.Call(ctx, method, path, body)
	if err != nil {
		return nil, err
	}
	b, _ := json.Marshal(out)
	var links []ConfluenceLink
	if err := json.Unmarshal(b, &links); err != nil {
		return nil, err
	}
	return links, nil
}

// ConfluenceSpaces lists the spaces the Jira connection can see, and which this project syncs.
func (c *Client) ConfluenceSpaces(ctx context.Context, projectKey string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(projectKey)+"/confluence/spaces", nil)
}

// ConfluenceLinks lists the spaces a project keeps in step, each with its latest run.
func (c *Client) ConfluenceLinks(ctx context.Context, projectKey string) ([]ConfluenceLink, error) {
	return c.confluenceLinks(ctx, "GET", "/projects/"+p(projectKey)+"/confluence/links", nil)
}

// LinkConfluence starts syncing spaces (by key, or all of them) into a project's Wiki.
func (c *Client) LinkConfluence(ctx context.Context, projectKey string, spaces []string, all, auto bool) ([]ConfluenceLink, error) {
	return c.confluenceLinks(ctx, "POST", "/projects/"+p(projectKey)+"/confluence/links", map[string]any{"spaces": spaces, "all": all, "auto": auto})
}

// SyncConfluence runs every linked space's sync again: only what changed is copied.
func (c *Client) SyncConfluence(ctx context.Context, projectKey string) ([]ConfluenceLink, error) {
	return c.confluenceLinks(ctx, "POST", "/projects/"+p(projectKey)+"/confluence/sync", nil)
}

// StopConfluence stops a space's running sync; the next run carries on.
func (c *Client) StopConfluence(ctx context.Context, projectKey, linkID string) ([]ConfluenceLink, error) {
	return c.confluenceLinks(ctx, "DELETE", "/projects/"+p(projectKey)+"/confluence/links/"+p(linkID)+"/sync", nil)
}

// TestRailConnection is a TestRail address with an account's email and API key.
type TestRailConnection struct {
	Site  string `json:"site"`
	Email string `json:"email"`
	Key   string `json:"key"`
}

func (c *Client) TestRail(ctx context.Context) (any, error) {
	return c.Call(ctx, "GET", "/testrail/settings", nil)
}

// ConnectTestRail checks the key with TestRail and stores it, encrypted, for the workspace.
func (c *Client) ConnectTestRail(ctx context.Context, in TestRailConnection) (any, error) {
	return c.Call(ctx, "PUT", "/testrail/settings", in)
}

// TestRailProjects lists the connected TestRail's projects and their suites.
func (c *Client) TestRailProjects(ctx context.Context) (any, error) {
	return c.Call(ctx, "GET", "/testrail/projects", nil)
}

// PullTestRail imports a TestRail project's cases (every suite, or one) into a Trace project.
func (c *Client) PullTestRail(ctx context.Context, projectKey string, project, suite int, dryRun bool) (any, error) {
	body := map[string]any{"project": project}
	if suite > 0 {
		body["suite"] = suite
	}
	return c.Call(ctx, "POST", "/projects/"+p(projectKey)+"/import/testrail-api?dryRun="+fmt.Sprint(dryRun), body)
}

// TestRailRuns says which TestRail runs to pull: from one project (and suite), the last Days days, at most Limit runs.
type TestRailRuns struct {
	Project int `json:"project"`
	Suite   int `json:"suite,omitempty"`
	Days    int `json:"days,omitempty"`
	Limit   int `json:"limit,omitempty"`
}

// PullTestRailRuns imports TestRail runs and their latest results per test into a Trace project.
// The cases must be pulled first, so results have a case to belong to.
func (c *Client) PullTestRailRuns(ctx context.Context, projectKey string, in TestRailRuns, dryRun bool) (any, error) {
	return c.Call(ctx, "POST", "/projects/"+p(projectKey)+"/import/testrail-runs?dryRun="+fmt.Sprint(dryRun), in)
}

func (c *Client) AI(ctx context.Context) (any, error) { return c.Call(ctx, "GET", "/ai/settings", nil) }
func (c *Client) SetAI(ctx context.Context, in AISettings) (any, error) {
	return c.Call(ctx, "PUT", "/ai/settings", in)
}

// DraftTests asks the workspace's model to draft test cases for a story.
// Drafts wait for a person to accept or reject them.
func (c *Client) DraftTests(ctx context.Context, ref string) (any, error) {
	return c.Call(ctx, "POST", "/items/"+p(ref)+"/test-drafts", nil)
}
func (c *Client) Drafts(ctx context.Context, ref, status string) (any, error) {
	q := ""
	if status != "" {
		q = "?status=" + url.QueryEscape(status)
	}
	return c.Call(ctx, "GET", "/items/"+p(ref)+"/test-drafts"+q, nil)
}

// DraftEdits are changes made to a draft as it is accepted.
type DraftEdits struct {
	Title         string `json:"title,omitempty"`
	Preconditions string `json:"preconditions,omitempty"`
}

func (c *Client) AcceptDraft(ctx context.Context, id string, in DraftEdits) (any, error) {
	return c.Call(ctx, "POST", "/ai/drafts/"+p(id)+"/accept", in)
}
func (c *Client) RejectDraft(ctx context.Context, id string) (any, error) {
	return c.Call(ctx, "POST", "/ai/drafts/"+p(id)+"/reject", nil)
}

// ---- search and dashboards ----

// Search runs a TQL query over the workspace.
func (c *Client) Search(ctx context.Context, query string, limit int) (any, error) {
	q := url.Values{"q": {query}}
	if limit > 0 {
		q.Set("limit", fmt.Sprint(limit))
	}
	return c.Call(ctx, "GET", "/search?"+q.Encode(), nil)
}
func (c *Client) Dashboard(ctx context.Context, key string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(key)+"/dashboard", nil)
}

// ---- runs and failure triage ----

func (c *Client) Runs(ctx context.Context, key string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(key)+"/runs", nil)
}
func (c *Client) Triage(ctx context.Context, runRef string, useAI bool) (any, error) {
	return c.Call(ctx, "POST", "/runs/"+p(runRef)+"/triage", map[string]bool{"useAi": useAI})
}
func (c *Client) TriageReport(ctx context.Context, runRef string) (any, error) {
	return c.Call(ctx, "GET", "/runs/"+p(runRef)+"/triage", nil)
}

// FileTriageGroup files one triage group as a bug (product bug) or a task.
func (c *Client) FileTriageGroup(ctx context.Context, runRef string, group int, title, severity string) (any, error) {
	body := map[string]string{}
	if title != "" {
		body["title"] = title
	}
	if severity != "" {
		body["severity"] = severity
	}
	return c.Call(ctx, "POST", fmt.Sprintf("/runs/%s/triage/groups/%d/file", p(runRef), group), body)
}

// ---- code linked to items ----

// CodeSummary summarises the commits and pull requests linked to an item: what
// changed, risks and tests to run. useAI lets the workspace's model write it.
func (c *Client) CodeSummary(ctx context.Context, ref string, useAI bool) (any, error) {
	return c.Call(ctx, "POST", "/items/"+p(ref)+"/code-summary", map[string]bool{"useAi": useAI})
}
func (c *Client) LatestCodeSummary(ctx context.Context, ref string) (any, error) {
	return c.Call(ctx, "GET", "/items/"+p(ref)+"/code-summary", nil)
}

// UnlinkedCommits lists pushed commits that named no item, with suggested items.
func (c *Client) UnlinkedCommits(ctx context.Context, key string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(key)+"/unlinked-commits", nil)
}

// SuggestCommits asks the workspace's model which item each unlinked commit belongs to. It links nothing.
func (c *Client) SuggestCommits(ctx context.Context, key string) (any, error) {
	return c.Call(ctx, "POST", "/projects/"+p(key)+"/unlinked-commits/suggest", map[string]any{})
}

// LinkCommit links an unlinked commit (by its id) to an item.
func (c *Client) LinkCommit(ctx context.Context, id, ref string) (any, error) {
	return c.Call(ctx, "POST", "/unlinked-commits/"+p(id)+"/link", map[string]string{"ref": ref})
}
func (c *Client) IgnoreCommit(ctx context.Context, id string) (any, error) {
	return c.Call(ctx, "POST", "/unlinked-commits/"+p(id)+"/ignore", map[string]any{})
}

// ---- test picks ----

// TestPicks is what POST /projects/{key}/test-picks returns.
type TestPicks struct {
	Project        string   `json:"project"`
	Files          int      `json:"files"`
	TotalCases     int      `json:"totalCases"`
	UnmatchedFiles []string `json:"unmatchedFiles"`
	Picks          []struct {
		Ref           string   `json:"ref"`
		Title         string   `json:"title"`
		AutomationKey *string  `json:"automationKey"`
		Score         int      `json:"score"`
		Reasons       []string `json:"reasons"`
	} `json:"picks"`
}

// PickTests ranks a project's tests for a change to files.
func (c *Client) PickTests(ctx context.Context, key string, files []string, commit string, limit int) (*TestPicks, error) {
	body := map[string]any{"files": files}
	if commit != "" {
		body["commit"] = commit
	}
	if limit > 0 {
		body["limit"] = limit
	}
	raw, err := c.Call(ctx, "POST", "/projects/"+p(key)+"/test-picks", body)
	if err != nil {
		return nil, err
	}
	b, err := json.Marshal(raw)
	if err != nil {
		return nil, err
	}
	var out TestPicks
	return &out, json.Unmarshal(b, &out)
}

// ---- coverage gaps and release briefs ----

func (c *Client) CoverageGaps(ctx context.Context, key, releaseID string) (any, error) {
	path := "/projects/" + p(key) + "/coverage-gaps"
	if releaseID != "" {
		path += "?releaseId=" + url.QueryEscape(releaseID)
	}
	return c.Call(ctx, "GET", path, nil)
}

// ReleaseBrief writes a new go or no-go brief for a release.
func (c *Client) ReleaseBrief(ctx context.Context, releaseID string, useAI bool) (any, error) {
	return c.Call(ctx, "POST", "/releases/"+p(releaseID)+"/brief", map[string]bool{"useAi": useAI})
}

// ---- custom dashboards ----

// Dashboards lists the caller's dashboards and the ones shared with the workspace.
func (c *Client) Dashboards(ctx context.Context) (any, error) {
	return c.Call(ctx, "GET", "/dashboards", nil)
}

// CustomDashboard returns a dashboard with live data for each of its widgets.
func (c *Client) CustomDashboard(ctx context.Context, id string) (any, error) {
	return c.Call(ctx, "GET", "/dashboards/"+p(id), nil)
}

// SaveDashboard creates a dashboard, or replaces one when id is set. Widgets follow the
// API's widget schema (count, breakdown, trend, list, runs, readiness).
func (c *Client) SaveDashboard(ctx context.Context, id, name string, shared bool, widgets json.RawMessage) (any, error) {
	body := map[string]any{"name": name, "shared": shared, "widgets": widgets}
	if id == "" {
		return c.Call(ctx, "POST", "/dashboards", body)
	}
	return c.Call(ctx, "PUT", "/dashboards/"+p(id), body)
}

// ---- audit log and sign-in policy ----

// Audit lists the workspace audit log, newest first. action may be a group such as "auth".
// With csv, it returns the export as a string.
func (c *Client) Audit(ctx context.Context, action, actor string, limit int, csv bool) (any, error) {
	q := url.Values{}
	if action != "" {
		q.Set("action", action)
	}
	if actor != "" {
		q.Set("actor", actor)
	}
	if limit > 0 {
		q.Set("limit", fmt.Sprint(limit))
	}
	path := "/audit"
	if csv {
		path += "/export.csv"
	}
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	return c.Call(ctx, "GET", path, nil)
}

// SetSSORequired turns "require Google or Microsoft sign-in" on or off (owners).
func (c *Client) SetSSORequired(ctx context.Context, required bool) (any, error) {
	return c.Call(ctx, "PUT", "/workspace/sso", map[string]bool{"required": required})
}

// Roadmap returns epics and releases on one timeline for these projects; none means every project.
// Done epics are left out unless completed keeps them: "1m", "3m" or "6m" (finished that recently) or "all".
func (c *Client) Roadmap(ctx context.Context, keys []string, completed string) (any, error) {
	path := "/roadmap?projects=" + url.QueryEscape(strings.Join(keys, ","))
	if completed != "" {
		path += "&completed=" + url.QueryEscape(completed)
	}
	return c.Call(ctx, "GET", path, nil)
}

// SuiteRun says which test suite to run, and where.
type SuiteRun struct {
	Suite       string `json:"suite" jsonschema:"the suite's name, such as Smoke (see list_suites)"`
	Environment string `json:"environment,omitempty" jsonschema:"the environment's name, such as Staging; leave out for the suite's own"`
	Name        string `json:"name,omitempty" jsonschema:"the run's name"`
}

// Suites lists a project's test suites with their latest runs.
func (c *Client) Suites(ctx context.Context, key string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(key)+"/suites", nil)
}

// idByName finds what is called name in a list the API gives, whatever its case.
func (c *Client) idByName(ctx context.Context, path, what, name string) (string, error) {
	raw, err := c.Call(ctx, "GET", path, nil)
	if err != nil {
		return "", err
	}
	b, _ := json.Marshal(raw)
	var all []struct{ ID, Name string }
	if err := json.Unmarshal(b, &all); err != nil {
		return "", err
	}
	names := make([]string, 0, len(all))
	for _, x := range all {
		if strings.EqualFold(x.Name, strings.TrimSpace(name)) || x.ID == name {
			return x.ID, nil
		}
		names = append(names, x.Name)
	}
	if len(names) == 0 {
		return "", fmt.Errorf("this project has no %ss yet", what)
	}
	return "", fmt.Errorf("no %s is called %q; there is %s", what, name, strings.Join(names, ", "))
}

// RunSuite starts a suite, or with dryRun only says how its steps read.
func (c *Client) RunSuite(ctx context.Context, key string, in SuiteRun, dryRun bool) (any, error) {
	base := "/projects/" + p(key)
	id, err := c.idByName(ctx, base+"/suites", "suite", in.Suite)
	if err != nil {
		return nil, err
	}
	body := map[string]string{}
	if in.Name != "" {
		body["name"] = in.Name
	}
	if in.Environment != "" {
		if body["environmentId"], err = c.idByName(ctx, base+"/environments", "environment", in.Environment); err != nil {
			return nil, err
		}
	}
	return c.Call(ctx, "POST", base+"/suites/"+p(id)+"/run?dryRun="+fmt.Sprint(dryRun), body)
}

// BrowserRun says which plain-English cases a browser runner should follow, and where.
type BrowserRun struct {
	BaseURL  string   `json:"baseUrl" jsonschema:"where the app under test runs, such as https://staging.example.com"`
	Name     string   `json:"name,omitempty"`
	Tag      string   `json:"tag,omitempty" jsonschema:"every case with this tag, such as smoke"`
	CaseRefs []string `json:"caseRefs,omitempty" jsonschema:"case ids, such as WEB-TC-4; used instead of tag"`
}

// StartBrowserRun plans the cases and, unless dryRun, queues the readable ones for a runner.
// ai is "", "true" or "false": by default the team's model reads steps the runner can't.
func (c *Client) StartBrowserRun(ctx context.Context, projectKey string, in BrowserRun, dryRun bool, ai string) (any, error) {
	q := "?dryRun=" + fmt.Sprint(dryRun)
	if ai != "" {
		q += "&ai=" + url.QueryEscape(ai)
	}
	return c.Call(ctx, "POST", "/projects/"+p(projectKey)+"/browser-runs"+q, in)
}

// AppInstall sends chosen events from the workspace to one place, such as a Slack channel.
type AppInstall struct {
	AppID    string   `json:"appId" jsonschema:"the marketplace app, such as slack, teams, discord, google-chat, mattermost or webhook"`
	Name     string   `json:"name,omitempty" jsonschema:"a name for this install, such as Slack #qa"`
	URL      string   `json:"url" jsonschema:"the incoming webhook address the app gives you"`
	Events   []string `json:"events,omitempty" jsonschema:"event types to send; leave out for the app's defaults"`
	Projects []string `json:"projects,omitempty" jsonschema:"project keys; leave out for every project"`
}

// Apps lists the marketplace with this workspace's installs and builtin status.
func (c *Client) Apps(ctx context.Context) (any, error) { return c.Call(ctx, "GET", "/apps", nil) }

// AppInstalls lists installs, of one app when appID is set.
func (c *Client) AppInstalls(ctx context.Context, appID string) (any, error) {
	q := ""
	if appID != "" {
		q = "?app=" + url.QueryEscape(appID)
	}
	return c.Call(ctx, "GET", "/apps/installs"+q, nil)
}

// InstallApp adds an install; the generic webhook's signing secret is in the answer, once.
func (c *Client) InstallApp(ctx context.Context, in AppInstall) (any, error) {
	return c.Call(ctx, "POST", "/apps/installs", in)
}

// TestApp sends a test message through an install now.
func (c *Client) TestApp(ctx context.Context, id string) (any, error) {
	return c.Call(ctx, "POST", "/apps/installs/"+p(id)+"/test", nil)
}

// AppDeliveries lists an install's recent deliveries, newest first.
func (c *Client) AppDeliveries(ctx context.Context, id string) (any, error) {
	return c.Call(ctx, "GET", "/apps/installs/"+p(id)+"/deliveries", nil)
}

// RemoveApp deletes an install and its delivery log.
func (c *Client) RemoveApp(ctx context.Context, id string) (any, error) {
	return c.Call(ctx, "DELETE", "/apps/installs/"+p(id), nil)
}

// ---- automation rules ----

// Rules lists the workspace's automation rules.
func (c *Client) Rules(ctx context.Context) (any, error) {
	return c.Call(ctx, "GET", "/automation/rules", nil)
}

// RuleTemplates lists the ready-made rules and the {{variables}} templates can use.
func (c *Client) RuleTemplates(ctx context.Context) (any, error) {
	return c.Call(ctx, "GET", "/automation/library", nil)
}

// SaveRule creates a rule from its JSON, or replaces one when id is set.
func (c *Client) SaveRule(ctx context.Context, id string, rule json.RawMessage) (any, error) {
	if id == "" {
		return c.Call(ctx, "POST", "/automation/rules", rule)
	}
	return c.Call(ctx, "PATCH", "/automation/rules/"+p(id), rule)
}

// EnableRule turns a rule on or off.
func (c *Client) EnableRule(ctx context.Context, id string, on bool) (any, error) {
	return c.Call(ctx, "PATCH", "/automation/rules/"+p(id), map[string]any{"enabled": on})
}

// RunRule runs a rule now: a schedule checks its query; an item rule runs on ref.
func (c *Client) RunRule(ctx context.Context, id, ref string) (any, error) {
	body := map[string]any{}
	if ref != "" {
		body["ref"] = ref
	}
	return c.Call(ctx, "POST", "/automation/rules/"+p(id)+"/run", body)
}

// RuleRuns lists what a rule did, newest first.
func (c *Client) RuleRuns(ctx context.Context, id string) (any, error) {
	return c.Call(ctx, "GET", "/automation/rules/"+p(id)+"/runs", nil)
}

// RemoveRule deletes a rule and its log.
func (c *Client) RemoveRule(ctx context.Context, id string) (any, error) {
	return c.Call(ctx, "DELETE", "/automation/rules/"+p(id), nil)
}

// CaseReview checks a project's test cases against the test design rules:
// weak cases, near duplicates and the checks the criteria's wording owes.
func (c *Client) CaseReview(ctx context.Context, key string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(key)+"/case-review", nil)
}

// TestPlan is a milestone's plan: scope and risk, known gaps, the sign-off checklist and the sign-off.
func (c *Client) TestPlan(ctx context.Context, key, releaseID string) (any, error) {
	return c.Call(ctx, "GET", "/projects/"+p(key)+"/milestones/"+p(releaseID)+"/plan", nil)
}

// SignOff records a person's QA sign-off of a milestone. The server refuses agent tokens.
func (c *Client) SignOff(ctx context.Context, key, releaseID, note string) (any, error) {
	return c.Call(ctx, "POST", "/projects/"+p(key)+"/milestones/"+p(releaseID)+"/signoff", map[string]string{"note": note})
}

// Charters lists exploratory sessions and the ones the stories' risk suggests.
func (c *Client) Charters(ctx context.Context, key, releaseID string) (any, error) {
	path := "/projects/" + p(key) + "/charters"
	if releaseID != "" {
		path += "?release=" + url.QueryEscape(releaseID)
	}
	return c.Call(ctx, "GET", path, nil)
}

// PlanCharter plans an exploratory session of one kind for a story.
func (c *Client) PlanCharter(ctx context.Context, key, kind, itemRef string) (any, error) {
	body := map[string]string{"kind": kind}
	if itemRef != "" {
		body["itemRef"] = itemRef
	}
	return c.Call(ctx, "POST", "/projects/"+p(key)+"/charters", body)
}

// UpdateCharter starts or finishes a session, or saves its notes.
func (c *Client) UpdateCharter(ctx context.Context, id, status, notes string) (any, error) {
	body := map[string]string{}
	if status != "" {
		body["status"] = status
	}
	if notes != "" {
		body["notes"] = notes
	}
	return c.Call(ctx, "PATCH", "/charters/"+p(id), body)
}
