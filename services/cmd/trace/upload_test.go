package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/hiroksarker/trace/services/internal/client"
)

const oneTest = `<testsuite><testcase classname="a" name="b"/></testsuite>`

func write(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for name, body := range files {
		path := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func names(t *testing.T, dir string, files []reportFile) []string {
	t.Helper()
	var out []string
	for _, f := range files {
		rel, _ := filepath.Rel(dir, f.path)
		out = append(out, filepath.ToSlash(rel))
	}
	return out
}

func TestReportFilesFromFoldersAndPatterns(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, map[string]string{
		"reports/a.xml": oneTest, "reports/deep/er/b.xml": oneTest, "reports/wdio-0-0-junit-reporter.log": oneTest,
		"reports/log.html": "x", "reports/node_modules/pkg/c.xml": oneTest, "target/surefire-reports/TEST-x.Y.xml": oneTest,
		"target/surefire-reports/junitreports/TEST-x.Y.xml": oneTest, "target/surefire-reports/testng-results.xml": "<testng-results/>",
	})
	for _, c := range []struct {
		arg  string
		want []string
	}{
		{"reports", []string{"reports/a.xml", "reports/deep/er/b.xml", "reports/wdio-0-0-junit-reporter.log"}},
		{"reports/*.xml", []string{"reports/a.xml"}},
		{"reports/**/*.xml", []string{"reports/a.xml", "reports/deep/er/b.xml"}},
		{"**/TEST-*.xml", []string{"target/surefire-reports/TEST-x.Y.xml", "target/surefire-reports/junitreports/TEST-x.Y.xml"}},
		// Maven's own files only, not TestNG's copies of them in a folder below.
		{"target/surefire-reports/TEST-*.xml", []string{"target/surefire-reports/TEST-x.Y.xml"}},
		{"reports/a.xml", []string{"reports/a.xml"}},
	} {
		files, err := reportFiles([]string{filepath.Join(dir, filepath.FromSlash(c.arg))})
		if err != nil {
			t.Fatalf("%s: %v", c.arg, err)
		}
		if got := names(t, dir, files); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s:\n got  %v\n want %v", c.arg, got, c.want)
		}
	}
	for _, arg := range []string{"nothing.xml", "reports/*.json", "reports/deep/er/nope"} {
		if _, err := reportFiles([]string{filepath.Join(dir, arg)}); err == nil {
			t.Errorf("%s: no error", arg)
		}
	}
	// The same file named twice is sent once.
	files, _ := reportFiles([]string{filepath.Join(dir, "reports"), filepath.Join(dir, "reports", "a.xml")})
	if len(files) != 3 {
		t.Errorf("got %v", names(t, dir, files))
	}
}

// ingest stands in for the results service and keeps what it was sent.
type sent struct {
	query  map[string]string
	kind   string
	files  []string
	bodies []string
}

func ingest(t *testing.T) (*client.Client, *sent) {
	t.Helper()
	got := &sent{query: map[string]string{}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for k := range r.URL.Query() {
			got.query[k] = r.URL.Query().Get(k)
		}
		kind, params, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		got.kind = kind
		if kind == "multipart/form-data" {
			form := multipart.NewReader(r.Body, params["boundary"])
			for {
				part, err := form.NextPart()
				if err != nil {
					break
				}
				raw, _ := io.ReadAll(part)
				got.files, got.bodies = append(got.files, part.FileName()), append(got.bodies, string(raw))
			}
		} else {
			raw, _ := io.ReadAll(r.Body)
			got.bodies = append(got.bodies, string(raw))
		}
		json.NewEncoder(w).Encode(map[string]any{"run": "WEB-RUN-1"})
	}))
	t.Cleanup(srv.Close)
	return &client.Client{Config: client.Config{URL: srv.URL, IngestURL: srv.URL, Token: "trc_made_up"}, HTTP: srv.Client()}, got
}

