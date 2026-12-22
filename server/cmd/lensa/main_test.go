package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/shingrus/lensa/server/internal/auth"
)

func TestVersionFlag(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "lensa")
	if out, err := exec.Command("go", "build", "-ldflags", "-X main.version=v9.8.7", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	for _, flag := range []string{"-version", "--version"} {
		cmd := exec.Command(bin, flag)
		cmd.Dir = dir
		cmd.Env = []string{"DATABASE_URL=nonsense", "POIS_PER_TILE=nonsense"}
		var stderr strings.Builder
		cmd.Stderr = &stderr
		out, err := cmd.Output()
		if err != nil || string(out) != "v9.8.7\n" || stderr.Len() != 0 {
			t.Fatalf("%s: %q %q %v", flag, out, stderr.String(), err)
		}
	}
}

func TestCheckMail(t *testing.T) {
	for _, c := range []struct {
		publicURL, smtpURL string
		ok                 bool
	}{
		{"https://lensa.example", "", false},
		{"HTTPS://lensa.example", "", false},
		{"https://lensa.example", "  \t", false},
		{"https://lensa.example", "smtp://mail.example:587", true},
		{"http://localhost:3000", "", true},
	} {
		if err := checkMail(c.publicURL, c.smtpURL); (err == nil) != c.ok {
			t.Errorf("checkMail(%q, %q) = %v", c.publicURL, c.smtpURL, err)
		}
	}
}

// The refusal comes before the database: this DSN would fail with a different error.
func TestServeRefusesWithoutSMTP(t *testing.T) {
	t.Setenv("PUBLIC_URL", "https://lensa.example")
	t.Setenv("SMTP_URL", "")
	t.Setenv("DATABASE_URL", "nonsense")
	if err := serve(context.Background()); err == nil || !strings.Contains(err.Error(), "SMTP_URL") {
		t.Fatal(err)
	}
}

func TestListenAddr(t *testing.T) {
	t.Setenv("PORT", "")
	t.Setenv("LISTEN", "")
	if a := listenAddr(); a != ":3000" {
		t.Fatal(a)
	}
	t.Setenv("PORT", "4000")
	if a := listenAddr(); a != ":4000" {
		t.Fatal(a)
	}
	t.Setenv("LISTEN", "127.0.0.1:8080")
	if a := listenAddr(); a != "127.0.0.1:8080" {
		t.Fatal(a)
	}
}

func TestShutdownWaitsForRequests(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	started, release := make(chan struct{}), make(chan struct{})
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-release
		io.WriteString(w, "done")
	})}
	ctx, cancel := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() { served <- serveUntil(ctx, srv, ln) }()
	body := make(chan string, 1)
	go func() {
		res, err := http.Get("http://" + ln.Addr().String())
		if err != nil {
			body <- err.Error()
			return
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		body <- string(b)
	}()
	<-started
	cancel()
	select {
	case err := <-served:
		t.Fatal("returned with a request in flight:", err)
	case <-time.After(200 * time.Millisecond):
	}
	close(release)
	if got := <-body; got != "done" {
		t.Fatal(got)
	}
	if err := <-served; err != nil {
		t.Fatal(err)
	}
}

func TestServeFailureReturns(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ln.Close()
	served := make(chan error, 1)
	go func() { served <- serveUntil(context.Background(), &http.Server{}, ln) }()
	select {
	case err := <-served:
		if err == nil {
			t.Fatal("want an error")
		}
	case <-time.After(time.Second):
		t.Fatal("did not return")
	}
}

func TestServeRefusesBadSMTPURL(t *testing.T) {
	t.Setenv("PUBLIC_URL", "https://lensa.example.com")
	t.Setenv("SMTP_URL", "smtp://user:s3cretPW%zz@mail.example.com:587")
	// Nothing listens here: reaching the database would give a different error.
	t.Setenv("DATABASE_URL", "postgres://lensa:lensa@127.0.0.1:1/lensa")
	err := serve(context.Background())
	if !errors.Is(err, auth.ErrSMTPURL) || strings.Contains(err.Error(), "s3cretPW") {
		t.Fatalf("got %v", err)
	}
}
