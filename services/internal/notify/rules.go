// Package notify decides who hears about a change to a work item and what
// they are told. It is pure so the rules can be tested without a database or
// a broker; the notifier command reads the change and the item's people from
// Postgres and stores what Recipients returns.
package notify

import (
	"fmt"
	"sort"
	"strings"
)

// Change is one row of a work item's history, with the people on the item as
// they are now.
type Change struct {
	Action  string         // created, updated, linked, synced, ...
	Ref     string         // WEB-12
	Title   string         // the item's title
	Type    string         // the item's base type: epic, story, task or bug
	Actor   string         // who made the change, as people should read it
	Changes map[string]any // the history row's changes, {"field": {"from": .., "to": ..}}

	// User ids; empty when nobody holds the role.
	Assignee string
	QA       string
	Reporter string
	Watchers []string // people who watch or starred the item

	ParentRef      string
	ParentAssignee string
}

// Notification is one message for one user.
type Notification struct {
	UserID string
	Kind   string
	Title  string
}

// phrases say what an action other than created or updated did, as "<actor> <phrase> <ref>".
var phrases = map[string]string{
	"linked":             "linked another item to",
	"unlinked":           "removed a link from",
	"criterion_added":    "added an acceptance criterion to",
	"coverage_linked":    "linked a test to",
	"claimed":            "claimed",
	"released":           "released",
	"code_summarized":    "summarised the code changes on",
	"ai_tests_drafted":   "drafted tests for",
	"ai_tests_designed":  "designed tests for",
	"attachment_added":   "attached a file to",
	"attachment_removed": "removed a file from",
	"work_logged":        "logged work on",
	"work_removed":       "removed logged work from",
}

// Recipients returns the notifications a change should produce, at most one
// per person, the most specific first (being assigned beats "something
// changed"). Leaving out the person who made the change, and anyone who can no
// longer see the project, happens in the store.
func Recipients(c Change) []Notification {
	var out []Notification
	seen := map[string]bool{}
	add := func(user, kind, title string) {
		if user == "" || seen[user] {
			return
		}
		seen[user] = true
		out = append(out, Notification{user, kind, title})
	}
	str := func(v any) string { s, _ := v.(string); return s }
	field := func(k string) (from, to string, ok bool) {
		m, ok := c.Changes[k].(map[string]any)
		if !ok {
			return "", "", false
		}
		return str(m["from"]), str(m["to"]), true
	}
	everyone := func(kind, title string) {
		add(c.Assignee, kind, title)
		add(c.QA, kind, title)
		add(c.Reporter, kind, title)
		for _, w := range c.Watchers {
			add(w, kind, title)
		}
	}
	what := "" // " bug" for bugs, so a new bug reads as one
	if c.Type == "bug" {
		what = " bug"
	}

	switch c.Action {
	case "created":
		if c.Type == "bug" && c.ParentRef != "" {
			add(c.ParentAssignee, "defect", fmt.Sprintf("Bug %s filed against your story %s: %s", c.Ref, c.ParentRef, c.Title))
		}
		add(c.Assignee, "assigned", fmt.Sprintf("%s assigned you%s %s: %s", c.Actor, what, c.Ref, c.Title))
		add(c.QA, "qa", fmt.Sprintf("%s made you QA on %s: %s", c.Actor, c.Ref, c.Title))
		add(c.Reporter, "reported", fmt.Sprintf("%s created %s with you as reporter: %s", c.Actor, c.Ref, c.Title))
	case "updated":
		if from, to, ok := field("assignee_id"); ok {
			add(to, "assigned", fmt.Sprintf("%s assigned you%s %s: %s", c.Actor, what, c.Ref, c.Title))
			add(from, "unassigned", fmt.Sprintf("%s took you off %s: %s", c.Actor, c.Ref, c.Title))
		}
		if from, to, ok := field("qa_assignee_id"); ok {
			add(to, "qa", fmt.Sprintf("%s made you QA on %s: %s", c.Actor, c.Ref, c.Title))
			add(from, "unassigned", fmt.Sprintf("%s took you off QA for %s: %s", c.Actor, c.Ref, c.Title))
		}
		if _, to, ok := field("reporter_id"); ok {
			add(to, "reported", fmt.Sprintf("%s made you reporter of %s: %s", c.Actor, c.Ref, c.Title))
		}
		if d := Describe(c.Changes); d != "" {
			everyone("updated", fmt.Sprintf("%s changed %s on %s", c.Actor, d, c.Ref))
		} else {
			everyone("updated", fmt.Sprintf("%s updated %s", c.Actor, c.Ref))
		}
	case "synced":
		if d := Describe(c.Changes); d != "" {
			everyone("updated", fmt.Sprintf("%s synced %s from Jira: %s changed", c.Actor, c.Ref, d))
		}
	case "commented", "comment_edited", "mentioned":
		said := ""
		if x := str(c.Changes["excerpt"]); x != "" {
			said = ": " + x
		}
		if ids, ok := c.Changes["mentions"].([]any); ok {
			for _, id := range ids {
				add(str(id), "mentioned", fmt.Sprintf("%s mentioned you on %s%s", c.Actor, c.Ref, said))
			}
		}
		if c.Action != "commented" {
			break // only people named for the first time hear about an edit
		}
		add(str(c.Changes["replyTo"]), "replied", fmt.Sprintf("%s replied to you on %s%s", c.Actor, c.Ref, said))
		everyone("commented", fmt.Sprintf("%s commented on %s%s", c.Actor, c.Ref, said))
	default:
		everyone("updated", fmt.Sprintf("%s %s %s", c.Actor, phrase(c.Action), c.Ref))
	}
	return out
}

