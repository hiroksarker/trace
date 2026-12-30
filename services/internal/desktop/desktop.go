// Package desktop runs all of Trace on one computer without Docker, for the Mac app:
//
//   - Postgres, the API, the broker, the ingest and the notifier each run as a process of their own,
//     reachable from this computer only, and are started again if they stop.
//   - A web server here does nginx's part: the web app, and the way to the API and the broker.
//   - Everything it keeps (database, settings, logs) is in one data folder.
//   - Before an update changes the database, the database is copied (on a Mac's own disk the copy
//     takes no room until the two differ).
//
// It prints "READY <address>" once Trace can be opened, and stops everything when it is told to
// stop or when the app that started it goes away.
package desktop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// startTimeout covers the first start and an update that changes a large database.
const startTimeout = 15 * time.Minute

type app struct {
	resources, data, self string
	settings              settings
	mu                    sync.Mutex // guards settings and children
	children              []*child
	stopping              bool
	fetching              sync.Mutex // one download at a time
}

// Run starts Trace and returns when it has stopped.
func Run(resources, data string) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// A pipe on stdin is the app that started this: it closes when the app quits, even in a crash.
	if info, err := os.Stdin.Stat(); err == nil && info.Mode()&os.ModeNamedPipe != 0 {
		go func() {
			io.Copy(io.Discard, os.Stdin)
			stop()
		}()
	}

	var err error
	a := &app{}
	if a.resources, err = filepath.Abs(resources); err != nil {
		return err
	}
	if a.data, err = filepath.Abs(data); err != nil {
		return err
	}
	if a.self, err = os.Executable(); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Join(a.data, "logs"), 0o700); err != nil {
		return err
	}
	lock, err := os.OpenFile(filepath.Join(a.data, "lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return errors.New("Trace is already running on this computer")
	}
	if a.settings, err = loadSettings(a.data); err != nil {
		return err
	}
	a.stopLeftovers()
	defer a.stopAll()
	err = a.run(ctx)
	if ctx.Err() != nil {
		return nil // told to stop, perhaps halfway through starting
	}
	return err
}

