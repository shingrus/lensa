package osm

import (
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
