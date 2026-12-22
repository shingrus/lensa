package osm

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
)

var csvHeader = []string{"osm_type", "osm_id", "name", "kind", "category", "lat", "lon", "tags"}

// Dedupe keeps the first POI per (osm_type, osm_id). A park crossing a tile border is returned by both tiles.
func Dedupe(pois []POI) []POI {
	type key struct {
		t  string
		id int64
	}
	seen := make(map[key]bool, len(pois))
	out := make([]POI, 0, len(pois))
	for _, p := range pois {
		k := key{p.OSMType, p.OSMID}
		if !seen[k] {
			seen[k] = true
			out = append(out, p)
		}
	}
	return out
}

// SaveCSV writes a snapshot of POIs. It replaces path only once the whole file is written.
func SaveCSV(path string, pois []POI) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".pois-*.csv")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name()) // no-op after the rename
	defer f.Close()

	w := csv.NewWriter(f)
	w.Write(csvHeader)
	for _, p := range pois {
		tags, err := json.Marshal(p.Tags)
		if err != nil {
			return err
		}
		name := ""
		if p.Name != nil {
			name = *p.Name
		}
		w.Write([]string{p.OSMType, strconv.FormatInt(p.OSMID, 10), name, p.Kind, p.Category,
			strconv.FormatFloat(p.Lat, 'f', -1, 64), strconv.FormatFloat(p.Lon, 'f', -1, 64), string(tags)})
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

// LoadCSV reads a snapshot written by SaveCSV.
func LoadCSV(path string) ([]POI, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	rows, err := csv.NewReader(f).ReadAll()
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	if len(rows) == 0 || !slices.Equal(rows[0], csvHeader) {
		return nil, fmt.Errorf("%s: not a POI snapshot", path)
	}
	pois := make([]POI, 0, len(rows)-1)
	for i, r := range rows[1:] {
		p := POI{OSMType: r[0], Kind: r[3], Category: r[4]}
		var e1, e2, e3 error
		p.OSMID, e1 = strconv.ParseInt(r[1], 10, 64)
		p.Lat, e2 = strconv.ParseFloat(r[5], 64)
		p.Lon, e3 = strconv.ParseFloat(r[6], 64)
		e4 := json.Unmarshal([]byte(r[7]), &p.Tags)
		for _, err := range []error{e1, e2, e3, e4} {
			if err != nil {
				return nil, fmt.Errorf("%s: record %d: %w", path, i+1, err)
			}
		}
		if r[2] != "" {
			p.Name = &r[2]
		}
		pois = append(pois, p)
	}
	return pois, nil
}
