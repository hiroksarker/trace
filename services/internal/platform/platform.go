// Package platform holds the shared wiring for Trace's Go services:
// configuration, the Postgres pool and the MQTT client.
package platform

import (
	"context"
	"crypto/rand"
	"fmt"
	"log/slog"
	"os"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Env returns the variable's value, or def when it is unset.
func Env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// Postgres opens a pool on DATABASE_URL and checks it answers.
func Postgres(ctx context.Context) (*pgxpool.Pool, error) {
	pool, err := pgxpool.New(ctx, Env("DATABASE_URL", "postgres://trace:trace@localhost:5432/trace"))
	if err != nil {
		return nil, err
	}
	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := pool.Ping(pingCtx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("postgres: %w", err)
	}
	return pool, nil
}

// MQTT connects to MQTT_URL (for example tcp://localhost:1883) as the service
// account in MQTT_USERNAME and MQTT_PASSWORD, and keeps
// reconnecting. onConnect runs after every (re)connect, which is where
// subscriptions belong so they survive a broker restart. The client id ends in
// something random: a client that uses the same id takes over the connection,
// so nobody may guess it.
func MQTT(clientID string, onConnect func(mqtt.Client)) (mqtt.Client, error) {
	opts := mqtt.NewClientOptions().
		AddBroker(Env("MQTT_URL", "tcp://localhost:1883")).
		SetClientID(fmt.Sprintf("%s-%d-%s", clientID, os.Getpid(), rand.Text())).
		SetUsername(os.Getenv("MQTT_USERNAME")).
		SetPassword(os.Getenv("MQTT_PASSWORD")).
		SetAutoReconnect(true).
		SetConnectRetry(true).
		SetConnectRetryInterval(2 * time.Second).
		SetConnectionLostHandler(func(_ mqtt.Client, err error) { slog.Warn("mqtt connection lost", "err", err) })
	if onConnect != nil {
		opts.SetOnConnectHandler(onConnect)
	}
	client := mqtt.NewClient(opts)
	tok := client.Connect()
	if !tok.WaitTimeout(10 * time.Second) {
		return nil, fmt.Errorf("mqtt: timed out connecting")
	}
	return client, tok.Error()
}
