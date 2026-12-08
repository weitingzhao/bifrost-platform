package evalreadings

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
)

// The buffer between the two wheels (the delivery wheel and the governance
// wheel meet only in the ledger): how many verifications are overdue with
// no conclusion, and how long the items the governance wheel puts into a
// Backlog (a short verification's fixed_by, an audit's return) wait there
// to be pulled. The ledger computes them (ledger.Buffers, 5-approvals/I48);
// the ledger.verify.daily record keeps them once per Chicago day, and these
// readings read the record of the window's last day, as
// ledger_shipped_verifying does: a state, not a count over the window.

// BufferDefinitionVersion is the version of the buffer_* readings. 2: a
// record taken before bufferChecksSince reads buffer_verify_overdue unmeasured.
const BufferDefinitionVersion = "2"

// Backlog classes, as ledger.Buffers names them.
var bufferClasses = []string{"verification_short", "audit", "other"}

// LineBuffer is one line's buffers as the record keeps them: Overdue
// verifications in all, by verifier, and each Backlog item's class and
// since.
type LineBuffer struct {
	Overdue   int
	OverdueBy map[string]int
	Backlog   []BacklogItem
}

// BacklogItem is one Backlog item: its id, class and since when it waits.
type BacklogItem struct {
	ID    string
	Class string
	Since time.Time
}

func (b LineBuffer) body() map[string]any {
	by := map[string]any{}
	for v, n := range b.OverdueBy {
		by[v] = n
	}
	items := make([]any, 0, len(b.Backlog))
	for _, it := range b.Backlog {
		items = append(items, map[string]any{"id": it.ID, "class": it.Class, "since": it.Since.UTC().Format(time.RFC3339)})
	}
	return map[string]any{"overdue": b.Overdue, "overdue_by": by, "backlog": items}
}

// bufferReadings: buffer_verify_overdue (in all, labels.line,
// labels.verifier), buffer_backlog_items (in all, labels.origin,
// labels.line with labels.origin) and buffer_backlog_wait_p50_hours and
// buffer_backlog_wait_max_hours (in all and labels.origin), from the record
// of the window's last day. A record with no buffers (taken before they
// were kept) or no record leaves them unmeasured.
// bufferChecksSince: until 5-approvals 932e6ed17 reached PROD (run
// bifrost-deliver-platform-prod-1796726198) Buffers looked for verifications
// among the page's items, where none are, so every line's checks were empty;
// buffer_verify_overdue of a record taken before then is unmeasured, not 0.
// The Backlog readings were right throughout.
var bufferChecksSince = time.Date(2026, 12, 8, 10, 38, 0, 0, time.UTC)

