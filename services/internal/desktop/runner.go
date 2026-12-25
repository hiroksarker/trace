package desktop

import (
	"context"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hiroksarker/trace/services/internal/authn"
)

// runBrowserTests starts the browser runner (apps/runner) when cases wait for one, and lets it end when
// none are left, so it takes no memory in between. It signs in as an owner of the workspace, with a
// token made for that one time.
func (a *app) runBrowserTests(ctx context.Context, db *pgxpool.Pool, api string) {
	rest := map[string]time.Time{} // a workspace whose cases stay in the queue isn't tried without pause
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(3 * time.Second):
		}
		// The same cases POST /v1/runner/claim gives out.
		rows, err := db.Query(ctx, `
			SELECT DISTINCT ON (j.workspace_id) j.workspace_id::text, m.account_id::text
			FROM browser_jobs j JOIN users m ON m.workspace_id = j.workspace_id AND m.role = 'owner'
			WHERE j.status = 'queued' OR (j.status = 'running' AND j.claimed_at < now() - interval '10 minutes')
			ORDER BY j.workspace_id, m.account_id`)
		if err != nil {
			continue
		}
		waiting, err := pgx.CollectRows(rows, pgx.RowToStructByPos[struct{ Workspace, Owner string }])
		if err != nil {
			continue
		}
		for _, w := range waiting {
			if time.Now().Before(rest[w.Workspace]) {
				continue
			}
			if err := a.runOnce(ctx, db, api, w.Workspace, w.Owner); err != nil && ctx.Err() == nil {
				slog.Warn("browser runner", "err", err)
				rest[w.Workspace] = time.Now().Add(time.Minute)
			}
		}
	}
}

func (a *app) runOnce(ctx context.Context, db *pgxpool.Pool, api, workspace, owner string) error {
	token := "trc_" + secret()
	hash := authn.HashToken(token)
	if _, err := db.Exec(ctx, `
		INSERT INTO tokens (account_id, workspace_id, kind, name, token_hash, expires_at)
		VALUES ($1, $2, 'agent', 'Browser runner on this Mac', $3, now() + interval '1 day')`, owner, workspace, hash); err != nil {
		return err
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		db.Exec(ctx, `DELETE FROM tokens WHERE token_hash = $1`, hash)
	}()
	log, err := os.OpenFile(filepath.Join(a.data, "logs", "runner.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer log.Close()
	cmd := exec.CommandContext(ctx, a.path("node"), a.path("runner", "dist", "main.js"), "--once")
	cmd.Env = append(os.Environ(), "TRACE_URL="+api, "TRACE_TOKEN="+token, "TRACE_WORKSPACE="+workspace, "RUNNER_NAME=this Mac")
	for k, v := range a.settings.Env {
		cmd.Env = append(cmd.Env, k+"="+v)
	}
	cmd.Stdout, cmd.Stderr = log, log
	cmd.Cancel = func() error { return cmd.Process.Signal(os.Interrupt) }
	cmd.WaitDelay = 5 * time.Second
	return cmd.Run()
}
