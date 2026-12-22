package osm

import (
	"errors"
	"os"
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
}

func TestCSVRoundTrip(t *testing.T) {
	name := "The \"Old\" Pub,\nSoho"
	in := []POI{
		{OSMType: "node", OSMID: 1, Name: &name, Kind: "amenity=pub", Category: "food", Lat: 51.5123456, Lon: -0.1312345, Tags: map[string]string{"name": name, "amenity": "pub"}},
		{OSMType: "way", OSMID: 1, Kind: "tourism=artwork", Category: "culture", Lat: 51.5, Lon: 0, Tags: map[string]string{"tourism": "artwork"}},
	}
	path := filepath.Join(t.TempDir(), "data", "london.csv")
	if err := SaveCSV(path, in); err != nil {
		t.Fatal(err)
	}
	out, err := LoadCSV(path)
	if err != nil || !reflect.DeepEqual(in, out) {
		t.Fatalf("round trip: err=%v\n in %+v\nout %+v", err, in, out)
	}
}

func TestCentralLondonSnapshot(t *testing.T) {
	pois, err := LoadCSV("../../testdata/central-london.csv")
	if errors.Is(err, os.ErrNotExist) {
		t.Skip("not built yet: run `lensa seed -central`")
	}
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, p := range pois {
		if !CentralLondon.Contains(p.Lat, p.Lon) {
			t.Fatalf("outside central London: %+v", p)
		}
		if p.Name != nil {
			names[*p.Name] = true
		}
	}
	for _, want := range []string{"British Museum", "Hyde Park"} { // a way and a large park
		if !names[want] {
			t.Errorf("%s missing from %d places", want, len(pois))
		}
	}
}
