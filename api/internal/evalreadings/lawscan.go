package evalreadings

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// LawScanDefinitionVersion is the version of the law_scan_<scan> readings.
// 2: the rule says what a window holds (main as it stood at the scanned
// commit, placed by when the scanner ran) and that rule versions differ.
const LawScanDefinitionVersion = "2"

// lawScans are the scanners that report (evalreadings/checkup.LawScans).
var lawScans = []string{"debt", "origin", "label", "clause_refs", "words"}

// lawScanReadings: law_scan_<scan>, the places a law scanner found across
// the repositories it scanned, from each repository's latest record in the
// window. A scanner with no record in the window is unmeasured, not zero.
func (s ledgerSource) lawScanReadings(w Window) ([]Reading, error) {
	// Rows are posted after the scan ran: read every row posted from the
	// window's start on and place each by checked_at.
	rows, err := s.ofType("law.scan.recorded", w.From, farFuture)
	if err != nil {
		return nil, fmt.Errorf("law.scan.recorded: %w", err)
	}
	type rec struct {
		at   time.Time
		body map[string]any
	}
	latest := map[string]map[string]rec{}
	samples := map[string]int{}
	for _, r := range rows {
		at, ok := instant(r.Body, "checked_at")
		if !ok || !in(at, w) {
			continue
		}
		scan, repo := str(r.Body, "scan"), str(r.Body, "repo")
		samples[scan]++
		if latest[scan] == nil {
			latest[scan] = map[string]rec{}
		}
		if cur, ok := latest[scan][repo]; !ok || at.After(cur.at) {
			latest[scan][repo] = rec{at, r.Body}
		}
	}
	out := make([]Reading, 0, len(lawScans))
	for _, scan := range lawScans {
		name := "law_scan_" + scan
		d := def("event ledger law.scan.recorded (one per scanner run and repository, POST /api/v1/readings/law-scan; infra scripts/laws/)",
			"scan = "+scan+"; latest record by checked_at per repo in the window; value = sum of count over those repositories. "+
				"A record counts what is on each repository's main at its commit when the scanner ran (checked_at), not the commits of the window's day: "+
				"the daily run after Chicago midnight reads main as it stood at the end of the day before, so window D shows main at the end of D-1. "+
				"The label rule names the scanner's rule version; values under different rule versions are not comparable")
		d.Version = LawScanDefinitionVersion
		if samples[scan] == 0 {
			out = append(out, finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
				Note: "no law.scan.recorded for this scan with checked_at in the window"}, false))
			continue
		}
		repos := make([]string, 0, len(latest[scan]))
		for repo := range latest[scan] {
			repos = append(repos, repo)
		}
		sort.Strings(repos)
		total := 0
		var byRepo, stale []string
		rules := map[string]bool{}
		for _, repo := range repos {
			b := latest[scan][repo].body
			n, _ := num(b, "count")
			total += n
			byRepo = append(byRepo, fmt.Sprintf("%s %d", repo, n))
			rules[str(b, "rule")] = true
			if uc := str(b, "platform_universe_commit"); uc != "" && uc != str(b, "commit") {
				stale = append(stale, repo)
			}
		}
		ruleList := make([]string, 0, len(rules))
		for r := range rules {
			ruleList = append(ruleList, r)
		}
		sort.Strings(ruleList)
		labels := map[string]string{"by_repo": strings.Join(byRepo, ", "), "rule": strings.Join(ruleList, ", ")}
		if len(stale) > 0 {
			labels["stale"] = strings.Join(stale, ", ")
		}
		out = append(out, finish(Reading{Name: name, Labels: labels, Value: count(total), Unit: "count",
			Samples: samples[scan], Window: w, Definition: d}, false))
	}
	return out, nil
}
