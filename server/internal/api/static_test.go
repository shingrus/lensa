package api_test

// No database needed: /health and the static files never touch it.

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/shingrus/lensa/server/internal/api"
	"github.com/shingrus/lensa/server/web"
)

func serveStatic(path, ifNoneMatch string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", path, nil)
	if ifNoneMatch != "" {
		r.Header.Set("If-None-Match", ifNoneMatch)
	}
	w := httptest.NewRecorder()
	(&api.Server{Static: web.Files, Version: "v1.2.3"}).Handler().ServeHTTP(w, r)
	return w
}

func TestHealthVersion(t *testing.T) {
	if got := serveStatic("/health", "").Body.String(); got != `{"ok":true,"version":"v1.2.3"}`+"\n" {
		t.Fatal(got)
	}
}

func TestStaticCaching(t *testing.T) {
	seen := map[string]bool{}
	for _, path := range []string{"/", "/app.js", "/game.js", "/play.js", "/monster.js", "/tower.js", "/app.css", "/style.json"} {
		res := serveStatic(path, "")
		tag := res.Header().Get("ETag")
		if res.Code != 200 || res.Header().Get("Cache-Control") != "no-cache" || len(tag) < 3 || tag[0] != '"' || seen[tag] {
			t.Fatalf("%s: %d %v", path, res.Code, res.Header())
		}
		seen[tag] = true
		// Proxies that compress weaken the ETag, and browsers send that form back.
		for _, sent := range []string{tag, "W/" + tag} {
			if res := serveStatic(path, sent); res.Code != http.StatusNotModified || res.Body.Len() != 0 || res.Header().Get("ETag") != tag {
				t.Fatalf("%s with %s: %d %v", path, sent, res.Code, res.Header())
			}
		}
		if res := serveStatic(path, `"old"`); res.Code != 200 {
			t.Fatalf("%s with a stale tag: %d", path, res.Code)
		}
	}
	if res := serveStatic("/nope.js", ""); res.Code != 404 || res.Header().Get("ETag") != "" {
		t.Fatalf("404: %d %v", res.Code, res.Header())
	}
}
