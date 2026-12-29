package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/hiroksarker/trace/services/internal/client"
)

// connect starts the MCP server against a fake Trace API and returns a client session.
func connect(t *testing.T, api http.HandlerFunc) *mcp.ClientSession {
	t.Helper()
	srv := httptest.NewServer(api)
	t.Cleanup(srv.Close)
	c := client.New(client.Config{URL: srv.URL, Token: "trc_test", Workspace: "ws-1"})

	ctx := context.Background()
	serverT, clientT := mcp.NewInMemoryTransports()
	if _, err := newMCPServer(c).Connect(ctx, serverT, nil); err != nil {
		t.Fatal(err)
	}
	session, err := mcp.NewClient(&mcp.Implementation{Name: "test"}, nil).Connect(ctx, clientT, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { session.Close() })
	return session
}

func TestToolsAreListedWithSchemas(t *testing.T) {
	s := connect(t, func(w http.ResponseWriter, r *http.Request) {})
	res, err := s.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	byName := map[string]*mcp.Tool{}
	for _, tool := range res.Tools {
		byName[tool.Name] = tool
	}
	for _, name := range []string{"claim_item", "release_item", "next_item", "create_item", "record_result", "file_bug", "release_readiness", "search_items", "list_runs", "triage_run", "file_triage_group", "pick_tests", "list_cases", "map_case", "item_tests", "code_summary", "list_unlinked_commits", "link_commit", "coverage_gaps", "release_brief", "list_dashboards", "get_dashboard", "list_suites", "run_suite"} {
		if byName[name] == nil {
			t.Errorf("tool %s is missing", name)
		}
	}
	// Embedded request fields must appear at the top level of the input schema.
	schema, _ := json.Marshal(byName["create_item"].InputSchema)
	for _, field := range []string{`"key"`, `"title"`, `"criteria"`, `"type"`} {
		if !strings.Contains(string(schema), field) {
			t.Errorf("create_item schema lacks %s: %s", field, schema)
		}
	}
}

func TestClaimCallsTheAPIWithTokenAndWorkspace(t *testing.T) {
	var got *http.Request
	s := connect(t, func(w http.ResponseWriter, r *http.Request) {
		got = r
		w.Write([]byte(`{"ref":"WEB-12","claimed_by":"agent:claude"}`))
	})
	res, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: "claim_item", Arguments: map[string]any{"ref": "WEB-12"}})
	if err != nil {
		t.Fatal(err)
	}
	if res.IsError {
		t.Fatalf("tool error: %+v", res.Content)
	}
	if got.Method != "POST" || got.URL.Path != "/v1/items/WEB-12/claim" {
		t.Errorf("called %s %s", got.Method, got.URL.Path)
	}
	if got.Header.Get("authorization") != "Bearer trc_test" || got.Header.Get("x-trace-workspace") != "ws-1" {
		t.Errorf("headers: %v", got.Header)
	}
	text := res.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(text, "agent:claude") {
		t.Errorf("result text: %s", text)
	}
}

func TestAPIErrorsBecomeToolErrors(t *testing.T) {
	s := connect(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusConflict)
		w.Write([]byte(`{"statusCode":409,"message":"WEB-12 is claimed by agent:cursor"}`))
	})
	res, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: "claim_item", Arguments: map[string]any{"ref": "WEB-12"}})
	if err != nil {
		t.Fatal(err)
	}
	if !res.IsError || !strings.Contains(res.Content[0].(*mcp.TextContent).Text, "claimed by agent:cursor") {
		t.Fatalf("want a tool error naming the holder, got %+v", res.Content)
	}
}
