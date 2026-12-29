package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/hiroksarker/trace/services/internal/client"
)

// suiteAPI answers like Trace for one suite, whose run finishes at the second look.
func suiteAPI(t *testing.T, last string) (*client.Client, *[]string) {
	t.Helper()
	calls := []string{}
	looks := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls = append(calls, r.Method+" "+r.URL.String())
		switch {
		case strings.HasSuffix(r.URL.Path, "/suites"):
			w.Write([]byte(`[{"id":"s1","name":"Smoke"},{"id":"s2","name":"Regression"}]`))
		case strings.HasSuffix(r.URL.Path, "/run"):
			w.Write([]byte(`{"run":"WEB-RUN-7"}`))
		default:
			looks++
			if looks == 1 {
				w.Write([]byte(`{"name":"Smoke","completed_at":null,"results":[{"caseRef":"WEB-TC-1","status":"passed"},{"caseRef":"WEB-TC-2","status":"untested"}]}`))
				return
			}
			w.Write([]byte(`{"name":"Smoke","completed_at":"2027-01-04T02:00:00Z","results":[{"caseRef":"WEB-TC-1","status":"passed"},{"caseRef":"WEB-TC-2","status":"` + last + `","message":"it broke"}]}`))
		}
	}))
	t.Cleanup(srv.Close)
	return client.New(client.Config{URL: srv.URL, Token: "trc_test", Workspace: "ws-1"}), &calls
}

func TestASuiteIsRunByName(t *testing.T) {
	c, calls := suiteAPI(t, "passed")
	if _, err := c.RunSuite(context.Background(), "WEB", client.SuiteRun{Suite: "regression"}, false); err != nil {
		t.Fatal(err)
	}
	if got := (*calls)[1]; got != "POST /v1/projects/WEB/suites/s2/run?dryRun=false" {
		t.Errorf("called %s", got)
	}
	_, err := c.RunSuite(context.Background(), "WEB", client.SuiteRun{Suite: "Nightly"}, false)
	if err == nil || !strings.Contains(err.Error(), "Smoke, Regression") {
		t.Errorf("want the names there are, got %v", err)
	}
}

func TestWaitingForARunSaysWhetherItPassed(t *testing.T) {
	for last, want := range map[string]bool{"passed": true, "failed": false, "blocked": false} {
		c, _ := suiteAPI(t, last)
		_, passed, err := waitRun(context.Background(), c, "WEB-RUN-7", time.Millisecond)
		if err != nil || passed != want {
			t.Errorf("last test %s: passed %v, err %v", last, passed, err)
		}
	}
	c, _ := suiteAPI(t, "passed")
	ctx, stop := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer stop()
	if _, _, err := waitRun(ctx, c, "WEB-RUN-7", time.Hour); err == nil || !strings.Contains(err.Error(), "is a runner connected?") {
		t.Errorf("want a timeout that says why, got %v", err)
	}
}