// ReleaseChange is one row of a release's history, with the people on it.
type ReleaseChange struct {
	Action  string // approver_added, approved, declined
	Name    string // the release's name
	Actor   string
	Changes map[string]any

	Driver string // user ids; empty when nobody holds the role
	Asker  string // who asked the approver who is answering
}

// ReleaseRecipients returns who hears about a change to a release's approvals:
// the person asked to approve, or whoever asked and the driver once they answer.
func ReleaseRecipients(c ReleaseChange) []Notification {
	str := func(k string) string { s, _ := c.Changes[k].(string); return s }
	switch c.Action {
	case "approver_added":
		if id := str("userId"); id != "" {
			return []Notification{{id, "approval", fmt.Sprintf("%s asked you to approve %s", c.Actor, c.Name)}}
		}
	case "approved", "declined":
		title := fmt.Sprintf("%s %s %s", c.Actor, c.Action, c.Name)
		if note := str("note"); note != "" {
			title += ": " + note
		}
		var out []Notification
		for _, id := range []string{c.Asker, c.Driver} {
			if id != "" && (len(out) == 0 || out[0].UserID != id) {
				out = append(out, Notification{id, c.Action, title})
			}
		}
		return out
	}
	return nil
}

// phrase says what an action did; unknown ones read as well as they can.
func phrase(action string) string {
	if p, ok := phrases[action]; ok {
		return p
	}
	words := strings.ReplaceAll(action, "_", " ")
	if what, ok := strings.CutSuffix(words, " linked"); ok {
		return "linked a " + what + " to" // commit_linked, branch_linked, pull_request_linked
	}
	if what, ok := strings.CutPrefix(words, "pull request "); ok {
		return "marked a pull request " + what + " on" // pull_request_merged
	}
	return words + " on"
}

// Overdue is what each person on an item is told the day after its due date.
func Overdue(ref, title, due string) string {
	return fmt.Sprintf("%s is overdue (due %s): %s", ref, due, title)
}

// labels name fields the way people say them.
var labels = map[string]string{
	"assignee_id": "assignee", "qa_assignee_id": "QA assignee", "reporter_id": "reporter",
	"sprint_id": "sprint", "release_id": "release", "parent_id": "parent",
	"due_date": "due date", "start_date": "start date", "story_points": "story points", "estimate_minutes": "original estimate",
	"issue_type": "type", "state": "status", "links": "links",
}

// valued fields show what they went from and to.
var valued = map[string]bool{
	"status": true, "state": true, "priority": true, "severity": true, "issue_type": true, "type": true,
	"due_date": true, "start_date": true, "story_points": true, "components": true, "labels": true,
	"sprint": true, "release": true, "assignee": true,
}

// Describe turns {"status":{"from":"todo","to":"done"},"title":{..}} into
// "status (todo to done), title". Keys that are not field changes (a sync's
// source, say) are left out.
func Describe(changes map[string]any) string {
	keys := make([]string, 0, len(changes))
	for k, v := range changes {
		if _, ok := v.(map[string]any); ok {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	_, named := changes["state"]
	_, ownType := changes["issue_type"]
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		c := changes[k].(map[string]any)
		if k == "status" && named {
			continue // the project's own status names say it better
		}
		if k == "type" && ownType {
			continue // so do the project's own issue types
		}
		label := k
		if l, ok := labels[k]; ok {
			label = l
		}
		switch {
		case k == "links":
			if to := value(c["to"]); to != "none" {
				parts = append(parts, fmt.Sprintf("links (added %s)", to))
			} else {
				parts = append(parts, "links")
			}
		case valued[k]:
			parts = append(parts, fmt.Sprintf("%s (%s to %s)", label, value(c["from"]), value(c["to"])))
		default:
			parts = append(parts, label)
		}
	}
	return strings.Join(parts, ", ")
}

// value prints a changed value: a list as "Checkout, Kiosk", nothing as "none".
func value(v any) string {
	switch x := v.(type) {
	case nil:
		return "none"
	case string:
		if x == "" {
			return "none"
		}
		return x
	case []any:
		if len(x) == 0 {
			return "none"
		}
		out := make([]string, len(x))
		for i, n := range x {
			out[i] = fmt.Sprint(n)
		}
		return strings.Join(out, ", ")
	default:
		return fmt.Sprint(x)
	}
}