func (a *app) run(ctx context.Context) error {
	s := a.settings
	var ports [4]int
	for i := range ports {
		p, err := unusedPort()
		if err != nil {
			return err
		}
		ports[i] = p
	}
	dbPort, apiPort, mqttPort, wsPort := ports[0], ports[1], ports[2], ports[3]
	local := func(port int) string { return "127.0.0.1:" + strconv.Itoa(port) }

	// The port is part of the address the browser keeps the sign-in under, so it stays the same.
	web, err := net.Listen("tcp", local(s.WebPort))
	if err != nil {
		return fmt.Errorf("another program is using port %d. Quit it, or change webPort in %s", s.WebPort, filepath.Join(a.data, "settings.json"))
	}
	defer web.Close()
	address := fmt.Sprintf("http://localhost:%d", s.WebPort)

	if err := a.startPostgres(ctx, dbPort); err != nil {
		return err
	}
	dbURL := fmt.Sprintf("postgres://trace:%s@%s/trace", s.DatabasePassword, local(dbPort))
	mqtt := []string{"MQTT_USERNAME=trace-service", "MQTT_PASSWORD=" + s.MQTTPassword, "MQTT_URL=tcp://" + local(mqttPort)}
	env := append([]string{"DATABASE_URL=" + dbURL, "TRACE_BIND=127.0.0.1", "PUBLIC_URL=" + address}, mqtt...)

	controlListener, err := net.Listen("tcp", local(0))
	if err != nil {
		return err
	}
	defer controlListener.Close()
	control, controlSecret := "http://"+controlListener.Addr().String(), secret()

	api, err := a.start("api", append(slices.Clone(env),
		"NODE_ENV=production", "NO_COLOR=1",
		"NODE_OPTIONS=--max-old-space-size=512 --max-semi-space-size=4",
		"PORT="+strconv.Itoa(apiPort),
		"MQTT_URL=mqtt://"+local(mqttPort),
		"ALLOW_SIGNUP=false",
		"TRACE_SECRET_KEY="+s.SecretKey,
		"TRUST_PROXY=loopback",
		"TRACE_DOCS_DISK_PATH="+a.data,
		"TRACE_SPEECH_DIR="+filepath.Join(a.data, "speech"),
		"TRACE_TUNNEL_METRICS="+control+"/hooks",
		"TRACE_SHARE_METRICS="+control+"/share",
		"TRACE_TUNNEL_CONTROL="+control,
		"TRACE_COPY_PRIVATE=true",
		"TRACE_TUNNEL_CONTROL_TOKEN="+controlSecret,
		"MIGRATIONS_DIR="+a.path("migrations"),
		"MARKETPLACE_DIR="+a.path("marketplace"),
	), a.path("node"), a.path("api", "dist", "main.js"))
	if err != nil {
		return err
	}
	if err := api.waitFor(ctx, func() bool { return answers("http://" + local(apiPort) + "/health") }); err != nil {
		return err
	}
	// Only now is the database as this version wants it.
	if err := os.WriteFile(a.schemaFile(), []byte(a.newestMigration()), 0o600); err != nil {
		return err
	}

	broker, err := a.start("broker", append(slices.Clone(env),
		"MQTT_SERVICE_USERNAME=trace-service", "MQTT_SERVICE_PASSWORD="+s.MQTTPassword,
		"MQTT_ADDR="+local(mqttPort), "MQTT_WS_ADDR="+local(wsPort)), a.self, "broker")
	if err != nil {
		return err
	}
	if err := broker.waitFor(ctx, func() bool { return listening(local(mqttPort)) }); err != nil {
		return err
	}
	if _, err := a.start("notifier", env, a.self, "notifier"); err != nil {
		return err
	}
	if _, err := a.start("ingest", append(slices.Clone(env), "PORT="+strconv.Itoa(s.IngestPort)), a.self, "ingest"); err != nil {
		return err
	}
	for _, c := range a.children {
		c.keep.Store(true)
	}

	site := &site{dir: a.path("web"), api: proxy(local(apiPort)), broker: proxy(local(wsPort)), hasAccount: func() bool { return hasAccount(ctx, dbURL) }}
	tuns := &tunnels{app: a, secret: controlSecret, byName: map[string]*tunnel{
		"hooks": {name: "hooks", handler: hooksHandler(site)},
		"share": {name: "share", handler: shareHandler(site)},
	}}
	controlServer := &http.Server{Handler: tuns, ReadHeaderTimeout: 10 * time.Second}
	go controlServer.Serve(controlListener)
	defer controlServer.Close()
	if s.HooksTunnel {
		tuns.set(tuns.byName["hooks"], true)
	}

	db, err := pgxpool.New(ctx, dbURL+"?pool_max_conns=2")
	if err != nil {
		return err
	}
	defer db.Close()
	runs := make(chan struct{})
	go func() {
		defer close(runs)
		a.runBrowserTests(ctx, db, "http://"+local(apiPort))
	}()
	// The runner's last word goes to the API, so wait for it before anything is stopped.
	defer func() {
		if ctx.Err() != nil {
			<-runs
		}
	}()

	srv := &http.Server{
		Handler:           webHandler(site),
		ReadHeaderTimeout: 10 * time.Second,
	}
	failed := make(chan error, 1)
	go func() { failed <- srv.Serve(web) }()
	defer srv.Close()
	fmt.Printf("READY %s\n", address)

	select {
	case <-ctx.Done():
		return nil
	case err := <-failed:
		return err
	}
}

func (a *app) path(parts ...string) string {
	return filepath.Join(append([]string{a.resources}, parts...)...)
}

func (a *app) schemaFile() string { return filepath.Join(a.data, "schema-version") }

// newestMigration names the last change this version makes to the database.
func (a *app) newestMigration() string {
	files, _ := filepath.Glob(a.path("migrations", "*.sql"))
	if len(files) == 0 {
		return ""
	}
	return filepath.Base(slices.Max(files))
}

func (a *app) startPostgres(ctx context.Context, port int) error {
	dir := filepath.Join(a.data, "database")
	_, err := os.Stat(dir)
	switch {
	case errors.Is(err, os.ErrNotExist):
		if err := a.makeDatabase(ctx, dir); err != nil {
			return fmt.Errorf("the database could not be made: %w", err)
		}
	case err != nil:
		return err
	default:
		if err := a.copyBeforeUpdate(ctx, dir); err != nil {
			return fmt.Errorf("the database could not be copied before the update, so nothing was changed: %w", err)
		}
	}

	pg, err := a.start("postgres", []string{"LC_ALL=C"}, a.path("postgres", "bin", "postgres"), "-D", dir,
		"-c", "listen_addresses=127.0.0.1", "-c", "port="+strconv.Itoa(port), "-c", "unix_socket_directories=",
		"-c", "shared_buffers=48MB", "-c", "max_connections=50", "-c", "jit=off", "-c", "autovacuum_max_workers=2")
	if err != nil {
		return err
	}
	url := fmt.Sprintf("postgres://trace:%s@127.0.0.1:%d/postgres", a.settings.DatabasePassword, port)
	return pg.waitFor(ctx, func() bool {
		ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		db, err := pgx.Connect(ctx, url)
		if err != nil {
			return false
		}
		defer db.Close(ctx)
		var there bool
		if err := db.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'trace')").Scan(&there); err != nil {
			return false
		}
		if !there {
			_, err = db.Exec(ctx, "CREATE DATABASE trace")
		}
		return err == nil
	})
}

