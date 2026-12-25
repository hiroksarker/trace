// Package ingest receives JUnit XML from CI, authenticated with a Trace
// personal or agent token of someone with at least the member role, maps each test to a Trace test
// case by its automation key (creating cases it has not seen), and records a
// CI test run with one result per test.
//
//	curl -X POST "http://localhost:3001/v1/projects/WEB/junit?name=CI%20%23812&commit=abc123" \
//	  -H "X-Trace-Workspace: <workspace id>" -H "Authorization: Bearer $TRACE_TOKEN" \
//	  --data-binary @results.xml
package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hiroksarker/trace/services/internal/authn"
	"github.com/hiroksarker/trace/services/internal/junit"
	"github.com/hiroksarker/trace/services/internal/platform"
)

const maxReportBytes = 50 << 20

var uuidRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

type server struct {
	db *pgxpool.Pool
	mq mqtt.Client
}

type runSummary struct {
	Run     string         `json:"run"`
	Total   int            `json:"total"`
	Counts  map[string]int `json:"counts"`
	Created int            `json:"createdCases"`
	Failed  []string       `json:"failed"`
	// Mapped counts new links from cases to the stories or epics they test.
	Mapped int `json:"mapped"`
}

// Run is the whole service: it returns when the process is asked to stop.
func Run() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := platform.Postgres(ctx)
	if err != nil {
		slog.Error("start", "err", err)
		os.Exit(1)
	}
	defer db.Close()
	mq, err := platform.MQTT("trace-ingest", nil)
	if err != nil {
		slog.Warn("mqtt unavailable; runs are stored but not announced", "err", err)
	}

	s := &server{db: db, mq: mq}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte(`{"status":"ok"}`)) })
	mux.HandleFunc("POST /v1/projects/{key}/junit", s.handleJUnit)

	srv := &http.Server{Addr: os.Getenv("TRACE_BIND") + ":" + platform.Env("PORT", "3001"), Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		srv.Shutdown(shutdown)
	}()
	slog.Info("trace ingest listening", "addr", srv.Addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		slog.Error("serve", "err", err)
		os.Exit(1)
	}
}

