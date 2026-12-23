package api_test

// Integration tests against a real Postgres+PostGIS. They use their own database, lensa_test, created
// on the server at DATABASE_URL, so they never touch the seeded POIs. Skipped if it isn't reachable.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"log/slog"
	"maps"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/shingrus/lensa/server/internal/api"
	"github.com/shingrus/lensa/server/internal/auth"
	"github.com/shingrus/lensa/server/internal/db"
	"github.com/shingrus/lensa/server/internal/osm"
)

func setup(t *testing.T) *httptest.Server {
	ts, _ := setupDB(t)
	return ts
}

func setupDB(t *testing.T) (*httptest.Server, *pgxpool.Pool) {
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
	s := &api.Server{DB: pool, Auth: &auth.Service{DB: pool}, AppleAppID: "TEAM.com.example.lensa", POIsPerTile: 5}
	ts := httptest.NewServer(s.Handler())
	s.Auth.PublicURL = ts.URL
	t.Cleanup(ts.Close)
	return ts, pool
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

// A crowded tile shows a limited, fixed pick that both endpoints agree on.
func TestPlacesPerTile(t *testing.T) {
	ts, pool := setupDB(t)
	var crowd []osm.POI
	for i := range 40 {
		crowd = append(crowd, osm.POI{OSMType: "node", OSMID: int64(900000 + i), Kind: "amenity=cafe", Category: "food", Tags: map[string]string{"amenity": "cafe"}, Lat: 10.001 + float64(i)*1e-6, Lon: 10.001})
	}
	load := func(path string) map[int64]bool {
		var r struct{ POIs []api.POI }
		getJSON(t, http.DefaultClient, get(ts.URL+path), &r)
		ids := map[int64]bool{}
		for _, p := range r.POIs {
			ids[p.ID] = true
		}
		return ids
	}
	if _, err := osm.Upsert(context.Background(), pool, crowd); err != nil {
		t.Fatal(err)
	}
	first := load("/api/pois?bbox=10,10,10.01,10.01")
	if len(first) != 5 {
		t.Fatalf("got %d places in one tile, want 5", len(first))
	}
	slices.Reverse(crowd)
	if _, err := osm.Upsert(context.Background(), pool, crowd); err != nil {
		t.Fatal(err)
	}
	if again := load("/api/pois?bbox=10,10,10.01,10.01"); !maps.Equal(first, again) {
		t.Fatalf("pick changed after reseeding: %v then %v", first, again)
	}
	if near := load("/api/pois/nearby?lat=10.001&lon=10.001&radius=500"); !maps.Equal(first, near) {
		t.Fatalf("nearby shows %v, map shows %v", near, first)
	}

	// Whichever place the shuffle left out gets a spot once it is famous.
	name := "Famous"
	var hidden int64
	if err := pool.QueryRow(context.Background(), `SELECT osm_id FROM pois WHERE osm_id >= 900000 ORDER BY tile_rank DESC LIMIT 1`).Scan(&hidden); err != nil {
		t.Fatal(err)
	}
	famous := osm.POI{OSMType: "node", OSMID: hidden, Name: &name, Kind: "tourism=museum", Category: "culture", Tags: map[string]string{"wikipedia": "en:Famous"}, Lat: 10.001, Lon: 10.001}
	if _, err := osm.Upsert(context.Background(), pool, []osm.POI{famous}); err != nil {
		t.Fatal(err)
	}
	var r struct{ POIs []api.POI }
	getJSON(t, http.DefaultClient, get(ts.URL+"/api/pois?bbox=10,10,10.01,10.01"), &r)
	if len(r.POIs) != 5 || r.POIs[0].Name == nil || *r.POIs[0].Name != name {
		t.Fatalf("famous place should come first: %+v", r.POIs)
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

// A failure in a later chunk must not leave the earlier ones behind, or the seed is never retried.
func TestUpsertRollsBack(t *testing.T) {
	_, pool := setupDB(t)
	base := time.Now().UnixNano()
	var pois []osm.POI
	for i := range 501 {
		pois = append(pois, osm.POI{OSMType: "rollback", OSMID: base + int64(i), Kind: "amenity=cafe", Category: "food", Tags: map[string]string{}, Lat: 20, Lon: 20})
	}
	pois[500].Kind = "\x00" // Postgres can't store a NUL, so the second chunk fails
	if _, err := osm.Upsert(context.Background(), pool, pois); err == nil || !strings.Contains(err.Error(), "Unicode") {
		t.Fatal("want the second chunk's error, got", err)
	}
	var n int
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM pois WHERE osm_type = 'rollback' AND osm_id >= $1`, base).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("%d rows left after a failed upsert", n)
	}
}

// Imports running at once must still give every place in a tile its own rank.
func TestConcurrentUpsert(t *testing.T) {
	_, pool := setupDB(t)
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `DELETE FROM pois WHERE osm_type = 'concurrent'`); err != nil {
		t.Fatal(err)
	}
	errs := make(chan error)
	for w := range 8 {
		go func() {
			var pois []osm.POI
			for i := range 20 {
				pois = append(pois, osm.POI{OSMType: "concurrent", OSMID: int64(w*100 + i), Kind: "amenity=cafe", Category: "food", Tags: map[string]string{}, Lat: 30.001, Lon: 30.001})
			}
			_, err := osm.Upsert(ctx, pool, pois)
			errs <- err
		}()
	}
	for range 8 {
		if err := <-errs; err != nil {
			t.Error(err)
		}
	}
	var places, ranks int
	if err := pool.QueryRow(ctx, `SELECT count(*), count(DISTINCT tile_rank) FROM pois WHERE osm_type = 'concurrent'`).Scan(&places, &ranks); err != nil {
		t.Fatal(err)
	}
	if places != 160 || ranks != 160 {
		t.Fatalf("%d places share %d ranks", places, ranks)
	}
}

// An https site without SMTP creates, logs and returns no sign-in link; http stays in dev mode.
func TestSignInOff(t *testing.T) {
	ctx := context.Background()
	_, pool := setupDB(t)
	var logs bytes.Buffer
	old, out, flags := slog.Default(), log.Writer(), log.Flags()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() {
		slog.SetDefault(old)
		log.SetOutput(out) // SetDefault alone leaves these on the buffer
		log.SetFlags(flags)
	})
	email := fmt.Sprintf("off%d@example.com", time.Now().UnixNano())
	tokens := func() (n int) {
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM login_tokens WHERE email = $1`, email).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	svc := &auth.Service{DB: pool, PublicURL: "https://lensa.example"}
	ts := httptest.NewServer((&api.Server{DB: pool, Auth: svc}).Handler())
	defer ts.Close()

	for _, smtpURL := range []string{"", " \t"} {
		svc.SMTPURL = smtpURL
		link, err := svc.RequestLink(ctx, email)
		if link != "" || !errors.Is(err, auth.ErrSignInOff) {
			t.Fatalf("%q: got %q %v", smtpURL, link, err)
		}
		res, err := http.DefaultClient.Do(post(ts.URL+"/api/auth/magic-link", `{"email":"`+email+`"}`))
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != 503 || strings.TrimSpace(string(body)) != `{"error":"sign_in_off"}` {
			t.Fatalf("%q: %d %s", smtpURL, res.StatusCode, body)
		}
	}
	if n := tokens(); n != 0 {
		t.Fatal("login tokens created:", n)
	}
	if strings.Contains(logs.String(), "token=") || strings.Contains(logs.String(), "/auth/verify") {
		t.Fatal("link logged:", logs.String())
	}

	svc.PublicURL, svc.SMTPURL = "http://localhost:3000", ""
	link, err := svc.RequestLink(ctx, email)
	if err != nil || !strings.HasPrefix(link, "http://localhost:3000/auth/verify?token=") {
		t.Fatalf("dev mode: %q %v", link, err)
	}
	if tokens() != 1 || !strings.Contains(logs.String(), link) {
		t.Fatal("dev mode: want one token and the link logged")
	}
}
