// Package api wires HTTP routes: POI queries, magic-link auth, AASA and the static map page.
package api

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/shingrus/lensa/server/internal/auth"
	"github.com/shingrus/lensa/server/internal/osm"
)

type Server struct {
	DB          *pgxpool.Pool
	Auth        *auth.Service
	OSM         *osm.Client
	AppleAppID  string // <TEAM_ID>.<bundle id>
	POIsPerTile int    // how many places show per zoom-16 map tile
	Static      fs.FS
	Version     string // reported by /health, so a deploy can check which build answers
}

type POI struct {
	ID        int64    `json:"id"`
	Name      *string  `json:"name"`
	Kind      string   `json:"kind"`
	Category  string   `json:"category"`
	Lat       float64  `json:"lat"`
	Lon       float64  `json:"lon"`
	DistanceM *float64 `json:"distance_m,omitempty"`
}

func (s *Server) Handler() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]any{"ok": true, "version": s.Version})
	})
	m.HandleFunc("GET /.well-known/apple-app-site-association", s.aasa)

	m.HandleFunc("POST /api/auth/magic-link", s.magicLink)
	m.HandleFunc("GET /auth/verify", s.verifyWeb)
	m.HandleFunc("POST /api/auth/verify", s.verifyApp)
	m.HandleFunc("POST /api/auth/logout", s.logout)
	m.HandleFunc("GET /api/me", s.requireUser(s.me))

	m.HandleFunc("GET /api/pois/nearby", s.nearby)
	m.HandleFunc("GET /api/pois", s.inBBox)
	m.HandleFunc("POST /api/pois/import", s.requireUser(s.importPOIs))

	if s.Static != nil {
		m.Handle("GET /", staticFiles(s.Static))
	}
	return m
}

// staticFiles serves the map page. Embedded files have no modification time, so a content hash is the
// only validator: browsers revalidate every load, see a deploy at once and get 304 for unchanged files.
func staticFiles(files fs.FS) http.Handler {
	etags := map[string]string{} // by URL path
	entries, _ := fs.ReadDir(files, ".")
	for _, e := range entries {
		b, err := fs.ReadFile(files, e.Name())
		if err != nil {
			continue
		}
		p := "/" + e.Name()
		if p == "/index.html" {
			p = "/"
		}
		etags[p] = fmt.Sprintf(`"%x"`, sha256.Sum256(b))
	}
	next := http.FileServerFS(files)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if tag, ok := etags[r.URL.Path]; ok {
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("ETag", tag)
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func errJSON(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

func serverError(w http.ResponseWriter, err error) {
	slog.Error("request failed", "err", err)
	errJSON(w, 500, "internal")
}

type ctxKey struct{}

func (s *Server) requireUser(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := s.Auth.CurrentUser(r)
		if err != nil {
			serverError(w, err)
			return
		}
		if u == nil {
			errJSON(w, 401, "unauthorized")
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, u)))
	}
}

func userFrom(r *http.Request) *auth.User { u, _ := r.Context().Value(ctxKey{}).(*auth.User); return u }

// --- iOS Universal Links ---

func (s *Server) aasa(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, map[string]any{
		"applinks": map[string]any{
			"details": []any{map[string]any{
				"appIDs":     []string{s.AppleAppID},
				"components": []any{map[string]string{"/": "/auth/verify*", "comment": "magic-link sign in"}},
			}},
		},
		"webcredentials": map[string]any{"apps": []string{s.AppleAppID}},
	})
}

// --- auth ---

func (s *Server) magicLink(w http.ResponseWriter, r *http.Request) {
	var body struct{ Email string }
	json.NewDecoder(r.Body).Decode(&body)
	link, err := s.Auth.RequestLink(r.Context(), body.Email)
	switch {
	case errors.Is(err, auth.ErrInvalidEmail):
		errJSON(w, 400, err.Error())
	case errors.Is(err, auth.ErrTooMany):
		errJSON(w, 429, err.Error())
	case errors.Is(err, auth.ErrSignInOff):
		errJSON(w, 503, err.Error())
	case err != nil:
		serverError(w, err)
	case link != "":
		writeJSON(w, 200, map[string]any{"ok": true, "devLink": link})
	default:
		writeJSON(w, 200, map[string]any{"ok": true})
	}
}

// Browser lands here from the email (and as the Universal Link fallback when the app isn't installed).
func (s *Server) verifyWeb(w http.ResponseWriter, r *http.Request) {
	token, _, ok, err := s.Auth.Verify(r.Context(), r.URL.Query().Get("token"))
	if err != nil {
		serverError(w, err)
		return
	}
	if !ok {
		http.Redirect(w, r, "/?login=expired", http.StatusFound)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: auth.CookieName, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode,
		Secure: strings.HasPrefix(s.Auth.PublicURL, "https://"), MaxAge: int(auth.SessionTTL.Seconds()),
	})
	http.Redirect(w, r, "/", http.StatusFound)
}

