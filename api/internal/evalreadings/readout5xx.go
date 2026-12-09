package evalreadings

import (
	"context"
	"fmt"
	"math"
)

// readoutErrors: the times PROD's GET /readings/evaluation answered 5xx, the
// metrics line's standard S1. samples is the requests; none at all is
// unmeasured.
func readoutErrors(ctx context.Context, prom Prom, w Window) []Reading {
	const sel = `namespace="bifrost-platform-prod",handler="/api/v1/readings/evaluation"`
	d := def("Prometheus http_requests_total{"+sel+"}", "status 5xx over the window, c = http_requests_total: "+countedRule+"; samples is the requests of every status")
	d.Code = "api/internal/evalreadings/readout5xx.go"
	r := Reading{Name: "evaluation_readout_5xx", Unit: "count", Window: w, Definition: d}
	sum := func(sel string) string { return "sum(" + countedIn("http_requests_total{"+sel+"}", w) + ")" }
	all, ok, note := oneValue(ctx, prom, w, "%s", sum(sel))
	if ok && all >= 1 {
		var v float64
		if v, ok, note = oneValue(ctx, prom, w, "%s or vector(0)", sum(sel+`,status="5xx"`)); ok {
			v = math.Round(v)
			r.Value, r.Samples = &v, int(math.Round(all))
		}
	}
	if r.Value == nil && note == "" {
		note = fmt.Sprintf("no request in the window ending %d", w.To.Unix())
	}
	r.Note = note
	return []Reading{finish(r, false)}
}