func TestUploadSendsManyFilesAsOneRunAndLeavesOtherFormatsOut(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, map[string]string{"reports/xunit.xml": oneTest, "reports/output.xml": "<robot/>", "reports/more/b.xml": oneTest})
	for _, v := range []string{"GITHUB_ACTIONS", "GITLAB_CI", "BITBUCKET_BUILD_NUMBER", "CIRCLECI", "JENKINS_URL"} {
		t.Setenv(v, "")
	}
	c, got := ingest(t)
	var notes bytes.Buffer
	if _, err := upload(context.Background(), c, "WEB", []string{filepath.Join(dir, "reports")}, dir, "Nightly", "", "", "", &notes); err != nil {
		t.Fatal(err)
	}
	if got.kind != "multipart/form-data" || len(got.files) != 2 || got.bodies[0] != oneTest {
		t.Errorf("sent %s with %v", got.kind, got.files)
	}
	if got.query["root"] != dir || got.query["name"] != "Nightly" {
		t.Errorf("query %v", got.query)
	}
	if !strings.Contains(notes.String(), "left out 1 file that is not JUnit XML") || !strings.Contains(notes.String(), "output.xml") {
		t.Errorf("notes: %s", notes.String())
	}

	// One file goes as it always did, so an older results service still takes it.
	c, got = ingest(t)
	if _, err := upload(context.Background(), c, "WEB", []string{filepath.Join(dir, "reports", "xunit.xml")}, "", "", "", "", "", io.Discard); err != nil {
		t.Fatal(err)
	}
	if got.kind != "application/xml" || got.bodies[0] != oneTest {
		t.Errorf("sent %s", got.kind)
	}

	// A file that was named itself has to be a report.
	_, err := upload(context.Background(), c, "WEB", []string{filepath.Join(dir, "reports", "output.xml")}, "", "", "", "", "", io.Discard)
	if err == nil || !strings.Contains(err.Error(), "is not JUnit XML") {
		t.Errorf("got %v", err)
	}
}

func TestUploadTakesTheRunFromCI(t *testing.T) {
	for _, c := range []struct {
		env  map[string]string
		want ciRun
	}{
		{map[string]string{"GITHUB_ACTIONS": "true", "GITHUB_RUN_NUMBER": "812", "GITHUB_SHA": "abc"}, ciRun{"GitHub Actions #812", "abc"}},
		{map[string]string{"GITLAB_CI": "true", "CI_PIPELINE_IID": "7", "CI_COMMIT_SHA": "def"}, ciRun{"GitLab #7", "def"}},
		{map[string]string{"BITBUCKET_BUILD_NUMBER": "31", "BITBUCKET_COMMIT": "123"}, ciRun{"Bitbucket #31", "123"}},
		{map[string]string{"CIRCLECI": "true", "CIRCLE_BUILD_NUM": "5", "CIRCLE_SHA1": "456"}, ciRun{"CircleCI #5", "456"}},
		{map[string]string{"JENKINS_URL": "https://ci.example.com/", "BUILD_NUMBER": "9"}, ciRun{"Jenkins #9", ""}},
		{map[string]string{}, ciRun{}},
	} {
		if got := fromCI(func(k string) string { return c.env[k] }); got != c.want {
			t.Errorf("%v: got %+v, want %+v", c.env, got, c.want)
		}
	}
	dir := t.TempDir()
	write(t, dir, map[string]string{"r.xml": oneTest})
	t.Setenv("GITHUB_ACTIONS", "true")
	t.Setenv("GITHUB_RUN_NUMBER", "812")
	t.Setenv("GITHUB_SHA", "abc")
	cl, got := ingest(t)
	if _, err := upload(context.Background(), cl, "WEB", []string{filepath.Join(dir, "r.xml")}, "", "", "", "", "", io.Discard); err != nil {
		t.Fatal(err)
	}
	if got.query["name"] != "GitHub Actions #812" || got.query["commit"] != "abc" {
		t.Errorf("query %v", got.query)
	}
	// What was typed wins.
	cl, got = ingest(t)
	upload(context.Background(), cl, "WEB", []string{filepath.Join(dir, "r.xml")}, "", "Mine", "ffff", "", "", io.Discard)
	if got.query["name"] != "Mine" || got.query["commit"] != "ffff" {
		t.Errorf("query %v", got.query)
	}
}

func TestToolsHasStepsForEveryToolAndMatchesTheWebApp(t *testing.T) {
	var ids []string
	for _, tool := range testTools() {
		ids = append(ids, tool.ID)
		var out bytes.Buffer
		if err := printTools(&out, tool.Name, "WEB"); err != nil {
			t.Fatal(err)
		}
		for _, w := range tool.Ways {
			if len(w.Steps) == 0 || w.Upload == "" || !strings.Contains(out.String(), "trace upload WEB "+w.Upload) {
				t.Errorf("%s %s: steps or upload missing:\n%s", tool.Name, w.Name, out.String())
			}
		}
	}
	if want := []string{"playwright", "cypress", "webdriverio", "selenium", "appium", "junit", "pytest", "cucumber", "robot"}; !reflect.DeepEqual(ids, want) {
		t.Errorf("tools %v", ids)
	}
	if err := printTools(io.Discard, "abacus", "WEB"); err == nil {
		t.Error("no error for a tool that isn't there")
	}
	web, err := os.ReadFile(filepath.FromSlash("../../../apps/web/src/autotests/testTools.json"))
	if err != nil {
		t.Skip("the web app isn't beside the services here")
	}
	if !bytes.Equal(web, testToolsJSON) {
		t.Error("services/cmd/trace/testTools.json is behind: copy apps/web/src/autotests/testTools.json over it")
	}
}
