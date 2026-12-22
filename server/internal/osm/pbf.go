package osm

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"runtime"

	posm "github.com/paulmach/osm"
	"github.com/paulmach/osm/osmpbf"
)

// GreaterLondonURL is Geofabrik's daily extract of OpenStreetMap for Greater London.
const GreaterLondonURL = "https://download.geofabrik.de/europe/united-kingdom/england/greater-london/greater-london-latest.osm.pbf"

// CentralLondon is roughly Kensington to Tower Bridge and Battersea to Camden.
var CentralLondon = BBox{West: -0.20, South: 51.475, East: -0.05, North: 51.545}

func (b BBox) Contains(lat, lon float64) bool {
	return lat >= b.South && lat <= b.North && lon >= b.West && lon <= b.East
}

// Download saves url to path, replacing it only once the whole file has arrived.
func Download(ctx context.Context, url, path string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "lensa-prototype")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("download %s: %s", url, res.Status)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".download-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name()) // no-op after the rename
	defer f.Close()
	n, err := io.Copy(f, res.Body)
	if err != nil {
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	slog.Info("downloaded", "file", path, "mb", n>>20)
	return os.Rename(f.Name(), path)
}

// wanted applies the same rule as Query: named places only, except artworks and viewpoints mapped as nodes.
func wanted(typ string, tags map[string]string) bool {
	if _, _, ok := Categorize(tags); !ok {
		return false
	}
	return tags["name"] != "" || typ == "node" && (tags["tourism"] == "artwork" || tags["tourism"] == "viewpoint")
}

// bounds grows to cover points; its middle is the "center" Overpass reports for ways and relations.
type bounds struct {
	b  BBox
	ok bool
}

func (x *bounds) add(lat, lon float64) {
	if !x.ok {
		x.b, x.ok = BBox{West: lon, South: lat, East: lon, North: lat}, true
		return
	}
	x.b.West, x.b.East = min(x.b.West, lon), max(x.b.East, lon)
	x.b.South, x.b.North = min(x.b.South, lat), max(x.b.North, lat)
}

func (x *bounds) center() (lat, lon float64) {
	return (x.b.South + x.b.North) / 2, (x.b.West + x.b.East) / 2
}

type shape struct {
	id    int64
	tags  map[string]string
	nodes []int64
	ways  []int64
}

// ExtractPBF reads the POIs centred inside box from an .osm.pbf file.
// Ways and relations only reference their nodes, so it scans three times: relations, then ways, then nodes.
func ExtractPBF(ctx context.Context, path string, box BBox) ([]POI, error) {
	var relations, ways []shape
	wayNodes := map[int64][]int64{}  // ways needed to locate relations
	coords := map[int64][2]float64{} // nodes needed to locate ways and relations

	err := scan(ctx, path, func(s *osmpbf.Scanner) { s.SkipNodes, s.SkipWays = true, true }, func(o posm.Object) {
		r, ok := o.(*posm.Relation)
		if !ok {
			return
		}
		tags := r.Tags.Map()
		if !wanted("relation", tags) {
			return
		}
		sh := shape{id: int64(r.ID), tags: tags}
		for _, m := range r.Members {
			switch m.Type {
			case posm.TypeWay:
				sh.ways = append(sh.ways, m.Ref)
				wayNodes[m.Ref] = nil
			case posm.TypeNode:
				sh.nodes = append(sh.nodes, m.Ref)
				coords[m.Ref] = [2]float64{}
			}
		}
		relations = append(relations, sh)
	})
	if err != nil {
		return nil, err
	}

	err = scan(ctx, path, func(s *osmpbf.Scanner) { s.SkipNodes, s.SkipRelations = true, true }, func(o posm.Object) {
		w, ok := o.(*posm.Way)
		if !ok {
			return
		}
		id := int64(w.ID)
		_, member := wayNodes[id]
		tags := w.Tags.Map()
		poi := wanted("way", tags)
		if !member && !poi {
			return
		}
		nodes := make([]int64, len(w.Nodes))
		for i, n := range w.Nodes {
			nodes[i] = int64(n.ID)
			coords[nodes[i]] = [2]float64{}
		}
		if member {
			wayNodes[id] = nodes
		}
		if poi {
			ways = append(ways, shape{id: id, tags: tags, nodes: nodes})
		}
	})
	if err != nil {
		return nil, err
	}

	var out []POI
	add := func(typ string, id int64, tags map[string]string, lat, lon float64) {
		if !box.Contains(lat, lon) {
			return
		}
		kind, cat, _ := Categorize(tags)
		p := POI{OSMType: typ, OSMID: id, Kind: kind, Category: cat, Tags: tags, Lat: lat, Lon: lon}
		if n := tags["name"]; n != "" {
			p.Name = &n
		}
		out = append(out, p)
	}
	located := map[int64]bool{}
	err = scan(ctx, path, func(s *osmpbf.Scanner) { s.SkipWays, s.SkipRelations = true, true }, func(o posm.Object) {
		n, ok := o.(*posm.Node)
		if !ok {
			return
		}
		id := int64(n.ID)
		if _, need := coords[id]; need {
			coords[id] = [2]float64{n.Lat, n.Lon}
			located[id] = true
		}
		if len(n.Tags) > 0 {
			if tags := n.Tags.Map(); wanted("node", tags) {
				add("node", id, tags, n.Lat, n.Lon)
			}
		}
	})
	if err != nil {
		return nil, err
	}

	place := func(typ string, sh shape) {
		var b bounds
		cover := func(nodes []int64) {
			for _, id := range nodes {
				if located[id] { // an extract can leave out members beyond its border
					b.add(coords[id][0], coords[id][1])
				}
			}
		}
		cover(sh.nodes)
		for _, w := range sh.ways {
			cover(wayNodes[w])
		}
		if b.ok {
			lat, lon := b.center()
			add(typ, sh.id, sh.tags, lat, lon)
		}
	}
	for _, w := range ways {
		place("way", w)
	}
	for _, r := range relations {
		place("relation", r)
	}
	return out, nil
}

func scan(ctx context.Context, path string, setup func(*osmpbf.Scanner), each func(posm.Object)) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	s := osmpbf.New(ctx, f, runtime.GOMAXPROCS(0))
	defer s.Close()
	setup(s)
	for s.Scan() {
		each(s.Object())
	}
	if err := s.Err(); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	return nil
}