// makeDatabase makes an empty one beside its place and moves it there, so a start that is cut short
// never leaves half a database.
func (a *app) makeDatabase(ctx context.Context, dir string) error {
	tmp := dir + ".new"
	if err := os.RemoveAll(tmp); err != nil {
		return err
	}
	password := filepath.Join(a.data, "password.tmp")
	if err := os.WriteFile(password, []byte(a.settings.DatabasePassword), 0o600); err != nil {
		return err
	}
	defer os.Remove(password)
	cmd := exec.CommandContext(ctx, a.path("postgres", "bin", "initdb"), "-D", tmp, "-U", "trace", "--pwfile", password,
		"--auth=scram-sha-256", "--encoding=UTF8", "--locale=C", "--locale-provider=builtin", "--builtin-locale=C.UTF-8")
	cmd.Env = append(os.Environ(), "LC_ALL=C")
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("%w: %s", err, lastLines(out, 3))
	}
	return os.Rename(tmp, dir)
}

// copyBeforeUpdate keeps the database as it was when this version is about to change it. Only the
// latest copy is kept.
func (a *app) copyBeforeUpdate(ctx context.Context, dir string) error {
	was, err := os.ReadFile(a.schemaFile())
	if errors.Is(err, os.ErrNotExist) || err == nil && string(was) >= a.newestMigration() {
		return nil // never finished a first start, or nothing to change
	}
	if err != nil {
		return err
	}
	saved := dir + "-before-update"
	tmp := saved + ".new"
	if err := os.RemoveAll(tmp); err != nil {
		return err
	}
	args := []string{"-R", "-p", dir, tmp}
	if runtime.GOOS == "darwin" {
		args = append([]string{"-c"}, args...) // an APFS clone
	}
	if out, err := exec.CommandContext(ctx, "cp", args...).CombinedOutput(); err != nil {
		os.RemoveAll(tmp)
		return fmt.Errorf("%w: %s", err, lastLines(out, 3))
	}
	if err := os.RemoveAll(saved); err != nil {
		return err
	}
	return os.Rename(tmp, saved)
}

func hasAccount(ctx context.Context, url string) bool {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	db, err := pgx.Connect(ctx, url)
	if err != nil {
		return true // the app shows its own error
	}
	defer db.Close(ctx)
	there := true
	db.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM accounts)").Scan(&there)
	return there
}

// child is one of Trace's processes.
type child struct {
	name    string
	log     string
	make    func() (*exec.Cmd, error)
	cmd     atomic.Pointer[exec.Cmd]
	ended   chan struct{} // closed when it is gone for good
	keep    atomic.Bool   // start it again when it stops
	closing atomic.Bool
}

func (a *app) start(name string, env []string, program string, args ...string) (*child, error) {
	c := &child{name: name, log: filepath.Join(a.data, "logs", name+".log"), ended: make(chan struct{})}
	if info, err := os.Stat(c.log); err == nil && info.Size() > 5<<20 {
		os.Rename(c.log, c.log+".old")
	}
	c.make = func() (*exec.Cmd, error) {
		out, err := os.OpenFile(c.log, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			return nil, err
		}
		defer out.Close()
		cmd := exec.Command(program, args...)
		cmd.Dir = a.data
		cmd.Env = os.Environ()
		for k, v := range a.settings.Env {
			cmd.Env = append(cmd.Env, k+"="+v)
		}
		cmd.Env = append(cmd.Env, env...)
		cmd.Stdout, cmd.Stderr = out, out
		// Its own group, so Ctrl+C in a terminal reaches only this process, which stops the rest in order.
		cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		return cmd, cmd.Start()
	}
	a.mu.Lock()
	if a.stopping {
		a.mu.Unlock()
		return nil, errors.New("Trace is stopping")
	}
	cmd, err := c.make()
	if err != nil {
		a.mu.Unlock()
		return nil, fmt.Errorf("%s could not start: %w", name, err)
	}
	c.cmd.Store(cmd)
	a.children = append(a.children, c)
	a.mu.Unlock()
	a.notePIDs()
	go func() {
		defer close(c.ended)
		for wait := time.Second; ; wait = min(wait*2, time.Minute) {
			began := time.Now()
			err := c.cmd.Load().Wait()
			if c.closing.Load() || !c.keep.Load() {
				return
			}
			if time.Since(began) > 10*time.Minute {
				wait = time.Second
			}
			slog.Warn("stopped by itself; starting it again", "part", name, "err", err, "in", wait)
			time.Sleep(wait)
			if c.closing.Load() {
				return
			}
			next, err := c.make()
			if err != nil {
				slog.Error("could not start again", "part", name, "err", err)
				return
			}
			c.cmd.Store(next)
			a.notePIDs()
			if c.closing.Load() {
				next.Process.Signal(os.Interrupt) // asked to stop while it was starting
			}
		}
	}()
	return c, nil
}