func (s *server) handleJUnit(w http.ResponseWriter, r *http.Request) {
	token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	p, err := authn.Lookup(r.Context(), s.db, strings.TrimSpace(token))
	if errors.Is(err, authn.ErrInvalid) {
		httpError(w, http.StatusUnauthorized, "send Authorization: Bearer <Trace personal or agent token>")
		return
	} else if err != nil {
		slog.Error("auth", "err", err)
		httpError(w, http.StatusInternalServerError, "could not check the token")
		return
	}
	workspace := r.Header.Get("X-Trace-Workspace")
	if workspace == "" {
		workspace = p.WorkspaceID
	}
	if !uuidRe.MatchString(workspace) {
		httpError(w, http.StatusBadRequest, "X-Trace-Workspace header must be a workspace id")
		return
	}
	role, err := authn.Role(r.Context(), s.db, p, workspace)
	if errors.Is(err, authn.ErrNotMember) || role == "viewer" {
		httpError(w, http.StatusForbidden, "you need the member role in this workspace to upload results")
		return
	} else if err != nil {
		slog.Error("auth", "err", err)
		httpError(w, http.StatusInternalServerError, "could not check the workspace")
		return
	}
	cases, err := junit.Parse(http.MaxBytesReader(w, r.Body, maxReportBytes))
	if err != nil {
		httpError(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(cases) == 0 {
		httpError(w, http.StatusBadRequest, "report has no test cases")
		return
	}
	q := r.URL.Query()
	name := q.Get("name")
	if name == "" {
		name = "CI run " + time.Now().UTC().Format(time.RFC3339)
	}
	release := q.Get("release")
	if release != "" && !uuidRe.MatchString(release) {
		httpError(w, http.StatusBadRequest, "release must be a release id")
		return
	}

	key := r.PathValue("key")
	perms, err := authn.ProjectPermissions(r.Context(), s.db, p, workspace, key)
	if err != nil {
		slog.Error("auth", "err", err)
		httpError(w, http.StatusInternalServerError, "could not check your project role")
		return
	}
	if !slices.Contains(perms, "browse") {
		httpError(w, http.StatusNotFound, "project "+key+" not found")
		return
	}
	if !slices.Contains(perms, "execute_tests") {
		httpError(w, http.StatusForbidden, "your project role in "+key+" can't record test results (it needs Execute tests)")
		return
	}
	items, err := itemNumbers(key, q.Get("items"))
	if err != nil {
		httpError(w, http.StatusBadRequest, err.Error())
		return
	}
	sum, err := s.store(r.Context(), workspace, key, name, q.Get("commit"), release, p.Actor, cases, items)
	if errors.Is(err, errNotFound) {
		httpError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		slog.Error("store run", "err", err)
		httpError(w, http.StatusInternalServerError, "could not store the run")
		return
	}
	s.announce(workspace, key, p.Actor, sum)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(sum)
}

var errNotFound = errors.New("not found")

// refsIn finds the item numbers a test names for this project, such as SHOP-12
// in "SHOP-12 pays by card"; test case and run ids (SHOP-TC-4) are not items.
func refsIn(key, text string) []int {
	re := regexp.MustCompile(`(?i)(?:^|[^A-Za-z0-9])` + regexp.QuoteMeta(key) + `-(\d{1,7})(?:[^0-9]|$)`)
	var out []int
	for _, m := range re.FindAllStringSubmatch(text, -1) {
		if n, err := strconv.Atoi(m[1]); err == nil {
			out = append(out, n)
		}
	}
	return mergeNumbers(nil, out)
}

// itemNumbers reads ?items=SHOP-1,SHOP-2: the stories or epics a pipeline tests.
func itemNumbers(key, list string) ([]int, error) {
	var out []int
	for _, ref := range strings.FieldsFunc(list, func(r rune) bool { return r == ',' || r == ' ' }) {
		n := refsIn(key, ref)
		if len(n) != 1 || !strings.EqualFold(ref, fmt.Sprintf("%s-%d", key, n[0])) {
			return nil, fmt.Errorf("items must be ids in %s, such as %s-12; got %q", key, key, ref)
		}
		out = append(out, n[0])
	}
	if len(out) > 50 {
		return nil, fmt.Errorf("at most 50 items")
	}
	return out, nil
}

func mergeNumbers(a, b []int) []int {
	seen := map[int]bool{}
	var out []int
	for _, n := range append(append([]int{}, a...), b...) {
		if !seen[n] {
			seen[n] = true
			out = append(out, n)
		}
	}
	return out
}

// store writes the run and its results in one transaction.
func (s *server) store(ctx context.Context, workspace, key, name, commit, release, actor string, cases []junit.Case, items []int) (runSummary, error) {
	sum := runSummary{Total: len(cases), Counts: map[string]int{}, Failed: []string{}}
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var projectID string
		err := tx.QueryRow(ctx, `SELECT id FROM projects WHERE workspace_id = $1 AND key = $2`, workspace, key).Scan(&projectID)
		if errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("project %s %w", key, errNotFound)
		} else if err != nil {
			return err
		}
		var releaseID *string
		if release != "" {
			var ok bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM releases WHERE id = $1 AND project_id = $2)`, release, projectID).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return fmt.Errorf("release %s %w in %s", release, errNotFound, key)
			}
			releaseID = &release
		}
		var commitSHA *string
		if commit != "" {
			commitSHA = &commit
		}

		var runID string
		var runNumber int
		if err := tx.QueryRow(ctx,
			`UPDATE projects SET next_run_number = next_run_number + 1 WHERE id = $1 RETURNING next_run_number - 1`,
			projectID).Scan(&runNumber); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx,
			`INSERT INTO test_runs (project_id, number, name, source, release_id, commit_sha, completed_at)
			 VALUES ($1, $2, $3, 'ci', $4, $5, now()) RETURNING id`,
			projectID, runNumber, name, releaseID, commitSHA).Scan(&runID); err != nil {
			return err
		}
		sum.Run = fmt.Sprintf("%s-RUN-%d", key, runNumber)

		for _, c := range cases {
			caseID, caseNumber, created, err := upsertCase(ctx, tx, projectID, c)
			if err != nil {
				return err
			}
			if created {
				sum.Created++
			}
			var msg *string
			if c.Message != "" {
				msg = &c.Message
			}
			if _, err := tx.Exec(ctx,
				`INSERT INTO test_results (run_id, test_case_id, status, duration_ms, message, recorded_by)
				 VALUES ($1, $2, $3, $4, $5, $6)`,
				runID, caseID, string(c.Status), c.DurationMs, msg, actor); err != nil {
				return err
			}
			// Map the case to the stories or epics the pipeline named, or the test names.
			for _, n := range mergeNumbers(items, refsIn(key, c.Name+" "+c.Key)) {
				tag, err := tx.Exec(ctx,
					`INSERT INTO case_items (test_case_id, work_item_id, mapped_by)
					 SELECT $1, id, $3 FROM work_items WHERE project_id = $2 AND number = $4
					 ON CONFLICT DO NOTHING`,
					caseID, projectID, actor, n)
				if err != nil {
					return err
				}
				sum.Mapped += int(tag.RowsAffected())
			}
			sum.Counts[string(c.Status)]++
			if c.Status == junit.Failed {
				sum.Failed = append(sum.Failed, fmt.Sprintf("%s-TC-%d", key, caseNumber))
			}
		}
		_, err = tx.Exec(ctx,
			`INSERT INTO history (project_id, entity_type, entity_id, actor, action, changes)
			 VALUES ($1, 'test_run', $2, $3, 'created', $4)`,
			projectID, runID, actor, map[string]any{"name": name, "cases": len(cases), "counts": sum.Counts})
		return err
	})
	return sum, err
}

// upsertCase finds the test case with this automation key, or creates one
// tagged "automated" so new tests show up in Trace without manual setup.
func upsertCase(ctx context.Context, tx pgx.Tx, projectID string, c junit.Case) (id string, number int, created bool, err error) {
	err = tx.QueryRow(ctx, `SELECT id, number FROM test_cases WHERE project_id = $1 AND automation_key = $2`,
		projectID, c.Key).Scan(&id, &number)
	if err == nil || !errors.Is(err, pgx.ErrNoRows) {
		return id, number, false, err
	}
	if err = tx.QueryRow(ctx,
		`UPDATE projects SET next_case_number = next_case_number + 1 WHERE id = $1 RETURNING next_case_number - 1`,
		projectID).Scan(&number); err != nil {
		return "", 0, false, err
	}
	err = tx.QueryRow(ctx,
		// A test that already runs in CI is in use, so it is an approved, automated case.
		`INSERT INTO test_cases (project_id, number, title, automation_key, tags, case_type, status, created_by)
		 VALUES ($1, $2, $3, $4, '{automated}', 'automated', 'approved', 'ci') RETURNING id`,
		projectID, number, c.Name, c.Key).Scan(&id)
	return id, number, true, err
}

func (s *server) announce(workspace, key, actor string, sum runSummary) {
	if s.mq == nil || !s.mq.IsConnected() {
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"type": "test_run.completed", "workspaceId": workspace, "projectKey": key, "ref": sum.Run,
		"entityId": sum.Run, "actor": actor, "at": time.Now().UTC().Format(time.RFC3339), "data": sum,
	})
	s.mq.Publish(fmt.Sprintf("trace/%s/%s/events", workspace, key), 1, false, payload)
}

func httpError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]any{"statusCode": code, "message": msg})
}
