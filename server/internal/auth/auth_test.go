package auth

import (
	"bufio"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
	"time"
)

const secret = "s3cretPW"

// URLs that url.Parse rejects, or that would send pieces of the password on as the host or port.
var badSMTPURLs = []string{
	"smtp://user:" + secret + "%zz@mail.example.com:587",
	"smtp://user:" + secret + " x@mail.example.com:587",
	"smtp://user:" + secret + "/x@mail.example.com:587",
	"smtp://user:12#" + secret + "@mail.example.com:587",
	"smtp://user:12?" + secret + "@mail.example.com:587",
	"smtp://user:" + secret + "@mail.example.com",
	"smtp://user:" + secret + "@:587",
	"smtp://user:" + secret + "@mail.example.com:0",
	"smtp://user:" + secret + "@mail.example.com:99999",
	"smtps://user:" + secret + "@mail.example.com:465",
	"user:" + secret + "@mail.example.com:587",
	"://" + secret,
}

func TestParseSMTPURL(t *testing.T) {
	for _, good := range []string{
		"smtp://mail.example.com:587",
		"smtp://user%40example.com:p%2F%23%3F@mail.example.com:587/",
		"smtp://user:pw@[2001:db8::1]:25",
	} {
		if _, err := ParseSMTPURL(good); err != nil {
			t.Errorf("%s: %v", good, err)
		}
	}
	for i, bad := range badSMTPURLs {
		if _, err := ParseSMTPURL(bad); err != ErrSMTPURL {
			t.Errorf("case %d: got %v, want ErrSMTPURL", i, err)
		}
	}
}

func TestSendErrorHidesPassword(t *testing.T) {
	for i, bad := range badSMTPURLs {
		err := (&Service{SMTPURL: bad}).send("a@example.com", "s", "b")
		if err == nil || strings.Contains(err.Error(), secret) {
			t.Errorf("case %d: error is missing or holds the password", i)
		}
	}
}

func TestPort465Rejected(t *testing.T) {
	for _, raw := range []string{
		"smtp://user:" + secret + "@mail.example.com:465",
		"smtp://mail.example.com:0465/",
	} {
		_, err := ParseSMTPURL(raw)
		if !errors.Is(err, ErrSMTPURL) || !strings.Contains(err.Error(), "587") {
			t.Fatalf("got %v, want ErrSMTPURL naming port 587", err)
		}
		if strings.Contains(err.Error(), secret) || strings.Contains(err.Error(), "mail.example.com") {
			t.Fatal("error quotes the URL")
		}
	}
}

// listen serves one connection on a local port with handle and returns the address.
func listen(t *testing.T, handle func(net.Conn)) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		conn, err := l.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(10 * time.Second))
		handle(conn)
	}()
	t.Cleanup(func() { l.Close(); <-done })
	return l.Addr().String()
}

// silent accepts and says nothing until the client hangs up.
func silent(conn net.Conn) { io.Copy(io.Discard, conn) }

func setSendTimeout(t *testing.T, d time.Duration) {
	old := sendTimeout
	sendTimeout = d
	t.Cleanup(func() { sendTimeout = old })
}

func TestSendTimesOutOnSilentServer(t *testing.T) {
	setSendTimeout(t, 200*time.Millisecond)
	s := &Service{SMTPURL: "smtp://user:" + secret + "@" + listen(t, silent)}
	start := time.Now()
	err := s.send("a@example.com", "s", "b")
	var timeout net.Error
	if !errors.As(err, &timeout) || !timeout.Timeout() {
		t.Fatalf("got %v, want a timeout", err)
	}
	if d := time.Since(start); d > 5*time.Second {
		t.Errorf("took %v", d)
	}
}