func (s ledgerSource) bufferReadings(w Window) ([]Reading, error) {
	d := def("event ledger "+LedgerVerifyType+" (one per Chicago day; each line's buffers as api/internal/ledger Buffers read them after the day ended)",
		"state at the window's last day, not a count over it. buffer_verify_overdue: the verifications (kind verification, implicit <item>/V included, archived left out) whose check state is overdue, 24h past due with no conclusion. buffer_backlog_items: the items in a line's Backlog (in no round, not done, dropped or away) by origin: verification_short (a verification's fixed_by names it), audit (its refs cite an audit conclusion, sha256: or audit:), other; items a law card records (planstore RecordLaws) are in the plan tree, not the ledger, and are not counted until it retires. buffer_backlog_wait_*_hours: the record's taken_at less since, since being when the item last left a round, or its first write when it was never in one")
	d.Version, d.Code = BufferDefinitionVersion, "api/internal/evalreadings/bufferreadings.go"
	names := []string{"buffer_verify_overdue", "buffer_backlog_items", "buffer_backlog_wait_p50_hours", "buffer_backlog_wait_max_hours"}
	units := []string{"count", "count", "hours", "hours"}
	day := lastClosedDay(w.To)
	unmeasured := func(note string) []Reading {
		out := make([]Reading, len(names))
		for i, n := range names {
			out[i] = finish(Reading{Name: n, Unit: units[i], Window: w, Definition: d, Note: note}, false)
		}
		return out
	}
	rows, err := s.ofType(LedgerVerifyType, w.To.Add(-time.Hour), w.To.Add(48*time.Hour))
	if err != nil {
		return nil, fmt.Errorf("%s: %w", LedgerVerifyType, err)
	}
	var rec map[string]any
	for _, r := range rows {
		if str(r.Body, "day") == day {
			rec = r.Body
			break
		}
	}
	if rec == nil {
		return unmeasured("no " + LedgerVerifyType + " record of " + day), nil
	}
	taken, ok := instant(rec, "taken_at")
	if !hasBuffers(rec) || !ok {
		return unmeasured("the " + LedgerVerifyType + " record of " + day + " holds no buffers (kept from 5-approvals/I48 on)"), nil
	}
	note := "record of " + day + " taken at " + str(rec, "taken_at")
	lines, _ := rec["lines"].(map[string]any)
	ids := make([]string, 0, len(lines))
	for l := range lines {
		ids = append(ids, l)
	}
	sort.Strings(ids)

	overdue, byLine, byVerifier := 0, map[string]int{}, map[string]int{}
	items, byLineClass := map[string]int{}, map[[2]string]int{}
	waits := map[string][]float64{}
	var all []float64
	for _, l := range ids {
		c, _ := lines[l].(map[string]any)
		b, _ := c["buffer"].(map[string]any)
		if b == nil {
			continue
		}
		n := intOf(b["overdue"])
		overdue += n
		if n > 0 {
			byLine[l] = n
		}
		by, _ := b["overdue_by"].(map[string]any)
		for v, x := range by {
			byVerifier[v] += intOf(x)
		}
		list, _ := b["backlog"].([]any)
		for _, x := range list {
			it, _ := x.(map[string]any)
			class := str(it, "class")
			items[class]++
			byLineClass[[2]string{l, class}]++
			if since, ok := instant(it, "since"); ok {
				h := math.Round(taken.Sub(since).Hours()*10) / 10
				waits[class] = append(waits[class], h)
				all = append(all, h)
			}
		}
	}

	var out []Reading
	row := func(i int, labels map[string]string, n int, extra string) {
		r := finish(Reading{Name: names[i], Labels: labels, Value: count(n), Unit: units[i], Samples: n, Window: w, Definition: d,
			Note: strings.TrimSuffix(note+"; "+extra, "; ")}, false)
		measuredZero(&r)
		out = append(out, r)
	}
	if taken.Before(bufferChecksSince) {
		out = append(out, finish(Reading{Name: names[0], Unit: units[0], Window: w, Definition: d,
			Note: note + "; taken before " + bufferChecksSince.Format(time.RFC3339) + ", when Buffers read no verification (5-approvals 932e6ed17): its 0 was not measured"}, false))
	} else {
		row(0, nil, overdue, joinCounts(byLine))
		for _, l := range sortedKeys(byLine) {
			row(0, map[string]string{"line": l}, byLine[l], "")
		}
		for _, v := range sortedKeys(byVerifier) {
			if byVerifier[v] > 0 {
				row(0, map[string]string{"verifier": v}, byVerifier[v], "")
			}
		}
	}
	total := 0
	for _, n := range items {
		total += n
	}
	row(1, nil, total, joinCounts(items))
	classes := append([]string{}, bufferClasses...)
	for c := range items {
		if !contains(classes, c) {
			classes = append(classes, c)
		}
	}
	for _, c := range classes {
		row(1, map[string]string{"origin": c}, items[c], "")
	}
	keys := make([][2]string, 0, len(byLineClass))
	for k := range byLineClass {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i][0] != keys[j][0] {
			return keys[i][0] < keys[j][0]
		}
		return keys[i][1] < keys[j][1]
	})
	for _, k := range keys {
		row(1, map[string]string{"line": k[0], "origin": k[1]}, byLineClass[k], "")
	}
	wait := func(labels map[string]string, xs []float64) {
		p50 := Reading{Name: names[2], Labels: labels, Value: median(xs), Unit: units[2], Samples: len(xs), MinSamples: 1, Window: w, Definition: d, Note: note}
		out = append(out, finish(p50, false))
		var mx *float64
		for _, x := range xs {
			if mx == nil || x > *mx {
				v := x
				mx = &v
			}
		}
		out = append(out, finish(Reading{Name: names[3], Labels: labels, Value: mx, Unit: units[3], Samples: len(xs), Window: w, Definition: d, Note: note}, false))
	}
	wait(nil, all)
	for _, c := range classes {
		wait(map[string]string{"origin": c}, waits[c])
	}
	return out, nil
}

func joinCounts(m map[string]int) string {
	var parts []string
	for _, k := range sortedKeys(m) {
		if m[k] > 0 {
			parts = append(parts, fmt.Sprintf("%s %d", k, m[k]))
		}
	}
	return strings.Join(parts, ", ")
}

func contains(xs []string, x string) bool {
	for _, y := range xs {
		if y == x {
			return true
		}
	}
	return false
}

// hasBuffers: a record kept from 5-approvals/I48 on carries a buffer in its
// lines; an older one has none and reads unmeasured, not zero.
func hasBuffers(rec map[string]any) bool {
	lines, _ := rec["lines"].(map[string]any)
	for _, l := range lines {
		if m, _ := l.(map[string]any); m != nil {
			if _, ok := m["buffer"]; ok {
				return true
			}
		}
	}
	return false
}
