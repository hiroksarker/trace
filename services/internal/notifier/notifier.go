// Package notifier makes sure nobody misses a change to a work item they are
// on, or a due date that passed.
//
//   - Every change to a work item is written to history in the change's own
//     transaction, and a trigger queues it there too (notification_queue). The
//     notifier works through the queue, writes each person's notifications to
//     their inbox and removes the queue row in one transaction: a change that was
//     saved is always notified, once, even if the broker or the notifier was
//     down when it happened. A row that fails is tried again later, never dropped.
//   - Once a minute it looks for open items whose due date has passed in each
//     person's own time zone and tells their assignee, QA assignee and reporter,
//     once per due date.
//   - Each notification is pushed live to trace/{workspace}/users/{user}/notifications
//     (the web app also reads the inbox, so a missed push loses nothing) and, when
//     SMTP_URL is set and the person wants it, emailed, with retries.
package notifier

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hiroksarker/trace/services/internal/notify"
	"github.com/hiroksarker/trace/services/internal/platform"
)

// overdueWindow is how far back a passed due date is still news: a notifier
// that was down for days catches up, but turning this on does not announce
// every item that has been late for months.
const overdueWindow = 30

type notifier struct {
	db       *pgxpool.Pool
	mq       atomic.Pointer[mqtt.Client] // unset until the broker answers; the inbox fills either way
	mail     *notify.Mailer
	tz       string // the time zone of people who have not set one
	baseURL  string
	emailing bool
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

	n := &notifier{
		db:      db,
		tz:      platform.Env("NOTIFY_TIME_ZONE", "UTC"),
		baseURL: strings.TrimRight(platform.Env("PUBLIC_URL", "http://localhost:8080"), "/"),
	}
	if _, err := db.Exec(ctx, `SELECT now() AT TIME ZONE $1`, n.tz); err != nil {
		slog.Error("NOTIFY_TIME_ZONE is not a time zone", "value", n.tz)
		os.Exit(1)
	}
	if n.mail, err = notify.NewMailer(os.Getenv("SMTP_URL"), os.Getenv("SMTP_FROM")); err != nil {
		slog.Error("email", "err", err)
		os.Exit(1)
	}
	n.emailing = n.mail != nil
	if n.emailing {
		slog.Info("email on")
	}
	if os.Getenv("MQTT_URL") != "" {
		// Connecting never holds up the inbox: a broker that is down only delays live pushes,
		// and the client keeps reconnecting.
		go func() {
			client, err := platform.MQTT("trace-notifier", nil)
			if err != nil {
				slog.Warn("mqtt not reachable yet; live pushes start when it is", "err", err)
			}
			if client != nil {
				n.mq.Store(&client)
			}
		}()
	}

	go n.every(ctx, 500*time.Millisecond, n.drainQueue)
	// How often to look for due dates that passed; tests set it short.
	overdueEvery, err := time.ParseDuration(platform.Env("NOTIFY_OVERDUE_EVERY", "1m"))
	if err != nil || overdueEvery < time.Second {
		slog.Error("NOTIFY_OVERDUE_EVERY must be a duration such as 1m")
		os.Exit(1)
	}
	go n.every(ctx, overdueEvery, n.overdue)
	if n.emailing {
		go n.every(ctx, 5*time.Second, n.sendEmails)
		go n.every(ctx, 2*time.Second, n.sendAccountEmails)
	}
	slog.Info("notifier running", "timeZone", n.tz)
	<-ctx.Done()
	if c := n.mq.Load(); c != nil {
		(*c).Disconnect(1000)
	}
}