// The iOS app posts the token from the Universal Link and keeps the returned session token.
func (s *Server) verifyApp(w http.ResponseWriter, r *http.Request) {
	var body struct{ Token string }
	json.NewDecoder(r.Body).Decode(&body)
	token, user, ok, err := s.Auth.Verify(r.Context(), body.Token)
	if err != nil {
		serverError(w, err)
		return
	}
	if !ok {
		errJSON(w, 400, "invalid_or_expired")
		return
	}
	writeJSON(w, 200, map[string]any{"sessionToken": token, "user": user})
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if err := s.Auth.Logout(r); err != nil {
		serverError(w, err)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: auth.CookieName, Value: "", Path: "/", MaxAge: -1})
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, map[string]any{"user": userFrom(r)})
}

// --- POIs ---

func floatParam(r *http.Request, name string) (float64, bool) {
	v, err := strconv.ParseFloat(r.URL.Query().Get(name), 64)
	return v, err == nil && !math.IsNaN(v) && !math.IsInf(v, 0)
}

func (s *Server) queryPOIs(ctx context.Context, sql string, args ...any) ([]POI, error) {
	rows, err := s.DB.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []POI{}
	for rows.Next() {
		var p POI
		dest := []any{&p.ID, &p.Name, &p.Kind, &p.Category, &p.Lat, &p.Lon}
		if len(rows.FieldDescriptions()) == 7 {
			dest = append(dest, &p.DistanceM)
		}
		if err := rows.Scan(dest...); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

const poiCols = `id, name, kind, category, ST_Y(geom::geometry), ST_X(geom::geometry)`

// GET /api/pois/nearby?lat=&lon=&radius= — within radius metres (max 5000), nearest first.
// Uses the GiST index on geom: ST_DWithin narrows by bounding box, <-> orders by distance.
func (s *Server) nearby(w http.ResponseWriter, r *http.Request) {
	lat, ok1 := floatParam(r, "lat")
	lon, ok2 := floatParam(r, "lon")
	if !ok1 || !ok2 || math.Abs(lat) > 90 || math.Abs(lon) > 180 {
		errJSON(w, 400, "lat_lon_required")
		return
	}
	radius, ok := floatParam(r, "radius")
	if !ok || radius <= 0 {
		radius = 1000
	}
	radius = math.Min(radius, 5000)
	pois, err := s.queryPOIs(r.Context(), `
		SELECT `+poiCols+`, round(ST_Distance(geom, pt)::numeric, 1)::float8
		FROM pois, (SELECT ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography AS pt) p
		WHERE ST_DWithin(geom, pt, $3) AND tile_rank <= $4
		ORDER BY geom <-> pt LIMIT 500`, lat, lon, radius, s.POIsPerTile)
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"pois": pois})
}

// GET /api/pois?bbox=west,south,east,north — places in the map viewport. If there are too many, every tile loses some.
func (s *Server) inBBox(w http.ResponseWriter, r *http.Request) {
	parts := strings.Split(r.URL.Query().Get("bbox"), ",")
	if len(parts) != 4 {
		errJSON(w, 400, "bbox_required")
		return
	}
	var b [4]float64
	for i, p := range parts {
		v, err := strconv.ParseFloat(p, 64)
		if err != nil {
			errJSON(w, 400, "bbox_required")
			return
		}
		b[i] = v
	}
	if (b[2]-b[0])*(b[3]-b[1]) > 0.25 {
		errJSON(w, 400, "bbox_too_large")
		return
	}
	pois, err := s.queryPOIs(r.Context(), `
		SELECT `+poiCols+` FROM pois
		WHERE geom && ST_MakeEnvelope($1, $2, $3, $4, 4326)::geography AND tile_rank <= $5
		ORDER BY tile_rank, id LIMIT 2000`, b[0], b[1], b[2], b[3], s.POIsPerTile)
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"pois": pois})
}

// POST /api/pois/import {west,south,east,north} — signed-in users pull OSM POIs for a small area.
func (s *Server) importPOIs(w http.ResponseWriter, r *http.Request) {
	var b osm.BBox
	if err := json.NewDecoder(r.Body).Decode(&struct {
		West, South, East, North *float64
	}{&b.West, &b.South, &b.East, &b.North}); err != nil || b.East <= b.West || b.North <= b.South {
		errJSON(w, 400, "bbox_required")
		return
	}
	if b.Area() > 0.01 {
		errJSON(w, 400, "bbox_too_large")
		return
	}
	n, err := s.OSM.Import(r.Context(), s.DB, b)
	if err != nil {
		slog.Error("osm import", "err", err)
		errJSON(w, 502, "overpass_failed")
		return
	}
	writeJSON(w, 200, map[string]int{"imported": n})
}