// waitFor waits until the process does its work.
func (c *child) waitFor(ctx context.Context, ready func() bool) error {
	late := time.After(startTimeout)
	for {
		if ready() {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-c.ended:
			log, _ := os.ReadFile(c.log)
			return fmt.Errorf("%s stopped while starting: %s", c.name, lastLines(log, 4))
		case <-late:
			return fmt.Errorf("%s took too long to start; see %s", c.name, c.log)
		case <-time.After(150 * time.Millisecond):
		}
	}
}

func (c *child) stop(patience time.Duration) {
	c.closing.Store(true)
	// To Postgres this means: end the connections, save and stop.
	c.cmd.Load().Process.Signal(os.Interrupt)
	select {
	case <-c.ended:
	case <-time.After(patience):
		slog.Warn("did not stop in time", "part", c.name)
		c.cmd.Load().Process.Kill()
		<-c.ended
	}
}

// drop stops one part for good.
func (a *app) drop(c *child) {
	c.stop(8 * time.Second)
	a.mu.Lock()
	a.children = slices.DeleteFunc(a.children, func(o *child) bool { return o == c })
	a.mu.Unlock()
	a.notePIDs()
}

// remember changes a setting and saves it.
func (a *app) remember(change func(*settings)) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	change(&a.settings)
	return a.settings.save(a.data)
}

// stopAll stops the newest first, so Postgres is last and nothing is still writing to it.
func (a *app) stopAll() {
	a.mu.Lock()
	a.stopping = true
	children := slices.Clone(a.children)
	a.mu.Unlock()
	for _, c := range slices.Backward(children) {
		patience := 8 * time.Second
		if c.name == "postgres" {
			patience = time.Minute
		}
		c.stop(patience)
	}
	os.Remove(a.pidFile())
}

func (a *app) pidFile() string { return filepath.Join(a.data, "running.json") }

// notePIDs writes down what is running, for stopLeftovers.
func (a *app) notePIDs() {
	a.mu.Lock()
	defer a.mu.Unlock()
	pids := map[int]string{}
	for _, c := range a.children {
		if cmd := c.cmd.Load(); cmd != nil {
			pids[cmd.Process.Pid] = cmd.Path
		}
	}
	raw, _ := json.Marshal(pids)
	os.WriteFile(a.pidFile(), raw, 0o600)
}

// stopLeftovers ends processes of an earlier run that was killed before it could stop them. A number
// can belong to another program by now, so the program is checked too.
func (a *app) stopLeftovers() {
	raw, err := os.ReadFile(a.pidFile())
	if err != nil {
		return
	}
	pids := map[int]string{}
	json.Unmarshal(raw, &pids)
	ours := func(pid int) bool {
		out, err := exec.Command("ps", "-ww", "-p", strconv.Itoa(pid), "-o", "command=").Output()
		return err == nil && pids[pid] != "" && strings.HasPrefix(strings.TrimSpace(string(out)), pids[pid]+" ")
	}
	for pid := range pids {
		if ours(pid) {
			syscall.Kill(pid, syscall.SIGINT)
		}
	}
	for end := time.Now().Add(20 * time.Second); time.Now().Before(end); time.Sleep(200 * time.Millisecond) {
		left := false
		for pid := range pids {
			left = left || ours(pid)
		}
		if !left {
			break
		}
	}
	os.Remove(a.pidFile())
}

// unusedPort is any free port, for the parts only Trace itself talks to.
func unusedPort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

func answers(url string) bool {
	client := http.Client{Timeout: 2 * time.Second}
	res, err := client.Get(url)
	if err != nil {
		return false
	}
	res.Body.Close()
	return res.StatusCode == http.StatusOK
}

func listening(addr string) bool {
	c, err := net.DialTimeout("tcp", addr, time.Second)
	if err != nil {
		return false
	}
	c.Close()
	return true
}

func lastLines(b []byte, n int) string {
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	return strings.Join(lines[max(0, len(lines)-n):], " | ")
}
