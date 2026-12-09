package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"
)

// Origin: 2026-12-09, m_01M9E9D5M5CX8N56RJZ1BG4GB8: the map line binds its routes' p95; one day is
// enough, seven take 7 seconds. No request is unmeasured, not 0.
func TestCatalogP95(t *testing.T) {
	w := ClosedWindow(time.Now(), 7)
	read := func(n []Sample) Reading {
		return catalogP95(context.Background(), func(_ context.Context, expr string) ([]Sample, error) {
			if !strings.Contains(expr, "[86400s] @ "+itoa(w.To.Unix())) {
				t.Fatalf("query: %s", expr)
			}
			if strings.HasPrefix(expr, "histogram_quantile") {
				return []Sample{{Value: 0.021}}, nil
			}
			return n, nil
		}, w)[0]
	}
	if r := read([]Sample{{Value: 900.4}}); r.Status != StatusOK || *r.Value != 0.021 || r.Samples != 900 {
		t.Fatalf("a day's requests: %+v", r)
	}
	for _, n := range [][]Sample{nil, {{Value: 0}}} {
		if r := read(n); r.Status != StatusUnmeasured || r.Note == "" {
			t.Fatalf("no request: %+v", r)
		}
	}
	if r := read([]Sample{{Value: 3}}); r.Status != StatusTooFew {
		t.Fatalf("3 requests: %+v", r)
	}
}
