package notify

import (
	"reflect"
	"testing"
)

func ch(from, to any) map[string]any { return map[string]any{"from": from, "to": to} }

func TestRecipients(t *testing.T) {
	tests := []struct {
		name string
		in   Change
		want []Notification
	}{
		{
			name: "new item tells its assignee, QA and reporter",
			in: Change{Action: "created", Ref: "WEB-1", Title: "Checkout", Type: "story", Actor: "Ana",
				Assignee: "u1", QA: "u2", Reporter: "u3"},
			want: []Notification{
				{"u1", "assigned", "Ana assigned you WEB-1: Checkout"},
				{"u2", "qa", "Ana made you QA on WEB-1: Checkout"},
				{"u3", "reported", "Ana created WEB-1 with you as reporter: Checkout"},
			},
		},
		{
			name: "a comment tells the people it mentions, then who it answers, then everyone else",
			in: Change{Action: "commented", Ref: "WEB-1", Actor: "Ana", Assignee: "u1", Reporter: "u3", Watchers: []string{"u4"},
				Changes: map[string]any{"excerpt": "@Ben is this deferred?", "mentions": []any{"u2", "u1"}, "replyTo": "u3"}},
			want: []Notification{
				{"u2", "mentioned", "Ana mentioned you on WEB-1: @Ben is this deferred?"},
				{"u1", "mentioned", "Ana mentioned you on WEB-1: @Ben is this deferred?"},
				{"u3", "replied", "Ana replied to you on WEB-1: @Ben is this deferred?"},
				{"u4", "commented", "Ana commented on WEB-1: @Ben is this deferred?"},
			},
		},
		{
			name: "an edited comment only tells people named for the first time",
			in: Change{Action: "comment_edited", Ref: "WEB-1", Actor: "Ana", Assignee: "u1",
				Changes: map[string]any{"excerpt": "hi", "mentions": []any{"u2"}}},
			want: []Notification{{"u2", "mentioned", "Ana mentioned you on WEB-1: hi"}},
		},
		{
			name: "new item with nobody on it",
			in:   Change{Action: "created", Ref: "WEB-1", Title: "Checkout"},
		},
		{
			name: "one person in two roles hears once, about the most specific",
			in:   Change{Action: "created", Ref: "WEB-1", Title: "Checkout", Actor: "Ana", Assignee: "u1", Reporter: "u1"},
			want: []Notification{{"u1", "assigned", "Ana assigned you WEB-1: Checkout"}},
		},
		{
			name: "reassigned: the new assignee is assigned, the old one taken off, the rest told",
			in: Change{Action: "updated", Ref: "WEB-1", Title: "Checkout", Actor: "Ana",
				Assignee: "u2", Reporter: "u3", Watchers: []string{"u4"},
				Changes: map[string]any{"assignee_id": ch("u1", "u2")}},
			want: []Notification{
				{"u2", "assigned", "Ana assigned you WEB-1: Checkout"},
				{"u1", "unassigned", "Ana took you off WEB-1: Checkout"},
				{"u3", "updated", "Ana changed assignee on WEB-1"},
				{"u4", "updated", "Ana changed assignee on WEB-1"},
			},
		},
		{
			name: "a new QA assignee and reporter",
			in: Change{Action: "updated", Ref: "WEB-1", Title: "Checkout", Actor: "Ana", QA: "u5", Reporter: "u6",
				Changes: map[string]any{"qa_assignee_id": ch(nil, "u5"), "reporter_id": ch("u3", "u6")}},
			want: []Notification{
				{"u5", "qa", "Ana made you QA on WEB-1: Checkout"},
				{"u6", "reported", "Ana made you reporter of WEB-1: Checkout"},
			},
		},
		{
			name: "status change tells everyone on the item and its watchers",
			in: Change{Action: "updated", Ref: "WEB-1", Actor: "agent:claude", Assignee: "u1", QA: "u2", Watchers: []string{"u9"},
				Changes: map[string]any{"status": ch("todo", "done"), "title": ch("a", "b")}},
			want: []Notification{
				{"u1", "updated", "agent:claude changed status (todo to done), title on WEB-1"},
				{"u2", "updated", "agent:claude changed status (todo to done), title on WEB-1"},
				{"u9", "updated", "agent:claude changed status (todo to done), title on WEB-1"},
			},
		},
		{
			name: "a move between the project's own statuses names them",
			in: Change{Action: "updated", Ref: "PE-7", Actor: "Ana", Assignee: "u1",
				Changes: map[string]any{"status": ch("in_progress", "in_review"), "state": ch("Dev Complete", "Ready for QA")}},
			want: []Notification{{"u1", "updated", "Ana changed status (Dev Complete to Ready for QA) on PE-7"}},
		},
		{
			name: "a due date change says the dates",
			in: Change{Action: "updated", Ref: "PE-7", Actor: "Ana", Assignee: "u1",
				Changes: map[string]any{"due_date": ch(nil, "2026-12-24")}},
			want: []Notification{{"u1", "updated", "Ana changed due date (none to 2026-12-24) on PE-7"}},
		},
		{
			name: "a component change names the components",
			in: Change{Action: "updated", Ref: "PE-8", Actor: "Ana", Assignee: "u1",
				Changes: map[string]any{"components": ch([]any{}, []any{"Checkout", "Kiosk"})}},
			want: []Notification{{"u1", "updated", "Ana changed components (none to Checkout, Kiosk) on PE-8"}},
		},
		{
			name: "an issue type change names the types",
			in: Change{Action: "updated", Ref: "PE-9", Actor: "Ana", Assignee: "u1",
				Changes: map[string]any{"type": ch("task", "story"), "issue_type": ch("Task", "Customer Ask")}},
			want: []Notification{{"u1", "updated", "Ana changed type (Task to Customer Ask) on PE-9"}},
		},
		{
			name: "a bug tells the story's owner and the bug's assignee",
			in: Change{Action: "created", Ref: "WEB-9", Title: "Fails: pay", Type: "bug", Actor: "ci",
				ParentRef: "WEB-1", ParentAssignee: "u1", Assignee: "u3"},
			want: []Notification{
				{"u1", "defect", "Bug WEB-9 filed against your story WEB-1: Fails: pay"},
				{"u3", "assigned", "ci assigned you bug WEB-9: Fails: pay"},
			},
		},
		{
			name: "other changes say what happened",
			in:   Change{Action: "criterion_added", Ref: "WEB-1", Actor: "Ana", Assignee: "u1"},
			want: []Notification{{"u1", "updated", "Ana added an acceptance criterion to WEB-1"}},
		},
		{
			name: "a commit from GitHub",
			in:   Change{Action: "commit_linked", Ref: "WEB-1", Actor: "github:ana", Assignee: "u1"},
			want: []Notification{{"u1", "updated", "github:ana linked a commit to WEB-1"}},
		},
		{
			name: "a Jira sync names the fields it changed, not its bookkeeping",
			in: Change{Action: "synced", Ref: "PE-3", Actor: "Ana", Assignee: "u1",
				Changes: map[string]any{"source": "jira", "key": "PE-3", "priority": ch("low", "high")}},
			want: []Notification{{"u1", "updated", "Ana synced PE-3 from Jira: priority (low to high) changed"}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := Recipients(tt.in); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("got  %#v\nwant %#v", got, tt.want)
			}
		})
	}
}