// every runs fn now and then after each pause, until ctx ends.
func (n *notifier) every(ctx context.Context, pause time.Duration, fn func(context.Context) error) {
	for {
		if err := fn(ctx); err != nil && ctx.Err() == nil {
			slog.Error("notifier", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(pause):
		}
	}
}

// stored is a notification as written to the inbox, ready to push.
type stored struct {
	ID, UserID, WorkspaceID, Kind, Title string
	Payload                              map[string]any
	CreatedAt                            time.Time
}

// drainQueue handles every queued change that is due, oldest first.
func (n *notifier) drainQueue(ctx context.Context) error {
	for ctx.Err() == nil {
		// Lease a batch so a second notifier, if someone runs one, takes other rows.
		rows, err := n.db.Query(ctx,
			`UPDATE notification_queue SET next_at = now() + interval '2 minutes'
			  WHERE history_id IN (SELECT history_id FROM notification_queue WHERE next_at <= now()
			                        ORDER BY history_id LIMIT 100 FOR UPDATE SKIP LOCKED)
			  RETURNING history_id, attempts`)
		if err != nil {
			return err
		}
		type job struct {
			id       int64
			attempts int
		}
		jobs, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (job, error) {
			var j job
			return j, r.Scan(&j.id, &j.attempts)
		})
		if err != nil || len(jobs) == 0 {
			return err
		}
		for _, j := range jobs {
			out, err := n.handle(ctx, j.id)
			if err != nil {
				// Try again later, waiting longer each time, up to an hour. Never dropped.
				wait := min(time.Duration(1<<min(j.attempts, 12))*time.Second, time.Hour)
				slog.Error("change not notified yet; will retry", "history", j.id, "attempt", j.attempts+1, "in", wait, "err", err)
				_, _ = n.db.Exec(ctx,
					`UPDATE notification_queue SET attempts = attempts + 1, error = $2, next_at = now() + make_interval(secs => $3)
					  WHERE history_id = $1`, j.id, err.Error(), wait.Seconds())
				continue
			}
			n.push(out)
		}
	}
	return nil
}

