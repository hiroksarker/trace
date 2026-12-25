package desktop

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"sync"
	"time"
)

// Cloudflare's program for the tunnels. It is 40 MB and most people never open one, so it is fetched
// the first time, at a fixed version, and checked.
const (
	cloudflaredVersion = "2026.10.4"
	cloudflaredURL     = "https://github.com/cloudflare/cloudflared/releases/download/" + cloudflaredVersion + "/cloudflared-darwin-arm64.tgz"
	cloudflaredSHA256  = "68b6bc4080ac1330234db2a9002d07f98b000537a1bd531a687b660d4160fa7f"
)

// tunnel is a public https address for a part of Trace: `hooks` for what GitHub posts, `share` for the
// whole app. They are the `tunnel` and `share` services of docker-compose.yml.
type tunnel struct {
	name    string
	handler http.Handler // what can be reached through it
	mu      sync.Mutex   // held while it is turned on or off
	child   *child
	server  *http.Server

	look    sync.Mutex // guards what follows
	on      bool
	metrics *httputil.ReverseProxy // cloudflared's own server, which knows the public address; set once that works
	err     string
}

// tunnels answers the API, which shows the addresses and passes on an admin's wish to turn one on or off:
//
//	GET /<name>/quicktunnel    404 while off; otherwise what cloudflared says
//	PUT /<name>?on=true|false
type tunnels struct {
	app    *app
	secret string
	byName map[string]*tunnel
}

func (t *tunnels) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name, rest := splitFirst(r.URL.Path)
	tun := t.byName[name]
	if tun == nil {
		http.NotFound(w, r)
		return
	}
	switch {
	case r.Method == http.MethodGet && rest == "/quicktunnel":
		tun.look.Lock()
		on, metrics, problem := tun.on, tun.metrics, tun.err
		tun.look.Unlock()
		if !on {
			w.Header().Set("X-Trace-Problem", problem)
			http.NotFound(w, r)
		} else if metrics == nil {
			http.Error(w, "starting", http.StatusServiceUnavailable)
		} else {
			r.URL.Path = rest
			metrics.ServeHTTP(w, r)
		}
	case r.Method == http.MethodPut && rest == "":
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+t.secret)) != 1 {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		t.set(tun, r.URL.Query().Get("on") == "true")
		w.WriteHeader(http.StatusNoContent)
	default:
		http.NotFound(w, r)
	}
}

func splitFirst(p string) (string, string) {
	for i := 1; i < len(p); i++ {
		if p[i] == '/' {
			return p[1:i], p[i:]
		}
	}
	if p == "" {
		return "", ""
	}
	return p[1:], ""
}

// set turns it on or off and returns at once; the page asks how it goes.
func (t *tunnels) set(tun *tunnel, on bool) {
	tun.look.Lock()
	same := tun.on == on
	tun.on, tun.err = on, ""
	tun.look.Unlock()
	if same {
		return
	}
	if tun.name == "hooks" {
		// Opened again at the next start, so GitHub's webhooks keep arriving. The share address is not:
		// opening the whole app to the internet stays something a person does.
		if err := t.app.remember(func(s *settings) { s.HooksTunnel = on }); err != nil {
			slog.Error("settings", "err", err)
		}
	}
	go func() {
		tun.mu.Lock()
		defer tun.mu.Unlock()
		tun.look.Lock()
		want := tun.on
		tun.look.Unlock()
		if want == (tun.child != nil) {
			return // changed back while this waited
		}
		if !want {
			tun.close(t.app)
			return
		}
		if err := tun.open(t.app); err != nil {
			slog.Error("tunnel", "name", tun.name, "err", err)
			tun.close(t.app)
			tun.look.Lock()
			tun.on, tun.err = false, err.Error()
			tun.look.Unlock()
		}
	}()
}

