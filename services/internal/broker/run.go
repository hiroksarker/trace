package broker

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	mqtt "github.com/mochi-mqtt/server/v2"
	"github.com/mochi-mqtt/server/v2/listeners"

	"github.com/hiroksarker/trace/services/internal/platform"
)

// Run is Trace's MQTT broker: MQTT on :1883 for services and MQTT over WebSockets
// on :9001 for browsers. It returns when the process is asked to stop.
func Run() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := platform.Postgres(ctx)
	if err != nil {
		slog.Error("start", "err", err)
		os.Exit(1)
	}
	defer db.Close()

	user, pass := os.Getenv("MQTT_SERVICE_USERNAME"), os.Getenv("MQTT_SERVICE_PASSWORD")
	if user == "" || !strongEnough(pass) {
		slog.Error("set MQTT_SERVICE_USERNAME and an MQTT_SERVICE_PASSWORD of at least 16 characters, not the one from an example")
		os.Exit(1)
	}

	server := mqtt.New(&mqtt.Options{Logger: slog.Default()})
	// How long someone who signed out can still hear live updates.
	every, err := time.ParseDuration(platform.Env("MQTT_RECHECK_EVERY", "30s"))
	if err != nil || every <= 0 {
		slog.Error("MQTT_RECHECK_EVERY must be a time such as 30s")
		os.Exit(1)
	}
	auth := &AuthHook{DB: db, Server: server, ServiceUser: user, ServicePassword: pass}
	if err := server.AddHook(auth, nil); err != nil {
		slog.Error("hook", "err", err)
		os.Exit(1)
	}
	for _, l := range []listeners.Listener{
		listeners.NewTCP(listeners.Config{ID: "tcp", Address: platform.Env("MQTT_ADDR", ":1883")}),
		listeners.NewWebsocket(listeners.Config{ID: "ws", Address: platform.Env("MQTT_WS_ADDR", ":9001")}),
	} {
		if err := server.AddListener(l); err != nil {
			slog.Error("listen", "err", err)
			os.Exit(1)
		}
	}
	go func() {
		if err := server.Serve(); err != nil {
			slog.Error("serve", "err", err)
			stop()
		}
	}()
	go auth.Recheck(ctx, every)
	<-ctx.Done()
	server.Close()
}

// strongEnough refuses a short service password, and the one .env.example once had: anyone can read that
// one, and whoever signs in with it hears and sends every live update.
func strongEnough(password string) bool {
	return len(password) >= 16 && !strings.HasPrefix(password, "change-me")
}
