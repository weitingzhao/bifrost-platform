package evalreadings

import (
	"context"
	"fmt"
	"math"
)

// viewReadings: who opens what, from platform-api's view counters (api/internal/httpmetrics, the
// X-Bifrost-View header a reader sends on one request of each read):
//
//	brief_block_reads{block,harness}  blocks of #brief read, by get_brief (harness claude, codex) or the Console (console)
//	console_page_views{page,format}   pages opened, as a page or as text
//
// Counts over the window (countedIn), rounded. The header is a claim the reader makes:
// the counts are readings only. Unmeasured while a series is not exported; once it is, a window with no
// view reads a measured 0. The labels are bounded where they are counted (64 names each, then other).
// ViewDefinitionVersion is the version of brief_block_reads and console_page_views. 2: countedIn, not
// increase() (2026-12-09), so the first view on each new pod counts.
const ViewDefinitionVersion = "2"

func viewReadings(ctx context.Context, prom Prom, w Window) []Reading {
	type q struct{ name, series, rule, zero string }
	qs := []q{
		{"brief_block_reads", "brief_block_reads_total", "rounded sum by block, harness, c = brief_block_reads_total: " + countedRule, "no #brief block was read in the window"},
		{"console_page_views", "console_page_views_total", "rounded sum by page, format, c = console_page_views_total: " + countedRule, "no page was opened in the window"},
	}
	labels := map[string][2]string{"brief_block_reads": {"block", "harness"}, "console_page_views": {"page", "format"}}
	ns := `{namespace="bifrost-platform-prod"}`
	var out []Reading
	for _, x := range qs {
		d := def("Prometheus "+x.series+" of platform-api (api/internal/httpmetrics), namespace bifrost-platform-prod", x.rule)
		d.Version, d.Code = ViewDefinitionVersion, "api/internal/evalreadings/viewreads.go"
		none := func(note string) Reading {
			return finish(Reading{Name: x.name, Unit: "count", Window: w, Definition: d, Note: note}, false)
		}
		if prom == nil {
			out = append(out, none(notePromUnreachable))
			continue
		}
		if outsideRetention(w) {
			out = append(out, none("Prometheus keeps 10 days"))
			continue
		}
		ls := labels[x.name]
		vals, err := prom(ctx, fmt.Sprintf(`round(sum by (%s, %s) (%s))`, ls[0], ls[1], countedIn(x.series+ns, w)))
		if err != nil {
			out = append(out, none("Prometheus query failed: "+err.Error()))
			continue
		}
		var got []Reading
		for _, s := range vals {
			a, b := s.Labels[ls[0]], s.Labels[ls[1]]
			if a == "" || math.IsNaN(s.Value) || s.Value <= 0 {
				continue
			}
			v := math.Round(s.Value)
			got = append(got, Reading{Name: x.name, Labels: map[string]string{ls[0]: a, ls[1]: b}, Value: &v, Unit: "count",
				Samples: int(v), Window: w, Definition: d, Status: StatusOK, Provenance: "system"})
		}
		if len(got) == 0 {
			absent, err := prom(ctx, fmt.Sprintf(`absent(%s%s @ %d)`, x.series, ns, w.To.Unix()))
			switch {
			case err != nil:
				got = append(got, none("Prometheus query failed: "+err.Error()))
			case len(absent) > 0:
				got = append(got, none(x.series+" is not exported yet"))
			default:
				v := 0.0
				got = append(got, Reading{Name: x.name, Value: &v, Unit: "count", Window: w, Definition: d, Status: StatusOK,
					Provenance: "system", Note: x.zero})
			}
		}
		out = append(out, got...)
	}
	return out
}
