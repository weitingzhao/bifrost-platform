package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"
)

// Origin: 2026-12-09, the map line's m_01M9E8YV4TW5TWYB7DDWGK6HSW: the metrics line's S1 had no
// number, and the readout answered 502 to everyone who asked for 7 days whole.
func TestReadoutErrors(t *testing.T) {
	w := ClosedWindow(time.Now(), 7)
	read := func(all, bad float64) Reading {
		return readoutErrors(context.Background(), func(_ context.Context, expr string) ([]Sample, error) {
			if strings.Contains(expr, `status="5xx"`) {
				if !strings.HasSuffix(expr, "or vector(0)") {
					t.Fatalf("no 5xx must be 0: %s", expr)
				}
				return []Sample{{Value: bad}}, nil
			}
			if all < 0 {
				return nil, nil
			}
			return []Sample{{Value: all}}, nil
		}, w)[0]
	}
	if r := read(3624, 122); r.Status != StatusOK || *r.Value != 122 || r.Samples != 3624 {
		t.Fatalf("%+v", r)
	}
	if r := read(100, 0); r.Status != StatusOK || *r.Value != 0 {
		t.Fatalf("none is 0: %+v", r)
	}
	if r := read(-1, 0); r.Status != StatusUnmeasured || r.Note == "" {
		t.Fatalf("no request: %+v", r)
	}
}
