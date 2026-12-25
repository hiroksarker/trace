// Package broker is Trace's MQTT broker: an embedded mochi-mqtt server whose
// sign-in and topic checks use Trace tokens and workspace membership.
package broker

import (
	"regexp"
	"strings"
)

// Topic kinds a signed-in person or agent may subscribe to.
const (
	ProjectEvents     = "project-events"     // trace/{workspace}/{PROJECT}/events
	UserNotifications = "user-notifications" // trace/{workspace}/users/{user}/notifications
)

var (
	uuidRe = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	keyRe  = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,9}$`)
)

// Topic is a parsed, wildcard-free Trace topic.
type Topic struct {
	Kind        string
	WorkspaceID string
	ProjectKey  string
	UserID      string
}

// ParseTopic accepts only the two exact topic shapes people may read.
// Wildcards are refused, so nobody can listen across workspaces or users.
func ParseTopic(topic string) (Topic, bool) {
	if strings.ContainsAny(topic, "+#") {
		return Topic{}, false
	}
	p := strings.Split(topic, "/")
	switch {
	case len(p) == 4 && p[0] == "trace" && uuidRe.MatchString(p[1]) && keyRe.MatchString(p[2]) && p[3] == "events":
		return Topic{Kind: ProjectEvents, WorkspaceID: p[1], ProjectKey: p[2]}, true
	case len(p) == 5 && p[0] == "trace" && uuidRe.MatchString(p[1]) && p[2] == "users" &&
		uuidRe.MatchString(p[3]) && p[4] == "notifications":
		return Topic{Kind: UserNotifications, WorkspaceID: p[1], UserID: p[3]}, true
	}
	return Topic{}, false
}
