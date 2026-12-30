package desktop

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSettingsAreMadeOnceAndKept(t *testing.T) {
	dir := t.TempDir()
	first, err := loadSettings(dir)
	if err != nil {
		t.Fatal(err)
	}
	again, err := loadSettings(dir)
	if err != nil || again.SecretKey != first.SecretKey || again.WebPort != first.WebPort || again.DatabasePassword != first.DatabasePassword {
		t.Fatalf("got %+v, %v; want %+v", again, err, first)
	}
	if info, _ := os.Stat(filepath.Join(dir, "settings.json")); info.Mode().Perm() != 0o600 {
		t.Errorf("settings can be read by others: %v", info.Mode())
	}
}

func TestNoNewPasswordsForAnExistingDatabase(t *testing.T) {
	dir := t.TempDir()
	os.Mkdir(filepath.Join(dir, "database"), 0o700)
	if _, err := loadSettings(dir); err == nil {
		t.Fatal("made new settings beside a database that needs the old ones")
	}
}

func TestWeb(t *testing.T) {
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("api " + r.URL.Path + " for " + r.Header.Get("X-Forwarded-For")))
	}))
	defer api.Close()
	dir := t.TempDir()
	os.Mkdir(filepath.Join(dir, "assets"), 0o700)
	os.WriteFile(filepath.Join(dir, "index.html"), []byte("the app"), 0o600)
	os.WriteFile(filepath.Join(dir, "assets", "a.js"), []byte("code"), 0o600)
	account := false
	s := &site{dir: dir, api: proxy(strings.TrimPrefix(api.URL, "http://")), broker: proxy("127.0.0.1:1"), hasAccount: func() bool { return account }}
	h := webHandler(s)

	get := func(host, path string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", path, nil)
		r.Host = host
		r.Header.Set("X-Forwarded-For", "9.9.9.9")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	want := func(host, path string, code int, body string) {
		t.Helper()
		if w := get(host, path); w.Code != code || !strings.Contains(w.Body.String(), body) {
			t.Errorf("%s%s: got %d %.60q, want %d %q", host, path, w.Code, w.Body, code, body)
		}
	}
	want("localhost:8420", "/", 200, "Welcome to Trace")
	account = true
	want("localhost:8420", "/", 200, "the app")
	want("localhost:8420", "/board/WEB", 200, "the app")
	want("localhost:8420", "/../../etc/passwd", 200, "the app")
	want("localhost:8420", "/assets/a.js", 200, "code")
	want("localhost:8420", "/assets/b.js", 404, "")
	// The page keeps its policy and may ask for the microphone. A file has no policy, or voice typing's worker can't start.
	if p := get("localhost:8420", "/").Header(); p.Get("Content-Security-Policy") != csp || !strings.Contains(p.Get("Permissions-Policy"), "microphone=(self)") {
		t.Errorf("the page's headers: %v", p)
	}
	if a := get("localhost:8420", "/assets/a.js").Header(); a.Get("Content-Security-Policy") != "" || a.Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("a file's headers: %v", a)
	}
	want("localhost:8420", "/v1/me", 200, "api /v1/me for 192.0.2.1") // the caller, not what it claims
	want("evil.example", "/v1/me", 421, "")
	last := 0
	for range 40 {
		last = get("localhost", "/v1/auth/login").Code
	}
	if last != 429 {
		t.Errorf("40 sign-ins in a row: got %d, want 429", last)
	}

	for _, p := range []string{"/v1/auth/LOGIN", "/v1/auth/login/"} {
		if code := get("localhost", p).Code; code != 429 {
			t.Errorf("%s after 40 sign-ins: got %d, want 429", p, code)
		}
	}

	// Through the tunnels.
	via := func(h http.Handler, path string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "http://calm-fox.trycloudflare.com/", nil)
		r.URL.Path = path
		r.Header.Set("Cf-Connecting-Ip", "203.0.113.7")
		r.Header.Set("X-Forwarded-For", "9.9.9.9")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	hooks, share := hooksHandler(s), shareHandler(s)
	for _, c := range []struct {
		h    http.Handler
		path string
		code int
		body string
	}{
		{hooks, "/v1/hooks/github/1", 200, "api /v1/hooks/github/1 for 203.0.113.7"},
		{hooks, "/v1/me", 404, ""},
		{hooks, "/v1/hooks/../me", 404, ""},
		{hooks, "/", 404, ""},
		{share, "/", 200, "the app"},
		{share, "/v1/me", 200, "api /v1/me for 203.0.113.7"},
		{share, "/v1/auth/signup", 403, ""},
		{share, "/v1/auth/signup/", 403, ""},
		{share, "/v1/Auth/SignUp", 403, ""},
		{share, "/v1//auth/signup", 403, ""},
	} {
		if w := via(c.h, c.path); w.Code != c.code || !strings.Contains(w.Body.String(), c.body) {
			t.Errorf("tunnel %s: got %d %.60q, want %d %q", c.path, w.Code, w.Body, c.code, c.body)
		}
	}
	for range 8 {
		last = via(share, "/v1/auth/login").Code
	}
	if last != 429 {
		t.Errorf("8 sign-ins through the share tunnel: got %d, want 429", last)
	}
}