// fakeSMTP answers like a server without STARTTLS. extension is the second EHLO line, authReply
// answers AUTH, and every line the client sends goes to got, which is closed at the end.
func fakeSMTP(t *testing.T, extension, authReply string) (addr string, got chan string) {
	got = make(chan string, 100)
	addr = listen(t, func(conn net.Conn) {
		defer close(got)
		reply := func(s string) { io.WriteString(conn, s+"\r\n") }
		reply("220 fake")
		data := false
		for r := bufio.NewScanner(conn); r.Scan(); {
			line := r.Text()
			got <- line
			switch verb, _, _ := strings.Cut(line, " "); {
			case data:
				if line == "." {
					data = false
					reply("250 queued")
				}
			case verb == "EHLO":
				reply("250-fake\r\n250 " + extension)
			case verb == "AUTH":
				reply(authReply)
			case verb == "DATA":
				data = true
				reply("354 go on")
			case verb == "QUIT":
				reply("221 bye")
				return
			default:
				reply("250 ok")
			}
		}
	})
	return addr, got
}

func lines(got chan string) string {
	var all []string
	for l := range got {
		all = append(all, l)
	}
	return strings.Join(all, "\n")
}

func TestSendDeliversMessage(t *testing.T) {
	addr, got := fakeSMTP(t, "AUTH PLAIN", "235 ok")
	// PlainAuth allows an unencrypted connection to 127.0.0.1 only.
	s := &Service{SMTPURL: "smtp://user:" + secret + "@" + addr, MailFrom: "Lensa <login@example.com>"}
	if err := s.send("a@example.com", "Hello", "the body\r\n"); err != nil {
		t.Fatal(err)
	}
	want := []string{"EHLO localhost", "AUTH PLAIN ", "MAIL FROM:<login@example.com>", "RCPT TO:<a@example.com>",
		"DATA", "From: Lensa <login@example.com>", "To: a@example.com", "Subject: Hello",
		"Content-Type: text/plain; charset=utf-8", "", "the body", ".", "QUIT"}
	all := strings.Split(lines(got), "\n")
	if len(all) != len(want) {
		t.Fatalf("got %d lines: %q", len(all), all)
	}
	for i := range want {
		if !strings.HasPrefix(all[i], want[i]) || (want[i] == "" && all[i] != "") {
			t.Errorf("line %d: got %q, want %q", i, all[i], want[i])
		}
	}
}

func TestSendAuthErrors(t *testing.T) {
	for _, c := range []struct{ extension, authReply, want string }{
		{"SIZE 1000", "235 ok", "doesn't support AUTH"},
		{"AUTH PLAIN", "535 no, " + secret, "code 535"},
		{"AUTH PLAIN", "garbage " + secret, "malformed reply"},
	} {
		addr, got := fakeSMTP(t, c.extension, c.authReply)
		s := &Service{SMTPURL: "smtp://user:" + secret + "@" + addr}
		err := s.send("a@example.com", "s", "b")
		if err == nil || !strings.Contains(err.Error(), c.want) || strings.Contains(err.Error(), secret) {
			t.Errorf("got %v, want %q without the password", err, c.want)
		}
		if strings.Contains(lines(got), "MAIL FROM") {
			t.Error("mail was sent without authentication")
		}
	}
}

func TestSignInOff(t *testing.T) {
	for _, c := range []struct {
		publicURL, smtpURL string
		off                bool
	}{
		{"https://lensa.example", "", true},
		{"HTTPS://lensa.example", "", true},
		{" \thttps://lensa.example ", "", true},
		{"https://lensa.example", "  \t\n", true},
		{"https://lensa.example", "smtp://mail.example:587", false},
		{"http://localhost:3000", "", false},
		{" HTTP://localhost:3000 ", "", false},
		{"lensa.example", "", true},
		{"//lensa.example", "", true},
		{"https//x", "", true},
		{`"https://lensa.example"`, "", true},
		{`"http://localhost:3000"`, "", true},
		{"  \t", "", true},
		{"", "", true},
		{"lensa.example", "smtp://mail.example:587", false},
	} {
		if off := (&Service{PublicURL: c.publicURL, SMTPURL: c.smtpURL}).SignInOff(); off != c.off {
			t.Errorf("SignInOff(%q, %q) = %v", c.publicURL, c.smtpURL, off)
		}
	}
}

func TestSendRejectsLineBreaks(t *testing.T) {
	s := &Service{SMTPURL: "smtp://127.0.0.1:1"}
	err := s.send("a@example.com\r\nRCPT TO:<b@example.com>", "s", "b")
	if err == nil || !strings.Contains(err.Error(), "CR or LF") {
		t.Errorf("got %v", err)
	}
}
