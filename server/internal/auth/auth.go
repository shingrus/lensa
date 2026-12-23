// Package auth implements email magic-link sign-in.
// Web clients get an httpOnly cookie; the iOS app gets the same opaque token as a Bearer token.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/smtp"
	"net/textproto"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	CookieName     = "lensa_session"
	LinkTTL        = 15 * time.Minute
	SessionTTL     = 90 * 24 * time.Hour
	ResendCooldown = time.Minute
)

var (
	ErrInvalidEmail = errors.New("invalid_email")
	ErrTooMany      = errors.New("too_many_requests")
	ErrSignInOff    = errors.New("sign_in_off")
	ErrSMTPURL      = errors.New("SMTP_URL is not a valid smtp://user:password@host:port URL (percent-encode special characters in the user and password)")
	errSMTPPort465  = fmt.Errorf("%w: port 465 (implicit TLS) is not supported, use the STARTTLS port, usually 587", ErrSMTPURL)
	emailRE         = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)
)

// sendTimeout bounds one whole mail delivery, dial included. It is below nginx's 60 s proxy timeout,
// so the client still gets our answer. A variable so that tests can shorten it.
var sendTimeout = 20 * time.Second

type User struct {
	ID    int64  `json:"id"`
	Email string `json:"email"`
}

type Service struct {
	DB        *pgxpool.Pool
	PublicURL string // base for links, e.g. https://lensa.example
	SMTPURL   string // smtp://user:pass@host:587; empty: dev mode (link logged and returned) if PublicURL is http, else sign-in off
	MailFrom  string
}

func hash(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }

func newToken() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// SignInOff reports a server without mail whose PublicURL is not plain http: it may be public, so it must
// never hand out a sign-in link, or whoever asks could sign in as anyone. A malformed PublicURL counts too.
func (s *Service) SignInOff() bool {
	return strings.TrimSpace(s.SMTPURL) == "" && !strings.HasPrefix(strings.ToLower(strings.TrimSpace(s.PublicURL)), "http:")
}

