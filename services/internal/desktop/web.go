package desktop

import (
	_ "embed"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"

	"golang.org/x/time/rate"
)

//go:embed welcome.html
var welcomePage []byte

const (
	csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; " +
		"connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"
	maxBody = 50 << 20
)

// signIn are the addresses where a password or a token could be guessed, as in deploy/nginx/default.conf.
var signIn = map[string]bool{
	"/v1/auth/login": true, "/v1/auth/accept-invite": true, "/v1/auth/sso/exchange": true,
	"/v1/auth/forgot": true, "/v1/auth/link": true, "/v1/auth/password": true,
}

// site is what every way into Trace has behind it.
type site struct {
	dir         string // the web app's files
	api, broker http.Handler
	hasAccount  func() bool // whether anybody can sign in yet
}

// webHandler does what nginx does in the Docker install: serves the web app and passes the rest on.
// Until somebody can sign in, the app opens on the welcome page.
func webHandler(s *site) http.Handler {
	signIns := rate.NewLimiter(0.5, 20)
	var ready atomic.Bool
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// A web page elsewhere can point its own name at 127.0.0.1; only answer to ours.
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		if host != "localhost" && host != "127.0.0.1" {
			http.Error(w, "open Trace at localhost", http.StatusMisdirectedRequest)
			return
		}
		// The API takes any case and a trailing slash, so those count as sign-ins too.
		if signIn[strings.ToLower(path.Clean(r.URL.Path))] && !signIns.Allow() {
			tooMany(w)
			return
		}
		if r.URL.Path == "/" && !ready.Load() {
			if !s.hasAccount() {
				pageHeaders(w)
				// Its one script and style are in the page itself.
				w.Header().Set("Content-Security-Policy", strings.Replace(csp, "script-src 'self'", "script-src 'unsafe-inline'", 1))
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				w.Write(welcomePage)
				return
			}
			ready.Store(true)
		}
		r.Header.Del("X-Forwarded-For") // nobody is in front of this server
		s.serve(w, r)
	})
}

// hooksHandler is what GitHub's tunnel reaches: only the addresses GitHub and other tools post to.
func hooksHandler(s *site) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if path.Clean(r.URL.Path) != r.URL.Path || !strings.HasPrefix(r.URL.Path, "/v1/hooks/") {
			http.NotFound(w, r)
			return
		}
		fromTunnel(r)
		s.serve(w, r)
	})
}

// shareHandler is what the share tunnel reaches: the whole app, for people with an account. New accounts
// can't be made through it, and each visitor gets a few sign-in tries a minute.
func shareHandler(s *site) http.Handler {
	var mu sync.Mutex
	tries := map[string]*rate.Limiter{}
	allow := func(visitor string) bool {
		mu.Lock()
		defer mu.Unlock()
		if len(tries) > 10_000 {
			clear(tries)
		}
		if tries[visitor] == nil {
			tries[visitor] = rate.NewLimiter(10.0/60, 6)
		}
		return tries[visitor].Allow()
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		visitor := fromTunnel(r)
		// The API is less strict about how an address is written, so only the plain form passes.
		if p := r.URL.Path; strings.HasPrefix(strings.ToLower(path.Clean(p)), "/v1") && (path.Clean(p) != p || strings.ToLower(p) == "/v1/auth/signup") {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			io.WriteString(w, `{"statusCode":403,"message":"New accounts cannot be made from the shared address. Ask an admin to invite you."}`)
			return
		}
		if signIn[strings.ToLower(r.URL.Path)] && !allow(visitor) {
			tooMany(w)
			return
		}
		s.serve(w, r)
	})
}

// fromTunnel notes who the visitor is, as Cloudflare says, for the audit log.
func fromTunnel(r *http.Request) string {
	visitor := r.Header.Get("Cf-Connecting-Ip")
	if net.ParseIP(visitor) == nil {
		visitor = "127.0.0.1"
	}
	r.Header.Set("X-Forwarded-For", visitor)
	r.Header.Set("X-Forwarded-Proto", "https")
	return visitor
}

func tooMany(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusTooManyRequests)
	io.WriteString(w, `{"statusCode":429,"message":"Too many tries. Wait a minute and try again."}`)
}

func pageHeaders(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Content-Security-Policy", csp)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()")
}

func (s *site) serve(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	switch {
	case p == "/mqtt":
		s.broker.ServeHTTP(w, r)
	case strings.HasPrefix(p, "/v1/"):
		r.Body = http.MaxBytesReader(w, r.Body, maxBody)
		s.api.ServeHTTP(w, r)
	case r.Method != http.MethodGet && r.Method != http.MethodHead:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	default:
		if strings.HasPrefix(p, "/assets/") {
			// As nginx does. A worker follows the policy its own file came with, and voice typing's runs WebAssembly,
			// which the page's policy refuses.
			w.Header().Set("X-Content-Type-Options", "nosniff")
		} else {
			pageHeaders(w)
		}
		serveFile(w, r, s.dir, p)
	}
}

// serveFile sends the file, or the app's page for an address inside the app.
func serveFile(w http.ResponseWriter, r *http.Request, dir, p string) {
	file := filepath.Join(dir, filepath.FromSlash(path.Clean("/"+p)))
	info, err := os.Stat(file)
	if err != nil || info.IsDir() {
		if strings.HasPrefix(p, "/assets/") {
			http.NotFound(w, r)
			return
		}
		file = filepath.Join(dir, "index.html")
	} else if strings.HasPrefix(p, "/assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	f, err := os.Open(file)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	if info, err = f.Stat(); err != nil {
		http.NotFound(w, r)
		return
	}
	http.ServeContent(w, r, file, info.ModTime(), f)
}

func proxy(addr string) *httputil.ReverseProxy {
	target := &url.URL{Scheme: "http", Host: addr}
	return &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.Out.Host = pr.In.Host
			// Set by fromTunnel; without it the caller is who connected.
			visitor, proto := pr.In.Header.Get("X-Forwarded-For"), pr.In.Header.Get("X-Forwarded-Proto")
			pr.SetXForwarded()
			if visitor != "" {
				pr.Out.Header.Set("X-Forwarded-For", visitor)
				pr.Out.Header.Set("X-Forwarded-Proto", proto)
			}
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			slog.Warn("proxy", "path", r.URL.Path, "err", err)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadGateway)
			fmt.Fprint(w, `{"statusCode":502,"message":"Trace is starting. Try again in a moment."}`)
		},
	}
}
