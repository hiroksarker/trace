package notify

import (
	"crypto/tls"
	"fmt"
	"mime"
	"net"
	"net/smtp"
	"net/url"
	"strings"
	"time"
)

// EmailRetries are the waits before each new try of an email that did not go
// out. After the last one it is marked failed, and the inbox still has it.
var EmailRetries = []time.Duration{
	time.Minute, 5 * time.Minute, 30 * time.Minute, 2 * time.Hour, 6 * time.Hour, 24 * time.Hour,
}

// RetryAfter is how long to wait after the given failed attempt (1 for the
// first), and false once there are no tries left.
func RetryAfter(attempt int) (time.Duration, bool) {
	if attempt < 1 || attempt > len(EmailRetries) {
		return 0, false
	}
	return EmailRetries[attempt-1], true
}

// Mailer sends email through the server in SMTP_URL, such as
// smtp://user:password@smtp.example.com:587 (STARTTLS when offered) or
// smtps://...:465 (TLS from the start).
type Mailer struct {
	addr, host, from string
	auth             smtp.Auth
	implicitTLS      bool
}

// NewMailer reads SMTP_URL and SMTP_FROM; it returns nil when email is not set up.
func NewMailer(rawURL, from string) (*Mailer, error) {
	if rawURL == "" {
		return nil, nil
	}
	u, err := url.Parse(rawURL)
	if err != nil || (u.Scheme != "smtp" && u.Scheme != "smtps") || u.Hostname() == "" {
		return nil, fmt.Errorf("SMTP_URL must look like smtp://user:password@host:587")
	}
	port := u.Port()
	if port == "" {
		port = map[string]string{"smtp": "587", "smtps": "465"}[u.Scheme]
	}
	m := &Mailer{addr: net.JoinHostPort(u.Hostname(), port), host: u.Hostname(), from: from, implicitTLS: u.Scheme == "smtps"}
	if u.User != nil {
		pw, _ := u.User.Password()
		m.auth = smtp.PlainAuth("", u.User.Username(), pw, u.Hostname())
		if m.from == "" && strings.Contains(u.User.Username(), "@") {
			m.from = u.User.Username()
		}
	}
	if m.from == "" {
		return nil, fmt.Errorf("set SMTP_FROM to the address Trace sends from")
	}
	return m, nil
}

// Message builds a plain-text email.
func Message(from, to, subject, body string) []byte {
	var b strings.Builder
	fmt.Fprintf(&b, "From: Trace <%s>\r\n", from)
	fmt.Fprintf(&b, "To: %s\r\n", to)
	fmt.Fprintf(&b, "Subject: %s\r\n", mime.QEncoding.Encode("utf-8", subject))
	fmt.Fprintf(&b, "Date: %s\r\n", time.Now().UTC().Format(time.RFC1123Z))
	b.WriteString("MIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n")
	b.WriteString(strings.ReplaceAll(body, "\n", "\r\n"))
	return []byte(b.String())
}

// Send delivers one email, giving up after timeout.
func (m *Mailer) Send(to, subject, body string, timeout time.Duration) error {
	if strings.ContainsAny(to, "\r\n") {
		return fmt.Errorf("bad address")
	}
	conn, err := net.DialTimeout("tcp", m.addr, timeout)
	if err != nil {
		return err
	}
	_ = conn.SetDeadline(time.Now().Add(timeout))
	if m.implicitTLS {
		conn = tls.Client(conn, &tls.Config{ServerName: m.host})
	}
	c, err := smtp.NewClient(conn, m.host)
	if err != nil {
		conn.Close()
		return err
	}
	defer c.Close()
	if ok, _ := c.Extension("STARTTLS"); ok && !m.implicitTLS {
		if err := c.StartTLS(&tls.Config{ServerName: m.host}); err != nil {
			return err
		}
	}
	if m.auth != nil {
		if err := c.Auth(m.auth); err != nil {
			return err
		}
	}
	if err := c.Mail(m.from); err != nil {
		return err
	}
	if err := c.Rcpt(to); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(Message(m.from, to, subject, body)); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return c.Quit()
}
