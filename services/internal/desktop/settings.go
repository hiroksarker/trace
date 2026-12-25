package desktop

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
)

// settings are made once, on the first start, and kept in settings.json. The passwords and the key
// can't be recreated: without them the database can't be opened, or its saved keys read.
type settings struct {
	WebPort          int    `json:"webPort"`
	IngestPort       int    `json:"ingestPort"`
	DatabasePassword string `json:"databasePassword"`
	MQTTPassword     string `json:"mqttPassword"`
	SecretKey        string `json:"secretKey"`
	HooksTunnel      bool   `json:"hooksTunnel,omitempty"`
	// Env adds settings from docs/CONFIGURATION.md, such as SMTP_URL.
	Env map[string]string `json:"env,omitempty"`
}

func loadSettings(dir string) (settings, error) {
	file := filepath.Join(dir, "settings.json")
	var s settings
	raw, err := os.ReadFile(file)
	if err == nil {
		if err := json.Unmarshal(raw, &s); err != nil {
			return s, fmt.Errorf("%s can't be read: %w", file, err)
		}
		if s.WebPort == 0 || s.IngestPort == 0 || s.DatabasePassword == "" || len(s.MQTTPassword) < 16 {
			return s, fmt.Errorf("%s is missing some settings; put back a copy of it", file)
		}
		return s, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return s, err
	}
	if _, err := os.Stat(filepath.Join(dir, "database")); err == nil {
		return s, fmt.Errorf("%s is gone but the database is there; put back a copy of it, the database can't be opened without it", file)
	}
	s = settings{DatabasePassword: secret(), MQTTPassword: secret(), SecretKey: secret()}
	// Not 8080 and 3001, which Trace in Docker uses: both can run on one computer.
	if s.WebPort, err = freePort(8420); err != nil {
		return s, err
	}
	if s.IngestPort, err = freePort(s.WebPort + 1); err != nil {
		return s, err
	}
	return s, s.save(dir)
}

func (s settings) save(dir string) error {
	file := filepath.Join(dir, "settings.json")
	raw, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(file+".new", append(raw, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(file+".new", file)
}

func secret() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// freePort is the first free port from start on.
func freePort(start int) (int, error) {
	for p := start; p < start+100; p++ {
		l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p))
		if err != nil {
			continue
		}
		l.Close()
		return p, nil
	}
	return 0, errors.New("no free port on this computer")
}
