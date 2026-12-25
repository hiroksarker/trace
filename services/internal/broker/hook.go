package broker

import (
	"bytes"
	"context"
	"crypto/subtle"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	mqtt "github.com/mochi-mqtt/server/v2"
	"github.com/mochi-mqtt/server/v2/packets"

	"github.com/hiroksarker/trace/services/internal/authn"
)

// AuthHook signs clients in and checks every subscribe and publish.
//
//   - Trace services sign in with the service username and password and may
//     publish and subscribe anywhere.
//   - People and agents sign in with any username and a Trace token as the
//     password. They may only read their workspaces' project events and their
//     own notifications, and may never publish.
type AuthHook struct {
	mqtt.HookBase
	DB              *pgxpool.Pool
	Server          *mqtt.Server
	ServiceUser     string
	ServicePassword string

	clients sync.Map // client id -> *identity
}

type identity struct {
	client    *mqtt.Client
	service   bool
	token     string // its hash
	principal authn.Principal
}

func (h *AuthHook) ID() string { return "trace-auth" }

func (h *AuthHook) Provides(b byte) bool {
	return bytes.Contains([]byte{mqtt.OnConnectAuthenticate, mqtt.OnACLCheck, mqtt.OnDisconnect}, []byte{b})
}

func (h *AuthHook) OnConnectAuthenticate(cl *mqtt.Client, pk packets.Packet) bool {
	user, pass := string(pk.Connect.Username), string(pk.Connect.Password)
	if h.ServiceUser != "" && user == h.ServiceUser &&
		subtle.ConstantTimeCompare([]byte(pass), []byte(h.ServicePassword)) == 1 {
		h.clients.Store(cl.ID, &identity{client: cl, service: true})
		return true
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	p, err := authn.Lookup(ctx, h.DB, pass)
	if err != nil {
		if err != authn.ErrInvalid {
			slog.Error("mqtt sign-in", "err", err)
		}
		return false
	}
	h.clients.Store(cl.ID, &identity{client: cl, principal: p, token: authn.HashToken(pass)})
	return true
}

func (h *AuthHook) OnACLCheck(cl *mqtt.Client, topic string, write bool) bool {
	v, ok := h.clients.Load(cl.ID)
	if !ok {
		return false
	}
	id := v.(*identity)
	if id.service {
		return true
	}
	if write {
		return false
	}
	may, err := h.mayRead(id.principal, topic)
	return err == nil && may
}

// mayRead says whether someone may hear a topic now.
func (h *AuthHook) mayRead(p authn.Principal, topic string) (bool, error) {
	t, ok := ParseTopic(topic)
	if !ok {
		return false, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	switch t.Kind {
	case ProjectEvents:
		// Only people who can browse the project hear its events, so a private project stays private.
		perms, err := authn.ProjectPermissions(ctx, h.DB, p, t.WorkspaceID, t.ProjectKey)
		return slices.Contains(perms, "browse"), err
	case UserNotifications:
		return authn.IsMemberRow(ctx, h.DB, p, t.WorkspaceID, t.UserID)
	}
	return false, nil
}

// Recheck looks again, every so often, at who is connected. Access is otherwise only checked when someone
// connects or subscribes, and a connection can stay open for days after they sign out or lose a project.
func (h *AuthHook) Recheck(ctx context.Context, every time.Duration) {
	tick := time.NewTicker(every)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		h.clients.Range(func(_, v any) bool {
			if id := v.(*identity); !id.service && !h.stillAllowed(ctx, id) {
				// The web app connects again by itself, and gets what it may still hear.
				h.Server.DisconnectClient(id.client, packets.ErrNotAuthorized)
			}
			return ctx.Err() == nil
		})
	}
}

// stillAllowed is false when the token ended or a subscription is no longer allowed. When the database
// doesn't answer nobody is cut off; the next look decides.
func (h *AuthHook) stillAllowed(ctx context.Context, id *identity) bool {
	short, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if ok, err := authn.TokenWorks(short, h.DB, id.token); err != nil || !ok {
		return err != nil
	}
	for topic := range id.client.State.Subscriptions.GetAll() {
		if ok, err := h.mayRead(id.principal, topic); err == nil && !ok {
			return false
		}
	}
	return true
}

func (h *AuthHook) OnDisconnect(cl *mqtt.Client, _ error, _ bool) {
	// A client that took over this id keeps its own entry.
	if v, ok := h.clients.Load(cl.ID); ok && v.(*identity).client == cl {
		h.clients.CompareAndDelete(cl.ID, v)
	}
}
