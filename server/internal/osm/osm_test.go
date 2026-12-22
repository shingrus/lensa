package osm

import (
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestCategorizeAndQuery(t *testing.T) {
	if _, _, ok := Categorize(map[string]string{"shop": "clothes", "name": "x"}); ok {
		t.Fatal("shops should be ignored")
	}
	if k, c, ok := Categorize(map[string]string{"tourism": "museum", "leisure": "park"}); !ok || k != "tourism=museum" || c != "culture" {
		t.Fatal("tourism should win over leisure:", k, c)
	}
	if q := Query(London); !strings.Contains(q, "out center tags") || !strings.Contains(q, "51.280000,-0.510000,51.700000,0.340000") {
		t.Fatal(q)
	}
	if n := len(London.Tiles(0.1)); n != 45 {
		t.Fatalf("london tiles = %d", n)
	}
}

func TestCSVRoundTrip(t *testing.T) {
	name := "The \"Old\" Pub,\nSoho"
	in := []POI{
		{OSMType: "node", OSMID: 1, Name: &name, Kind: "amenity=pub", Category: "food", Lat: 51.5123456, Lon: -0.1312345, Tags: map[string]string{"name": name, "amenity": "pub"}},
		{OSMType: "way", OSMID: 1, Kind: "tourism=artwork", Category: "culture", Lat: 51.5, Lon: 0, Tags: map[string]string{"tourism": "artwork"}},
	}
	path := filepath.Join(t.TempDir(), "data", "london.csv")
	if err := SaveCSV(path, Dedupe(append(in, in[0]))); err != nil {
		t.Fatal(err)
	}
	out, err := LoadCSV(path)
	if err != nil || !reflect.DeepEqual(in, out) {
		t.Fatalf("round trip: err=%v\n in %+v\nout %+v", err, in, out)
	}
}
