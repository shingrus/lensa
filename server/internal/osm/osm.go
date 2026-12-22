// Package osm pulls game-worthy POIs from OpenStreetMap via the Overpass API and upserts them.
package osm

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Kinds maps OSM key -> value -> coarse game category.
var Kinds = map[string]map[string]string{
	"tourism":  {"attraction": "landmark", "museum": "culture", "gallery": "culture", "artwork": "culture", "viewpoint": "nature"},
	"historic": {"monument": "landmark", "memorial": "landmark", "castle": "landmark", "ruins": "landmark", "archaeological_site": "landmark"},
	"amenity": {
		"place_of_worship": "landmark", "fountain": "landmark", "library": "culture", "theatre": "culture", "arts_centre": "culture",
		"cinema": "culture", "townhall": "civic", "community_centre": "civic", "marketplace": "food", "pub": "food", "cafe": "food",
	},
	"leisure":  {"park": "nature", "garden": "nature", "nature_reserve": "nature", "stadium": "sport", "sports_centre": "sport"},
	"man_made": {"lighthouse": "landmark", "water_tower": "landmark", "tower": "landmark"},
	"railway":  {"station": "transit"},
}

// keyOrder fixes which tag wins when an element has several (e.g. a museum in a park).
var keyOrder = []string{"tourism", "historic", "amenity", "leisure", "man_made", "railway"}

type BBox struct{ West, South, East, North float64 }

// London is Greater London.
var London = BBox{West: -0.51, South: 51.28, East: 0.34, North: 51.70}

func (b BBox) Area() float64 { return (b.East - b.West) * (b.North - b.South) }

// Around returns a box of +/- radius metres around a point.
func Around(lat, lon, radius float64) BBox {
	dLat := radius / 111320
	dLon := radius / (111320 * math.Cos(lat*math.Pi/180))
	return BBox{West: lon - dLon, South: lat - dLat, East: lon + dLon, North: lat + dLat}
}

type Element struct {
	Type   string                      `json:"type"`
	ID     int64                       `json:"id"`
	Lat    *float64                    `json:"lat"`
	Lon    *float64                    `json:"lon"`
	Center *struct{ Lat, Lon float64 } `json:"center"`
	Tags   map[string]string           `json:"tags"`
}

type POI struct {
	OSMType  string            `json:"osm_type"`
	OSMID    int64             `json:"osm_id"`
	Name     *string           `json:"name"`
	Kind     string            `json:"kind"`
	Category string            `json:"category"`
	Tags     map[string]string `json:"tags"`
	Lat      float64           `json:"lat"`
	Lon      float64           `json:"lon"`
}

func Categorize(tags map[string]string) (kind, category string, ok bool) {
	for _, k := range keyOrder {
		if v, has := tags[k]; has {
			if c, found := Kinds[k][v]; found {
				return k + "=" + v, c, true
			}
		}
	}
	return "", "", false
}

func Query(b BBox) string {
	bb := fmt.Sprintf("%f,%f,%f,%f", b.South, b.West, b.North, b.East)
	var parts []string
	for _, k := range keyOrder {
		vals := make([]string, 0, len(Kinds[k]))
		for v := range Kinds[k] {
			vals = append(vals, v)
		}
		sort.Strings(vals)
		// Named features only; artworks and viewpoints are often unnamed but still interesting (added below).
		parts = append(parts, fmt.Sprintf(`nwr["%s"~"^(%s)$"]["name"](%s);`, k, strings.Join(vals, "|"), bb))
	}
	parts = append(parts, fmt.Sprintf(`node["tourism"~"^(artwork|viewpoint)$"][!"name"](%s);`, bb))
	return "[out:json][timeout:120];(" + strings.Join(parts, "") + ");out center tags;"
}

func Parse(elements []Element) []POI {
	var out []POI
	for _, el := range elements {
		kind, cat, ok := Categorize(el.Tags)
		if !ok {
			continue
		}
		var lat, lon float64
		switch {
		case el.Lat != nil && el.Lon != nil:
			lat, lon = *el.Lat, *el.Lon
		case el.Center != nil:
			lat, lon = el.Center.Lat, el.Center.Lon
		default:
			continue
		}
		p := POI{OSMType: el.Type, OSMID: el.ID, Kind: kind, Category: cat, Tags: el.Tags, Lat: lat, Lon: lon}
		if n, ok := el.Tags["name"]; ok {
			p.Name = &n
		}
		out = append(out, p)
	}
	return out
}

type Client struct {
	URL  string
	HTTP *http.Client
}

func NewClient(overpassURL string) *Client {
	if overpassURL == "" {
		overpassURL = "https://overpass-api.de/api/interpreter"
	}
	return &Client{URL: overpassURL, HTTP: &http.Client{Timeout: 180 * time.Second}}
}

func (c *Client) Fetch(ctx context.Context, b BBox) ([]Element, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, c.URL, strings.NewReader("data="+url.QueryEscape(Query(b))))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("User-Agent", "lensa-prototype")
	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(res.Body, 200))
		return nil, fmt.Errorf("overpass %d: %s", res.StatusCode, body)
	}
	var data struct{ Elements []Element }
	if err := json.NewDecoder(res.Body).Decode(&data); err != nil {
		return nil, err
	}
	return data.Elements, nil
}

// upsertLock is the advisory lock key that makes Upsert calls take turns. Without it, two concurrent
// imports would each rank a tile without seeing the other's places, or deadlock.
const upsertLock int64 = 0x6c656e7362

// Upsert writes POIs in chunks, keyed on (osm_type, osm_id), then re-ranks places within their map tiles.
// It is one transaction: a failed seed leaves nothing behind, so it gets retried.
func Upsert(ctx context.Context, pool *pgxpool.Pool, pois []POI) (int, error) {
	const chunk = 500
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) // does nothing after Commit
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, upsertLock); err != nil {
		return 0, err
	}
	for i := 0; i < len(pois); i += chunk {
		rows, _ := json.Marshal(pois[i:min(i+chunk, len(pois))])
		_, err := tx.Exec(ctx, `
			INSERT INTO pois (osm_type, osm_id, name, kind, category, tags, geom)
			SELECT r.osm_type, r.osm_id, r.name, r.kind, r.category, r.tags,
			       ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326)::geography
			FROM jsonb_to_recordset($1::jsonb) AS r(osm_type text, osm_id bigint, name text, kind text, category text, tags jsonb, lat float8, lon float8)
			ON CONFLICT (osm_type, osm_id) DO UPDATE
			  SET name = EXCLUDED.name, kind = EXCLUDED.kind, category = EXCLUDED.category,
			      tags = EXCLUDED.tags, geom = EXCLUDED.geom, updated_at = now()`, string(rows))
		if err != nil {
			return 0, err
		}
	}
	if _, err := tx.Exec(ctx, `SELECT rank_pois()`); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return len(pois), nil
}

func (c *Client) Import(ctx context.Context, pool *pgxpool.Pool, b BBox) (int, error) {
	els, err := c.Fetch(ctx, b)
	if err != nil {
		return 0, err
	}
	return Upsert(ctx, pool, Parse(els))
}
