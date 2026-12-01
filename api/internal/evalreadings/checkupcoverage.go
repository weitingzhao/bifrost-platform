package evalreadings

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"
)

// CheckupCoverageDefinitionVersion is checkup_coverage's own version.
const CheckupCoverageDefinitionVersion = "1"

// checkupItems are the audit checks that report coverage
// (evalreadings/checkup.Items).
var checkupItems = []string{"residual", "comments", "walls", "homes", "claims", "landing"}

// maxFailing is how many failing pairs the label names before "+N more".
const maxFailing = 20

// num reads an integer field of a ledger body (JSON numbers decode as
// float64; a body built in Go holds int).
func num(b map[string]any, k string) (int, bool) {
	switch v := b[k].(type) {
	case float64:
		return int(v), true
	case int:
		return v, true
	case int64:
		return int(v), true
	case json.Number:
		n, err := v.Int64()
		return int(n), err == nil
	}
	return 0, false
}

func strList(b map[string]any, k string) []string {
	var out []string
	switch v := b[k].(type) {
	case []any:
		for _, e := range v {
			if s, ok := e.(string); ok && s != "" {
				out = append(out, s)
			}
		}
	case []string:
		out = append(out, v...)
	}
	return out
}

// checkupCoverageReading: checkup_coverage, the share of (audit item,
// universe repository) pairs whose latest record in the window read exactly
// the files the platform counted. Every number it uses was stored at ingest
// (the platform_ fields of checkup.coverage.recorded), so a closed window
// keeps its value.
func (s ledgerSource) checkupCoverageReading(w Window) (Reading, error) {
	const name = "checkup_coverage"
	d := def("event ledger checkup.coverage.recorded (one per audit item and repository, POST /api/v1/readings/checkup-coverage; should and the universe computed by the platform at ingest)",
		"latest record by checked_at per (item, repo) in the window; expected pairs = 6 items x platform_universe_repos of the window's latest record; a pair is ok when read = platform_should, commit = platform_universe_commit and files_sha256 = platform_tree_files_sha256; ok pairs / expected pairs")
	d.Version = CheckupCoverageDefinitionVersion
	// Rows are posted after the check ran: read every row posted from the
	// window's start on and place each by checked_at.
	rows, err := s.ofType("checkup.coverage.recorded", w.From, farFuture)
	if err != nil {
		return Reading{}, fmt.Errorf("checkup.coverage.recorded: %w", err)
	}
	type rec struct {
		at   time.Time
		body map[string]any
	}
	latest := map[string]rec{}
	var newest rec
	n := 0
	for _, r := range rows {
		at, ok := instant(r.Body, "checked_at")
		if !ok || !in(at, w) {
			continue
		}
		n++
		key := str(r.Body, "item") + "/" + str(r.Body, "repo")
		if cur, ok := latest[key]; !ok || at.After(cur.at) {
			latest[key] = rec{at, r.Body}
		}
		if newest.body == nil || at.After(newest.at) {
			newest = rec{at, r.Body}
		}
	}
	if n == 0 {
		return finish(Reading{Name: name, Unit: "ratio", Window: w, Definition: d,
			Note: "no checkup.coverage.recorded with checked_at in the window"}, false), nil
	}
	repos := strList(newest.body, "platform_universe_repos")
	sort.Strings(repos)
	if len(repos) == 0 {
		return finish(Reading{Name: name, Unit: "ratio", Window: w, Definition: d,
			Note: "the window's latest record names no universe repository"}, false), nil
	}
	okByItem := map[string]int{}
	var failing []string
	good := 0
	for _, item := range checkupItems {
		for _, repo := range repos {
			why := ""
			r, found := latest[item+"/"+repo]
			if !found {
				why = "missing"
			} else {
				read, ok1 := num(r.body, "read")
				should, ok2 := num(r.body, "platform_should")
				switch {
				case str(r.body, "commit") != str(r.body, "platform_universe_commit"):
					why = "stale"
				case str(r.body, "files_sha256") != str(r.body, "platform_tree_files_sha256"):
					why = "files differ"
				case !ok1 || !ok2:
					why = "missing"
				case read > should:
					why = "read > should"
				case read < should:
					why = "read < should"
				}
			}
			if why == "" {
				good++
				okByItem[item]++
			} else {
				failing = append(failing, item+"/"+repo+" "+why)
			}
		}
	}
	items := append([]string(nil), checkupItems...)
	sort.Strings(items)
	parts := make([]string, 0, len(items))
	for _, it := range items {
		parts = append(parts, fmt.Sprintf("%s %d/%d", it, okByItem[it], len(repos)))
	}
	labels := map[string]string{"by_item": strings.Join(parts, ", ")}
	if len(failing) > 0 {
		sort.Strings(failing)
		shown := failing
		more := ""
		if len(failing) > maxFailing {
			shown = failing[:maxFailing]
			more = fmt.Sprintf(", +%d more", len(failing)-maxFailing)
		}
		labels["failing"] = strings.Join(shown, ", ") + more
	}
	expected := len(checkupItems) * len(repos)
	return finish(Reading{Name: name, Labels: labels, Value: ratio(good, expected), Unit: "ratio", Samples: n, Window: w, Definition: d}, false), nil
}