// RequestLink creates a single-use login token and emails the link.
// In dev mode (no SMTP) it returns the link instead. With SignInOff it creates nothing and returns ErrSignInOff.
func (s *Service) RequestLink(ctx context.Context, rawEmail string) (devLink string, err error) {
	// First, so that no token or link ever exists.
	if s.SignInOff() {
		return "", ErrSignInOff
	}
	email := strings.ToLower(strings.TrimSpace(rawEmail))
	if len(email) > 254 || !emailRE.MatchString(email) {
		return "", ErrInvalidEmail
	}
	var recent bool
	if err := s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM login_tokens WHERE email = $1 AND created_at > now() - make_interval(secs => $2))`,
		email, ResendCooldown.Seconds()).Scan(&recent); err != nil {
		return "", err
	}
	if recent {
		return "", ErrTooMany
	}
	token := newToken()
	if _, err := s.DB.Exec(ctx, `INSERT INTO login_tokens (token_hash, email, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))`,
		hash(token), email, LinkTTL.Seconds()); err != nil {
		return "", err
	}
	// This path is also the iOS Universal Link path (see apple-app-site-association).
	link := strings.TrimRight(s.PublicURL, "/") + "/auth/verify?token=" + token
	if s.SMTPURL == "" {
		slog.Info("magic link (no SMTP_URL set, not emailed)", "email", email, "link", link)
		return link, nil
	}
	body := fmt.Sprintf("Tap to sign in to Lensa:\r\n\r\n%s\r\n\r\nThe link works once and expires in %d minutes.\r\n", link, int(LinkTTL.Minutes()))
	return "", s.send(email, "Your Lensa sign-in link", body)
}

// ParseSMTPURL checks an SMTP_URL. The error never quotes it, since it carries the password and errors
// are logged: url.Parse's own error holds the whole URL. A path, query or fragment is refused because
// an unencoded /, ? or # in a password ends the host part there, leaving pieces of the password as the host.
func ParseSMTPURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "smtp" || u.Hostname() == "" || u.Opaque != "" ||
		(u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return nil, ErrSMTPURL
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	if err != nil || port == 0 {
		return nil, ErrSMTPURL
	}
	// The client starts in plain text and upgrades with STARTTLS; on 465 the server expects TLS at once.
	if port == 465 {
		return nil, errSMTPPort465
	}
	return u, nil
}

func (s *Service) send(to, subject, body string) error {
	u, err := ParseSMTPURL(s.SMTPURL)
	if err != nil {
		return err
	}
	var a smtp.Auth
	if u.User != nil {
		pass, _ := u.User.Password()
		a = smtp.PlainAuth("", u.User.Username(), pass, u.Hostname())
	}
	from := s.MailFrom
	addr := from
	if i := strings.LastIndex(from, "<"); i >= 0 {
		addr = strings.Trim(from[i:], "<>")
	}
	msg := "From: " + from + "\r\nTo: " + to + "\r\nSubject: " + subject + "\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n" + body
	return sendMail(u.Host, a, addr, to, []byte(msg))
}

// sendMail is smtp.SendMail with a time limit: that one has none, so a server that accepts the
// connection and then says nothing would hang the request for good. It takes no context on purpose:
// the login token is already stored, so a client that goes away must not stop the mail, or the user
// gets none and is refused another for ResendCooldown.
func sendMail(hostPort string, a smtp.Auth, from, to string, msg []byte) error {
	// A line break in an address would let it add SMTP commands.
	if strings.ContainsAny(from, "\r\n") || strings.ContainsAny(to, "\r\n") {
		return errors.New("smtp: a line must not contain CR or LF")
	}
	host, _, err := net.SplitHostPort(hostPort)
	if err != nil {
		return err
	}
	deadline := time.Now().Add(sendTimeout)
	conn, err := (&net.Dialer{Deadline: deadline}).Dial("tcp", hostPort)
	if err != nil {
		return err
	}
	defer conn.Close()
	// One deadline for all reads and writes, TLS included.
	if err := conn.SetDeadline(deadline); err != nil {
		return err
	}

	c, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer c.Close()
	if err := c.Hello("localhost"); err != nil {
		return err
	}
	if ok, _ := c.Extension("STARTTLS"); ok {
		if err := c.StartTLS(&tls.Config{ServerName: host}); err != nil {
			return err
		}
	}
	if a != nil {
		if ok, _ := c.Extension("AUTH"); !ok {
			return errors.New("smtp: server doesn't support AUTH")
		}
		if err := c.Auth(a); err != nil {
			// Only the code of a server's reply: its text could repeat the credentials, and errors are logged.
			var reply *textproto.Error
			if errors.As(err, &reply) {
				return fmt.Errorf("smtp: AUTH failed with code %d", reply.Code)
			}
			// A malformed reply is quoted in the error too.
			var malformed textproto.ProtocolError
			if errors.As(err, &malformed) {
				return errors.New("smtp: AUTH failed with a malformed reply")
			}
			return err
		}
	}
	if err := c.Mail(from); err != nil {
		return err
	}
	if err := c.Rcpt(to); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(msg); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return c.Quit()
}

// Verify consumes a login token and starts a session. Returns ok=false for unknown, used or expired tokens.
func (s *Service) Verify(ctx context.Context, token string) (sessionToken string, user User, ok bool, err error) {
	if token == "" {
		return "", User{}, false, nil
	}
	var email string
	err = s.DB.QueryRow(ctx, `UPDATE login_tokens SET used_at = now()
		WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING email`, hash(token)).Scan(&email)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", User{}, false, nil
	} else if err != nil {
		return "", User{}, false, err
	}
	if err = s.DB.QueryRow(ctx, `INSERT INTO users (email) VALUES ($1)
		ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id, email`, email).Scan(&user.ID, &user.Email); err != nil {
		return "", User{}, false, err
	}
	sessionToken = newToken()
	if _, err = s.DB.Exec(ctx, `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))`,
		hash(sessionToken), user.ID, SessionTTL.Seconds()); err != nil {
		return "", User{}, false, err
	}
	return sessionToken, user, true, nil
}

func tokenFrom(r *http.Request) string {
	if h := r.Header.Get("Authorization"); strings.HasPrefix(h, "Bearer ") {
		return strings.TrimPrefix(h, "Bearer ")
	}
	if c, err := r.Cookie(CookieName); err == nil {
		return c.Value
	}
	return ""
}

// CurrentUser returns the signed-in user, or nil.
func (s *Service) CurrentUser(r *http.Request) (*User, error) {
	t := tokenFrom(r)
	if t == "" {
		return nil, nil
	}
	var u User
	err := s.DB.QueryRow(r.Context(), `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now()`, hash(t)).Scan(&u.ID, &u.Email)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &u, nil
}

func (s *Service) Logout(r *http.Request) error {
	if t := tokenFrom(r); t != "" {
		_, err := s.DB.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, hash(t))
		return err
	}
	return nil
}
