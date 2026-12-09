package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"
)

// Origin: 2026-12-09, m_01M9E90HY5JCXVM5JK815DZ1YN: the compute line could not bind alert_activations,
// which lists no row for a rule that never fired. A quiet window reads 0; rules not loaded, or no
// node's collector answering, reads unmeasured.
func TestComputeReadings(t *testing.T) {
	w := ClosedWindow(time.Now(), 7)
	read := func(rules, pain, nodes, pending float64) (Reading, Reading) {
		one := func(v float64) []Sample {
			if v < 0 {
				return nil
			}
			return []Sample{{Value: v}}
		}
		rs := computeReadings(context.Background(), func(_ context.Context, expr string) ([]Sample, error) {
			switch {
			case strings.Contains(expr, "prometheus_rule_group_rules"):
				return one(rules), nil
			case strings.Contains(expr, "ALERTS"):
				if strings.Contains(expr, "GuestLoad") || !strings.HasSuffix(expr, "or vector(0)") {
					t.Fatalf("pain query: %s", expr)
				}
				return one(pain), nil
			case strings.Contains(expr, "since_seconds"):
				return one(pending), nil
			}
			return one(nodes), nil
		}, w)
		return rs[0], rs[1]
	}
	p, n := read(1, 0, 7, 0)
	if p.Status != StatusOK || *p.Value != 0 || n.Status != StatusOK || *n.Value != 0 || n.Samples != 7 {
		t.Fatalf("quiet: %+v %+v", p, n)
	}
	p, n = read(1, 20, 7, 2)
	if p.Status != StatusOK || *p.Value != 20 || n.Status != StatusOK || *n.Value != 2 {
		t.Fatalf("not quiet: %+v %+v", p, n)
	}
	p, n = read(-1, 0, -1, 0)
	if p.Status != StatusUnmeasured || n.Status != StatusUnmeasured || p.Value != nil || n.Value != nil {
		t.Fatalf("nothing to read: %+v %+v", p, n)
	}
	if rs := computeReadings(context.Background(), nil, w); rs[0].Note != notePromUnreachable || rs[1].Note != notePromUnreachable {
		t.Fatalf("no Prometheus: %+v", rs)
	}
}

func TestPercentileInterpolates(t *testing.T) {
	if v := percentile([]float64{4, 1, 3, 2}, 0.5); *v != *median([]float64{4, 1, 3, 2}) {
		t.Fatalf("p50 is the median: %v", *v)
	}
	if v := percentile([]float64{0, 10}, 0.9); *v != 9 {
		t.Fatalf("p90 of 0, 10: %v", *v)
	}
	if percentile(nil, 0.9) != nil {
		t.Fatal("no value from no samples")
	}
}