// handle stores the notifications for one history row and removes it from the
// queue, all in one transaction.
func (n *notifier) handle(ctx context.Context, historyID int64) ([]stored, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	tx, err := n.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var (
		c                       notify.Change
		actor, workspaceID, key string
		projectID, itemID       string
		number                  int
		assignee, qa, reporter  *string
		parentRef, parentOwner  *string
	)
	err = tx.QueryRow(ctx,
		`SELECT h.action, h.changes, h.actor, p.workspace_id, p.id, p.key, w.id, w.number, w.title, w.type,
		        w.assignee_id::text, w.qa_assignee_id::text, w.reporter_id::text,
		        pp.key || '-' || par.number, par.assignee_id::text
		   FROM history h
		   JOIN work_items w ON w.id = h.entity_id
		   JOIN projects p ON p.id = w.project_id
		   LEFT JOIN work_items par ON par.id = w.parent_id
		   LEFT JOIN projects pp ON pp.id = par.project_id
		  WHERE h.id = $1`, historyID,
	).Scan(&c.Action, &c.Changes, &actor, &workspaceID, &projectID, &key, &itemID, &number, &c.Title, &c.Type,
		&assignee, &qa, &reporter, &parentRef, &parentOwner)
	if errors.Is(err, pgx.ErrNoRows) {
		// A release's change, or an item that is gone, which has nothing to tell anyone.
		out, err := n.releaseChange(ctx, tx, historyID)
		if err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, `DELETE FROM notification_queue WHERE history_id = $1`, historyID); err != nil {
			return nil, err
		}
		return out, tx.Commit(ctx)
	} else if err != nil {
		return nil, err
	}
	c.Ref = fmt.Sprintf("%s-%d", key, number)
	c.Assignee, c.QA, c.Reporter = deref(assignee), deref(qa), deref(reporter)
	c.ParentRef, c.ParentAssignee = deref(parentRef), deref(parentOwner)
	c.Actor = actorName(ctx, tx, workspaceID, actor)
	stars, err := tx.Query(ctx, `SELECT user_id::text FROM (
	                               SELECT user_id, created_at FROM item_watchers WHERE work_item_id = $1
	                               UNION ALL SELECT user_id, created_at FROM item_stars WHERE work_item_id = $1) w
	                             GROUP BY user_id ORDER BY min(created_at)`, itemID)
	if err != nil {
		return nil, err
	}
	if c.Watchers, err = pgx.CollectRows(stars, pgx.RowTo[string]); err != nil {
		return nil, err
	}

	var out []stored
	for _, r := range notify.Recipients(c) {
		payload := map[string]any{
			"ref": c.Ref, "projectKey": key, "event": c.Action, "actor": actor, "actorName": c.Actor, "historyId": historyID,
		}
		s, ok, err := n.insert(ctx, tx, r, payload, fmt.Sprintf("history:%d", historyID), &itemID, projectID, workspaceID, actor)
		if err != nil {
			return nil, err
		}
		if ok {
			out = append(out, s)
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM notification_queue WHERE history_id = $1`, historyID); err != nil {
		return nil, err
	}
	return out, tx.Commit(ctx)
}

// actorName is how people should read who made a change: a name better than an address.
func actorName(ctx context.Context, tx pgx.Tx, workspaceID, actor string) string {
	name := actor
	_ = tx.QueryRow(ctx, `SELECT COALESCE(NULLIF(a.name, ''), u.email) FROM users u JOIN accounts a ON a.id = u.account_id
	                       WHERE u.workspace_id = $1 AND lower(u.email) = lower($2)`, workspaceID, actor).Scan(&name)
	return name
}

// releaseChange stores the notifications for a history row about a release:
// who was asked to approve it, and what an approver answered.
func (n *notifier) releaseChange(ctx context.Context, tx pgx.Tx, historyID int64) ([]stored, error) {
	var (
		c                                      notify.ReleaseChange
		actor, workspaceID, projectID, key, id string
		driver, asker                          *string
	)
	err := tx.QueryRow(ctx,
		`SELECT h.action, h.changes, h.actor, p.workspace_id, p.id, p.key, r.id, r.name, r.driver_id::text,
		        (SELECT a.requested_by::text FROM release_approvers a JOIN users u ON u.id = a.user_id
		          WHERE a.release_id = r.id AND lower(u.email) = lower(h.actor))
		   FROM history h
		   JOIN releases r ON r.id = h.entity_id
		   JOIN projects p ON p.id = r.project_id
		  WHERE h.id = $1 AND h.entity_type = 'release'`, historyID,
	).Scan(&c.Action, &c.Changes, &actor, &workspaceID, &projectID, &key, &id, &c.Name, &driver, &asker)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	c.Actor, c.Driver, c.Asker = actorName(ctx, tx, workspaceID, actor), deref(driver), deref(asker)
	var out []stored
	for _, r := range notify.ReleaseRecipients(c) {
		payload := map[string]any{
			"releaseId": id, "projectKey": key, "event": c.Action, "actor": actor, "actorName": c.Actor, "historyId": historyID,
		}
		s, ok, err := n.insert(ctx, tx, r, payload, fmt.Sprintf("history:%d", historyID), nil, projectID, workspaceID, actor)
		if err != nil {
			return nil, err
		}
		if ok {
			out = append(out, s)
		}
	}
	return out, nil
}

// insert writes one notification unless the person made the change, can no
// longer see the project, or already has it (the same source twice).
func (n *notifier) insert(ctx context.Context, tx pgx.Tx, r notify.Notification, payload map[string]any,
	source string, itemID *string, projectID, workspaceID, actor string) (stored, bool, error) {
	s := stored{UserID: r.UserID, WorkspaceID: workspaceID, Kind: r.Kind, Title: r.Title, Payload: payload}
	err := tx.QueryRow(ctx,
		`INSERT INTO notifications (user_id, kind, title, payload, source, work_item_id, email_status, email_next_at)
		 SELECT u.id, $2, $3, $4, $5, $6,
		        CASE WHEN $9 AND u.notify_email THEN 'pending' ELSE 'none' END,
		        CASE WHEN $9 AND u.notify_email THEN now() END
		   FROM users u
		  WHERE u.id = $1 AND u.workspace_id = $7 AND lower(u.email) <> lower($8)
		    AND 'browse' = ANY(project_permissions($10, u.id))
		 ON CONFLICT (user_id, source) WHERE source IS NOT NULL DO NOTHING
		 RETURNING id, created_at`,
		r.UserID, r.Kind, r.Title, payload, source, itemID, workspaceID, actor, n.emailing, projectID,
	).Scan(&s.ID, &s.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return s, false, nil
	}
	return s, err == nil, err
}

// overdue tells each person on an open item, once, that its due date passed.
func (n *notifier) overdue(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 50*time.Second)
	defer cancel()
	rows, err := n.db.Query(ctx,
		`SELECT w.id, p.id, p.workspace_id, p.key || '-' || w.number, w.title, w.due_date::text, u.id::text
		   FROM work_items w
		   JOIN projects p ON p.id = w.project_id
		   CROSS JOIN LATERAL (SELECT DISTINCT x FROM unnest(ARRAY[w.assignee_id, w.qa_assignee_id, w.reporter_id]) x
		                        WHERE x IS NOT NULL) r(user_id)
		   JOIN users u ON u.id = r.user_id AND u.workspace_id = p.workspace_id
		  WHERE w.due_date IS NOT NULL AND w.status <> 'done'
		    AND w.due_date <  (now() AT TIME ZONE COALESCE(u.time_zone, $1))::date
		    AND w.due_date >= (now() AT TIME ZONE COALESCE(u.time_zone, $1))::date - $2::int
		    AND NOT EXISTS (SELECT 1 FROM notifications n
		                     WHERE n.user_id = u.id AND n.source = 'overdue:' || w.id || ':' || w.due_date)
		  ORDER BY w.due_date
		  LIMIT 500`, n.tz, overdueWindow)
	if err != nil {
		return err
	}
	type late struct{ item, project, workspace, ref, title, due, user string }
	items, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (late, error) {
		var l late
		return l, r.Scan(&l.item, &l.project, &l.workspace, &l.ref, &l.title, &l.due, &l.user)
	})
	if err != nil {
		return err
	}
	for _, l := range items {
		tx, err := n.db.Begin(ctx)
		if err != nil {
			return err
		}
		payload := map[string]any{"ref": l.ref, "projectKey": strings.SplitN(l.ref, "-", 2)[0], "event": "overdue", "due": l.due}
		s, ok, err := n.insert(ctx, tx, notify.Notification{UserID: l.user, Kind: "overdue", Title: notify.Overdue(l.ref, l.title, l.due)},
			payload, fmt.Sprintf("overdue:%s:%s", l.item, l.due), &l.item, l.project, l.workspace, "")
		if err == nil {
			err = tx.Commit(ctx)
		}
		tx.Rollback(ctx)
		if err != nil {
			return err
		}
		if ok {
			n.push([]stored{s})
			slog.Info("overdue", "user", l.user, "ref", l.ref, "due", l.due)
		}
	}
	return nil
}

// push sends stored notifications to the people's live topics. Best effort:
// the inbox already has them.
func (n *notifier) push(out []stored) {
	for _, s := range out {
		slog.Info("notified", "user", s.UserID, "kind", s.Kind, "ref", s.Payload["ref"])
		c := n.mq.Load()
		if c == nil || !(*c).IsConnectionOpen() {
			continue // the inbox has it; the web app reads it there
		}
		body, _ := json.Marshal(map[string]any{
			"id": s.ID, "kind": s.Kind, "title": s.Title, "payload": s.Payload, "createdAt": s.CreatedAt.UTC().Format(time.RFC3339),
		})
		(*c).Publish(fmt.Sprintf("trace/%s/users/%s/notifications", s.WorkspaceID, s.UserID), 1, false, body)
	}
}

// sendEmails sends what is due, retrying failures with growing waits.
func (n *notifier) sendEmails(ctx context.Context) error {
	rows, err := n.db.Query(ctx,
		`UPDATE notifications SET email_next_at = now() + interval '2 minutes'
		  WHERE id IN (SELECT id FROM notifications WHERE email_status = 'pending' AND email_next_at <= now()
		                ORDER BY email_next_at LIMIT 20 FOR UPDATE SKIP LOCKED)
		  RETURNING id, user_id, title, payload->>'ref', payload->>'releaseId', email_attempts`)
	if err != nil {
		return err
	}
	type mail struct {
		id, user, title string
		ref, release    *string
		attempts        int
	}
	due, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (mail, error) {
		var m mail
		return m, r.Scan(&m.id, &m.user, &m.title, &m.ref, &m.release, &m.attempts)
	})
	if err != nil {
		return err
	}
	for _, m := range due {
		var to string
		var wants bool
		if err := n.db.QueryRow(ctx, `SELECT email, notify_email AND deactivated_at IS NULL FROM users WHERE id = $1`, m.user).Scan(&to, &wants); err != nil || !wants {
			_, _ = n.db.Exec(ctx, `UPDATE notifications SET email_status = 'none' WHERE id = $1`, m.id)
			continue
		}
		body := m.title + "\n"
		if m.ref != nil {
			body += fmt.Sprintf("\nOpen it: %s/?item=%s\n", n.baseURL, *m.ref)
		} else if m.release != nil {
			body += fmt.Sprintf("\nOpen it: %s/?release=%s\n", n.baseURL, *m.release)
		}
		body += "\nYou get these because you are on this work in Trace. Turn email off under Notifications.\n"
		sendErr := n.mail.Send(to, m.title, body, 20*time.Second)
		if sendErr == nil {
			_, err = n.db.Exec(ctx, `UPDATE notifications SET email_status = 'sent', email_attempts = email_attempts + 1, email_error = NULL WHERE id = $1`, m.id)
		} else if wait, ok := notify.RetryAfter(m.attempts + 1); ok {
			slog.Warn("email not sent; will retry", "to", to, "in", wait, "err", sendErr)
			_, err = n.db.Exec(ctx,
				`UPDATE notifications SET email_attempts = email_attempts + 1, email_error = $2, email_next_at = now() + make_interval(secs => $3)
				  WHERE id = $1`, m.id, sendErr.Error(), wait.Seconds())
		} else {
			slog.Error("email failed for good", "to", to, "err", sendErr)
			_, err = n.db.Exec(ctx,
				`UPDATE notifications SET email_status = 'failed', email_attempts = email_attempts + 1, email_error = $2 WHERE id = $1`,
				m.id, sendErr.Error())
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// sendAccountEmails sends invites and password links. A row holds a working link, so it goes
// away as soon as it is sent, given up on, or expired.
func (n *notifier) sendAccountEmails(ctx context.Context) error {
	if _, err := n.db.Exec(ctx, `DELETE FROM account_emails WHERE expires_at <= now()`); err != nil {
		return err
	}
	rows, err := n.db.Query(ctx,
		`UPDATE account_emails SET next_at = now() + interval '2 minutes', attempts = attempts + 1
		  WHERE id IN (SELECT id FROM account_emails WHERE next_at <= now() ORDER BY next_at LIMIT 5 FOR UPDATE SKIP LOCKED)
		  RETURNING id, to_email, subject, body, attempts`)
	if err != nil {
		return err
	}
	type mail struct {
		id                int64
		to, subject, body string
		attempts          int
	}
	due, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (mail, error) {
		var m mail
		return m, r.Scan(&m.id, &m.to, &m.subject, &m.body, &m.attempts)
	})
	if err != nil {
		return err
	}
	for _, m := range due {
		sendErr := n.mail.Send(m.to, m.subject, m.body, 20*time.Second)
		wait, again := notify.RetryAfter(m.attempts)
		if sendErr != nil && again {
			slog.Warn("account email not sent; will retry", "to", m.to, "in", wait, "err", sendErr)
			_, err = n.db.Exec(ctx, `UPDATE account_emails SET next_at = now() + make_interval(secs => $2) WHERE id = $1`, m.id, wait.Seconds())
		} else {
			if sendErr != nil {
				slog.Error("account email failed for good", "to", m.to, "err", sendErr)
			}
			_, err = n.db.Exec(ctx, `DELETE FROM account_emails WHERE id = $1`, m.id)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
