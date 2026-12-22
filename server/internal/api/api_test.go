package api_test

// Integration tests against a real Postgres+PostGIS. They use their own database, lensa_test, created
// on the server at DATABASE_URL, so they never touch the seeded POIs. Skipped if it isn't reachable.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/shingrus/lensa/server/internal/api"
	"github.com/shingrus/lensa/server/internal/auth"
	"github.com/shingrus/lensa/server/internal/db"
	"github.com/shingrus/lensa/server/internal/osm"
)

func setup(t *testing.T) *httptest.Server {
	t.Helper()
	ctx := context.Background()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://lensa:lensa@localhost:5432/lensa"
	}
	admin, err := db.Connect(ctx, dsn)
	if err != nil {
		t.Skip("no database:", err)
	}
	defer admin.Close()
	var exists bool
	if err := admin.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'lensa_test')`).Scan(&exists); err != nil {
		t.Fatal(err)
	}
	if !exists {
		if _, err := admin.Exec(ctx, `CREATE DATABASE lensa_test`); err != nil {
			t.Fatal(err)
		}
	}
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/lensa_test"
	pool, err := db.Connect(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile("../../testdata/sample-overpass.json")
	var data struct{ Elements []osm.Element }
	if err := json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	if _, err := osm.Upsert(ctx, pool, osm.Parse(data.Elements)); err != nil {
		t.Fatal(err)
	}
	s := &api.Server{DB: pool, Auth: &auth.Service{DB: pool}, AppleAppID: "TEAM.com.example.lensa"}
	ts := httptest.NewServer(s.Handler())
	s.Auth.PublicURL = ts.URL
	t.Cleanup(ts.Close)
	return ts
}

func getJSON(t *testing.T, c *http.Client, req *http.Request, out any) int {
	t.Helper()
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}

func get(url string) *http.Request { r, _ := http.NewRequest("GET", url, nil); return r }
func post(url, body string) *http.Request {
	r, _ := http.NewRequest("POST", url, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	return r
}

func TestPOIs(t *testing.T) {
	ts := setup(t)
	var near struct{ POIs []api.POI }
	if code := getJSON(t, http.DefaultClient, get(ts.URL+"/api/pois/nearby?lat=51.508&lon=-0.128&radius=500"), &near); code != 200 {
		t.Fatal("status", code)
	}
	if len(near.POIs) == 0 || *near.POIs[0].Name != "Nelson's Column" {
		t.Fatalf("nearest wrong: %+v", near.POIs)
	}
	for i, p := range near.POIs {
		if *p.DistanceM > 500 || (i > 0 && *p.DistanceM < *near.POIs[i-1].DistanceM) || *p.Name == "Some shop" {
			t.Fatalf("bad result %+v", p)
		}
	}
	var box struct{ POIs []api.POI }
	getJSON(t, http.DefaultClient, get(ts.URL+"/api/pois?bbox=-0.14,51.50,-0.11,51.51"), &box)
	if len(box.POIs) != 5 {
		t.Fatalf("bbox got %d POIs, want 5", len(box.POIs))
	}
	if code := getJSON(t, http.DefaultClient, get(ts.URL+"/api/pois?bbox=-1,50,1,52"), nil); code != 400 {
		t.Fatal("large bbox should be rejected, got", code)
	}
	if code := getJSON(t, http.DefaultClient, get(ts.URL+"/api/pois/nearby?lat=x"), nil); code != 400 {
		t.Fatal("bad lat should be 400, got", code)
	}
}

func TestAASA(t *testing.T) {
	ts := setup(t)
	res, _ := http.Get(ts.URL + "/.well-known/apple-app-site-association")
	var v struct {
		Applinks struct {
			Details []struct {
				AppIDs     []string
				Components []map[string]string
			}
		}
	}
	json.NewDecoder(res.Body).Decode(&v)
	if !strings.HasPrefix(res.Header.Get("Content-Type"), "application/json") || v.Applinks.Details[0].Components[0]["/"] != "/auth/verify*" {
		t.Fatalf("bad AASA: %s %+v", res.Header.Get("Content-Type"), v)
	}
}

func requestLink(t *testing.T, ts *httptest.Server, email string) string {
	var r struct{ DevLink string }
	if code := getJSON(t, http.DefaultClient, post(ts.URL+"/api/auth/magic-link", fmt.Sprintf(`{"email":%q}`, email)), &r); code != 200 {
		t.Fatal("magic-link status", code)
	}
	u, _ := url.Parse(r.DevLink)
	return u.Query().Get("token")
}

func TestMagicLinkWeb(t *testing.T) {
	ts := setup(t)
	email := fmt.Sprintf("w%d@example.com", time.Now().UnixNano())
	token := requestLink(t, ts, email)
	if code := getJSON(t, http.DefaultClient, post(ts.URL+"/api/auth/magic-link", fmt.Sprintf(`{"email":%q}`, email)), nil); code != 429 {
		t.Fatal("resend should be throttled, got", code)
	}
	jar, _ := cookiejar.New(nil)
	c := &http.Client{Jar: jar}
	res, err := c.Get(ts.URL + "/auth/verify?token=" + token) // follows redirect to /
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	var me struct{ User auth.User }
	if code := getJSON(t, c, get(ts.URL+"/api/me"), &me); code != 200 || me.User.Email != email {
		t.Fatalf("me: %d %+v", code, me)
	}
	// single use
	if code := getJSON(t, http.DefaultClient, post(ts.URL+"/api/auth/verify", fmt.Sprintf(`{"token":%q}`, token)), nil); code != 400 {
		t.Fatal("reused token should fail, got", code)
	}
}

func TestMagicLinkApp(t *testing.T) {
	ts := setup(t)
	email := fmt.Sprintf("a%d@example.com", time.Now().UnixNano())
	token := requestLink(t, ts, email)
	var v struct{ SessionToken string }
	getJSON(t, http.DefaultClient, post(ts.URL+"/api/auth/verify", fmt.Sprintf(`{"token":%q}`, token)), &v)
	bearer := func(r *http.Request) *http.Request { r.Header.Set("Authorization", "Bearer "+v.SessionToken); return r }
	var me struct{ User auth.User }
	if code := getJSON(t, http.DefaultClient, bearer(get(ts.URL+"/api/me")), &me); code != 200 || me.User.Email != email {
		t.Fatalf("me: %d %+v", code, me)
	}
	getJSON(t, http.DefaultClient, bearer(post(ts.URL+"/api/auth/logout", "")), nil)
	if code := getJSON(t, http.DefaultClient, bearer(get(ts.URL+"/api/me")), nil); code != 401 {
		t.Fatal("after logout want 401, got", code)
	}
	if code := getJSON(t, http.DefaultClient, post(ts.URL+"/api/pois/import", `{}`), nil); code != 401 {
		t.Fatal("import needs auth, got", code)
	}
}