func TestBackoff(t *testing.T) {
	if d, ok := RetryAfter(1); !ok || d.Seconds() != 60 {
		t.Errorf("first retry after %v, %v", d, ok)
	}
	if _, ok := RetryAfter(len(EmailRetries) + 1); ok {
		t.Error("retries should stop after the last wait")
	}
}

func TestReleaseRecipients(t *testing.T) {
	tests := []struct {
		name string
		in   ReleaseChange
		want []Notification
	}{
		{"an approver hears they are asked", ReleaseChange{Action: "approver_added", Name: "v1", Actor: "Ana", Changes: map[string]any{"userId": "u2"}, Driver: "u3"},
			[]Notification{{"u2", "approval", "Ana asked you to approve v1"}}},
		{"an answer reaches who asked and the driver", ReleaseChange{Action: "declined", Name: "v1", Actor: "Ben", Changes: map[string]any{"note": "two bugs"}, Driver: "u3", Asker: "u1"},
			[]Notification{{"u1", "declined", "Ben declined v1: two bugs"}, {"u3", "declined", "Ben declined v1: two bugs"}}},
		{"once when they are the same person", ReleaseChange{Action: "approved", Name: "v1", Actor: "Ben", Driver: "u1", Asker: "u1"},
			[]Notification{{"u1", "approved", "Ben approved v1"}}},
		{"nobody for anything else", ReleaseChange{Action: "updated", Name: "v1", Driver: "u1"}, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := ReleaseRecipients(tt.in); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("got %v, want %v", got, tt.want)
			}
		})
	}
}
