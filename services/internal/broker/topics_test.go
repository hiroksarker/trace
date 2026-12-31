package broker

import "testing"

func TestParseTopic(t *testing.T) {
	const ws = "7f483f2d-2be1-41e9-bc2c-b55ac97da09e"
	const user = "87823e47-b29b-42ff-8505-018027e8d261"
	tests := []struct {
		topic string
		ok    bool
		want  Topic
	}{
		{"trace/" + ws + "/WEB/events", true, Topic{Kind: ProjectEvents, WorkspaceID: ws, ProjectKey: "WEB"}},
		{"trace/" + ws + "/users/" + user + "/notifications", true, Topic{Kind: UserNotifications, WorkspaceID: ws, UserID: user}},
		{"trace/+/+/events", false, Topic{}},
		{"trace/#", false, Topic{}},
		{"trace/" + ws + "/web/events", false, Topic{}},
		{"trace/not-a-uuid/WEB/events", false, Topic{}},
		{"trace/" + ws + "/users/" + user + "/other", false, Topic{}},
		{"other/" + ws + "/WEB/events", false, Topic{}},
	}
	for _, tt := range tests {
		got, ok := ParseTopic(tt.topic)
		if ok != tt.ok || got != tt.want {
			t.Errorf("ParseTopic(%q) = %+v, %v; want %+v, %v", tt.topic, got, ok, tt.want, tt.ok)
		}
	}
}

func TestStrongEnough(t *testing.T) {
	for password, want := range map[string]bool{
		"": false, "short": false, "change-me-to-a-long-random-string": false, "0123456789abcdef": true,
	} {
		if got := strongEnough(password); got != want {
			t.Errorf("strongEnough(%q) = %v; want %v", password, got, want)
		}
	}
}
