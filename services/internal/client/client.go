// Package client talks to the Trace API and ingest service. The `trace` CLI
// and its MCP server both use it.
package client

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Config says where Trace is and who is calling.
type Config struct {
	URL       string `json:"url"`                 // API base, such as https://trace.example.com
	IngestURL string `json:"ingestUrl,omitempty"` // CI upload service; defaults to URL with port 3001
	Token     string `json:"token"`
	Workspace string `json:"workspace,omitempty"`
}

// ConfigPath is ~/.config/trace/config.json (or the OS equivalent).
func ConfigPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "trace", "config.json"), nil
}

// LoadConfig reads the config file, then lets TRACE_URL, TRACE_INGEST_URL,
// TRACE_TOKEN and TRACE_WORKSPACE override it.
func LoadConfig() (Config, error) {
	var c Config
	if path, err := ConfigPath(); err == nil {
		if b, err := os.ReadFile(path); err == nil {
			if err := json.Unmarshal(b, &c); err != nil {
				return c, fmt.Errorf("%s: %w", path, err)
			}
		}
	}
	for env, field := range map[string]*string{
		"TRACE_URL": &c.URL, "TRACE_INGEST_URL": &c.IngestURL, "TRACE_TOKEN": &c.Token, "TRACE_WORKSPACE": &c.Workspace,
	} {
		if v := os.Getenv(env); v != "" {
			*field = v
		}
	}
	if c.URL == "" {
		c.URL = "http://localhost:3000"
	}
	return c, nil
}

// SaveConfig writes the config file readable only by the current user.
func SaveConfig(c Config) (string, error) {
	path, err := ConfigPath()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return "", err
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	return path, os.WriteFile(path, b, 0o600)
}

// Client calls the API with the configured token and workspace.
type Client struct {
	Config
	HTTP *http.Client
}

func New(c Config) *Client {
	return &Client{Config: c, HTTP: &http.Client{Timeout: 60 * time.Second}}
}

// APIError is a non-2xx answer, with the API's message.
type APIError struct {
	Status  int
	Message string
}

func (e *APIError) Error() string { return fmt.Sprintf("%d: %s", e.Status, e.Message) }

// Call sends a JSON request to /v1<path> and decodes the JSON answer.
func (c *Client) Call(ctx context.Context, method, path string, body any) (any, error) {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(c.URL, "/")+"/v1"+path, rd)
	if err != nil {
		return nil, err
	}
	req.Header.Set("content-type", "application/json")
	return c.send(req)
}

// Report is one JUnit XML file of a run.
type Report struct {
	Name string
	Body io.Reader
}

// UploadJUnit posts the JUnit XML reports of one run to the ingest service: one as it is, several as a form of files.
func (c *Client) UploadJUnit(ctx context.Context, projectKey string, q url.Values, reports ...Report) (any, error) {
	base := c.IngestURL
	if base == "" {
		u, err := url.Parse(c.URL)
		if err != nil {
			return nil, err
		}
		u.Host = u.Hostname() + ":3001"
		base = u.String()
	}
	u := strings.TrimRight(base, "/") + "/v1/projects/" + url.PathEscape(projectKey) + "/junit"
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	if len(reports) == 0 {
		return nil, fmt.Errorf("no report to upload")
	}
	body, kind := reports[0].Body, "application/xml"
	if len(reports) > 1 {
		var buf bytes.Buffer
		form := multipart.NewWriter(&buf)
		for _, r := range reports {
			part, err := form.CreateFormFile("report", r.Name)
			if err != nil {
				return nil, err
			}
			if _, err := io.Copy(part, r.Body); err != nil {
				return nil, err
			}
		}
		if err := form.Close(); err != nil {
			return nil, err
		}
		body, kind = &buf, form.FormDataContentType()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("content-type", kind)
	return c.send(req)
}

func (c *Client) send(req *http.Request) (any, error) {
	if c.Token == "" {
		return nil, fmt.Errorf("no token: run `trace login --token <token>` or set TRACE_TOKEN")
	}
	req.Header.Set("authorization", "Bearer "+c.Token)
	if c.Workspace != "" {
		req.Header.Set("x-trace-workspace", c.Workspace)
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if err != nil {
		return nil, err
	}
	var out any
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &out); err != nil {
			out = string(raw)
		}
	}
	if res.StatusCode >= 300 {
		return nil, &APIError{Status: res.StatusCode, Message: message(out, res.Status)}
	}
	return out, nil
}

func message(body any, fallback string) string {
	m, ok := body.(map[string]any)
	if !ok {
		return fallback
	}
	switch v := m["message"].(type) {
	case string:
		return v
	case []any:
		parts := make([]string, len(v))
		for i, p := range v {
			parts[i] = fmt.Sprint(p)
		}
		return strings.Join(parts, "; ")
	}
	return fallback
}

// ImportCSV sends a Jira or TestRail CSV export to the project importer.
func (c *Client) ImportCSV(ctx context.Context, projectKey, source string, csv io.Reader, dryRun bool) (any, error) {
	u := strings.TrimRight(c.URL, "/") + "/v1/projects/" + url.PathEscape(projectKey) + "/import/" + url.PathEscape(source) +
		"?dryRun=" + fmt.Sprint(dryRun)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, csv)
	if err != nil {
		return nil, err
	}
	req.Header.Set("content-type", "text/csv")
	return c.send(req)
}