func (tun *tunnel) open(a *app) error {
	program, err := a.cloudflared()
	if err != nil {
		return fmt.Errorf("Cloudflare's tunnel program could not be downloaded: %w", err)
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	tun.server = &http.Server{Handler: tun.handler, ReadHeaderTimeout: 10 * time.Second}
	go tun.server.Serve(l)
	port, err := unusedPort()
	if err != nil {
		return err
	}
	metrics := "127.0.0.1:" + strconv.Itoa(port)
	// Its own home: a cloudflared set up for something else on this Mac would change what this one does.
	home := filepath.Join(a.data, "tools")
	tun.child, err = a.start("tunnel-"+tun.name, []string{"HOME=" + home}, program,
		"tunnel", "--no-autoupdate", "--metrics", metrics, "--url", "http://"+l.Addr().String())
	if err != nil {
		return err
	}
	tun.child.keep.Store(true)
	proxy := httputil.NewSingleHostReverseProxy(&url.URL{Scheme: "http", Host: metrics})
	proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, _ error) { w.WriteHeader(http.StatusServiceUnavailable) }
	child := tun.child
	go func() {
		waitForName("http://"+metrics+"/quicktunnel", child)
		tun.look.Lock()
		defer tun.look.Unlock()
		if tun.on && !child.closing.Load() {
			tun.metrics = proxy
		}
	}()
	return nil
}

// waitForName returns when the tunnel's address is in the DNS, about half a minute after cloudflared has it.
// Someone who opens it sooner is told there is no such address, and their computer remembers that for a while.
// It asks Cloudflare, so this Mac doesn't. Where that is blocked it gives up after a minute.
func waitForName(quicktunnel string, c *child) {
	server := os.Getenv("TRACE_TUNNEL_DNS")
	if server == "" {
		server = "1.1.1.1:53"
	}
	if server == "none" {
		return
	}
	dns := &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{Timeout: 2 * time.Second}).DialContext(ctx, network, server)
	}}
	client := &http.Client{Timeout: 2 * time.Second}
	var named struct{ Hostname string }
	for start := time.Now(); time.Since(start) < time.Minute && !c.closing.Load(); time.Sleep(time.Second) {
		if named.Hostname == "" {
			res, err := client.Get(quicktunnel)
			if err != nil {
				continue
			}
			json.NewDecoder(res.Body).Decode(&named)
			res.Body.Close()
			start = time.Now()
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		found, err := dns.LookupHost(ctx, named.Hostname+".")
		cancel()
		if err == nil && len(found) > 0 {
			return
		}
	}
}

func (tun *tunnel) close(a *app) {
	tun.look.Lock()
	tun.metrics = nil
	tun.look.Unlock()
	// First what it leads to, so nobody gets in while cloudflared takes its time.
	if tun.server != nil {
		tun.server.Close()
		tun.server = nil
	}
	if tun.child != nil {
		a.drop(tun.child)
		tun.child = nil
	}
}

// cloudflared is the program's path; the first time it is downloaded.
func (a *app) cloudflared() (string, error) {
	a.fetching.Lock()
	defer a.fetching.Unlock()
	dir := filepath.Join(a.data, "tools")
	file := filepath.Join(dir, "cloudflared-"+cloudflaredVersion)
	if _, err := os.Stat(file); err == nil {
		return file, nil
	}
	if runtime.GOOS != "darwin" || runtime.GOARCH != "arm64" {
		return "", errors.New("there is none for this computer")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cloudflaredURL, nil)
	if err != nil {
		return "", err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", errors.New(res.Status)
	}
	packed, err := os.CreateTemp(dir, "download-")
	if err != nil {
		return "", err
	}
	defer os.Remove(packed.Name())
	defer packed.Close()
	sum := sha256.New()
	if _, err := io.Copy(io.MultiWriter(packed, sum), io.LimitReader(res.Body, 200<<20)); err != nil {
		return "", err
	}
	if hex.EncodeToString(sum.Sum(nil)) != cloudflaredSHA256 {
		return "", errors.New("it is not the expected file")
	}
	if _, err := packed.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	unzipped, err := gzip.NewReader(packed)
	if err != nil {
		return "", err
	}
	for files := tar.NewReader(unzipped); ; {
		h, err := files.Next()
		if err != nil {
			return "", err
		}
		if h.Name != "cloudflared" {
			continue
		}
		tmp := file + ".new"
		out, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o700)
		if err != nil {
			return "", err
		}
		_, err = io.Copy(out, files)
		if err := errors.Join(err, out.Close()); err != nil {
			return "", err
		}
		return file, os.Rename(tmp, file)
	}
}
