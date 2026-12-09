package evalreadings

import (
	"context"
	"fmt"
	"math"
)

const computeCode = "api/internal/evalreadings/compute.go"

// computeReadings are the compute line's scorecard numbers (its standards S13
// and S11): a quiet window reads 0 with its row, not a missing row.
func computeReadings(ctx context.Context, prom Prom, w Window) []Reading {
	return []Reading{painMinutes(ctx, prom, w), rebootPending(ctx, prom, w)}
}

// painMinutes: minutes the three pain lines that take the CI guests off the
// database homes fired. ComputePainDbGuestLoad is information only and left
// out. A line that never fired has no ALERTS series, so 0 is only read when
// the rules were loaded at the window's end.
func painMinutes(ctx context.Context, prom Prom, w Window) Reading {
	d := def(`Prometheus ALERTS{alertname=~"ComputePainDbDiskFlush|ComputePainDbReplication|ComputePainProdThrottle"}`,
		"minutes firing over the window, sampled once a minute, summed over the three rules and their series; 0 when the bifrost-compute-pain rules were loaded and none fired")
	d.Code = computeCode
	r := Reading{Name: "compute_pain_minutes", Unit: "minutes", Window: w, Definition: d}
	v, ok, note := oneValue(ctx, prom, w, `count(prometheus_rule_group_rules{rule_group=~".*;bifrost-compute-pain"} @ %d)`, w.To.Unix())
	if !ok || v == 0 {
		if note == "" {
			note = "the pain rules were not loaded at the window's end"
		}
		r.Note = note
		return finish(r, false)
	}
	span := int(w.To.Sub(w.From).Seconds())
	v, ok, note = oneValue(ctx, prom, w, `sum(count_over_time(ALERTS{alertname=~"ComputePainDbDiskFlush|ComputePainDbReplication|ComputePainProdThrottle",alertstate="firing"}[%ds:1m] @ %d)) or vector(0)`, span, w.To.Unix())
	if !ok {
		r.Note = note
		return finish(r, false)
	}
	r.Value, r.Samples = &v, int(math.Round(v))
	r = finish(r, false)
	measuredZero(&r)
	return r
}

// rebootPending: nodes that at the window's end had waited more than 14 days
// for a reboot. samples is the nodes whose collector answered; none leaves it
// unmeasured.
func rebootPending(ctx context.Context, prom Prom, w Window) Reading {
	d := def("Prometheus bifrost_node_reboot_required and bifrost_node_reboot_required_since_seconds",
		"nodes with a reboot required for over 14 days at the window's end; samples is the nodes read, none read is unmeasured")
	d.Code = computeCode
	r := Reading{Name: "nodes_reboot_pending_over_14d", Unit: "count", Window: w, Definition: d}
	at := w.To.Unix()
	nodes, ok, note := oneValue(ctx, prom, w, `count(max by (node) (bifrost_node_reboot_required @ %d))`, at)
	if !ok || nodes == 0 {
		if note == "" {
			note = "no node's reboot collector answered at the window's end"
		}
		r.Note = note
		return finish(r, false)
	}
	v, ok, note := oneValue(ctx, prom, w, `count(max by (node) (bifrost_node_reboot_required @ %d) == 1 and on (node) max by (node) (bifrost_node_reboot_required_since_seconds @ %d) < %d) or vector(0)`, at, at, at-14*24*3600)
	if !ok {
		r.Note = note
		return finish(r, false)
	}
	r.Value, r.Samples = &v, int(math.Round(nodes))
	return finish(r, false)
}

// oneValue is a query's single value; ok is false when there is none, with
// the reason when Prometheus could not be asked.
func oneValue(ctx context.Context, prom Prom, w Window, expr string, args ...any) (v float64, ok bool, note string) {
	if prom == nil {
		return 0, false, notePromUnreachable
	}
	if outsideRetention(w) {
		return 0, false, "Prometheus keeps 10 days"
	}
	vals, err := prom(ctx, fmt.Sprintf(expr, args...))
	if err != nil {
		return 0, false, "Prometheus query failed: " + err.Error()
	}
	if len(vals) == 0 {
		return 0, false, ""
	}
	return vals[0].Value, true, ""
}
