package evalreadings

import (
	"context"
	"fmt"
	"math"
)

// catalogP95 is the 95th percentile of how long PROD took to answer the map's
// routes (/api/v1/catalog/*), over the window's last day: over 7 days the
// query takes 7 seconds, over one a fifth of a second.
func catalogP95(ctx context.Context, prom Prom, w Window) []Reading {
	const day = 24 * 3600
	d := def(`Prometheus http_request_duration_seconds_bucket{handler=~"/api/v1/catalog/.*"}, PROD`,
		"histogram_quantile(0.95) over the window's last 24 hours, every catalog route together; samples is the requests")
	d.Code = "api/internal/evalreadings/catalogp95.go"
	r := Reading{Name: "catalog_request_p95_seconds", Unit: "seconds", Window: w, Definition: d}
	const sel = `namespace="bifrost-platform-prod",handler=~"/api/v1/catalog/.*"`
	at := w.To.Unix()
	n, ok, note := oneValue(ctx, prom, w, `sum(increase(http_request_duration_seconds_count{`+sel+`}[%ds] @ %d))`, day, at)
	if ok && n >= 1 {
		var v float64
		v, ok, note = oneValue(ctx, prom, w, `histogram_quantile(0.95, sum by (le) (increase(http_request_duration_seconds_bucket{`+sel+`}[%ds] @ %d)))`, day, at)
		if ok && !math.IsNaN(v) && !math.IsInf(v, 0) {
			r.Value, r.Samples = &v, int(math.Round(n))
		}
	}
	if r.Value == nil && note == "" {
		note = fmt.Sprintf("no request to the map's routes in the day ending %d", at)
	}
	r.Note = note
	return []Reading{finish(r, true)}
}
