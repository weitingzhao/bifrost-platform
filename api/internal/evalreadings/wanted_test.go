package evalreadings

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

// TestRunsStep: on STG a weekly readout ran past its budget in Gitea steps
// whose readings the page did not ask for (2026-12-04). A named request
// runs only the Gitea steps that make a reading it names.
func TestRunsStep(t *testing.T) {
	bg := context.Background()
	for _, step := range []string{"wall_blocks", "line_ci", "lane", "fixes", "maturity", "out_of_domain"} {
		if !runsStep(bg, step) || !runsStep(withWanted(bg, nil), step) {
			t.Fatalf("%s: a request naming nothing runs every step", step)
		}
	}
	ci := withWanted(bg, map[string]bool{"ci_run_p50_seconds": true})
	if got := skippedSteps(ci); got != "wall_blocks,line_ci,lane,fixes,maturity,out_of_domain" {
		t.Fatalf("skipped = %q", got)
	}
	page := withWanted(bg, map[string]bool{"wall_blocks": true, "post_release_fixes": true, "line_rollbacks": true})
	if got := skippedSteps(page); got != "line_ci,lane,maturity,out_of_domain" {
		t.Fatalf("skipped = %q", got)
	}
	// maturity_level reads post_release_fixes, so it keeps that step too.
	ml := withWanted(bg, map[string]bool{"maturity_level": true})
	if !runsStep(ml, "maturity") || !runsStep(ml, "fixes") {
		t.Fatal("maturity_level needs maturity and fixes")
	}
	// line_unknown_share is computed from line_ci_*, so it keeps that step.
	if !runsStep(withWanted(bg, map[string]bool{"line_unknown_share": true}), "line_ci") {
		t.Fatal("line_unknown_share needs line_ci")
	}
	// line_wall_blocks is summed from this step's wall_blocks (STG 12-07
	// read it by name and got no row).
	if !runsStep(withWanted(bg, map[string]bool{"line_wall_blocks": true}), "wall_blocks") {
		t.Fatal("line_wall_blocks needs wall_blocks")
	}
	if !runsStep(withWanted(bg, map[string]bool{"lane_commits": true}), "lane") {
		t.Fatal("lane_commits needs lane")
	}
	if skippedSteps(bg) != "" {
		t.Fatal("no names, nothing skipped")
	}
}

// TestWantedSameReadings: skipping steps leaves the named readings as a full
// readout has them. Positive control for TestRunsStep.
func TestWantedSameReadings(t *testing.T) {
	win := ClosedWindow(time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC), 7)
	f := &fakeLedger{}
	for d := 0; d < 7; d++ {
		at := win.From.Add(time.Duration(d)*24*time.Hour + 5*time.Hour)
		for i := 0; i < 12; i++ {
			start := at.Add(time.Duration(i) * time.Minute)
			f.rows = append(f.rows, row("pipeline_seen", start, map[string]any{"uid": fmt.Sprintf("u%d-%d", d, i), "kind": "ci", "pipeline": "bifrost-ci-platform", "result": "Succeeded",
				"created_at": ts(start.Add(-10 * time.Second)), "started_at": ts(start), "completed_at": ts(start.Add(time.Duration(60+i) * time.Second))}))
		}
	}
	names := map[string]bool{"ci_run_p50_seconds": true, "ci_success_ratio": true, "delivery_success_ratio": true}
	pick := func(ctx context.Context) (string, []string) {
		src := ledgerSource{latestByKey: f.latestByKey, ofType: f.ofType, ctx: ctx}
		rs, err := src.readings(win)
		if err != nil {
			t.Fatal(err)
		}
		var kept []Reading
		var all []string
		for _, r := range rs {
			all = append(all, r.Name)
			if names[r.Name] {
				kept = append(kept, r)
			}
		}
		b, _ := json.Marshal(kept)
		return string(b), all
	}
	full, _ := pick(context.Background())
	named, all := pick(withWanted(context.Background(), names))
	if full != named || !strings.Contains(full, "ci_run_p50_seconds") {
		t.Fatalf("named readings differ:\nfull  %s\nnamed %s", full, named)
	}
	for _, n := range all {
		// wall_blocks is left out: the refusal step makes it too, from the ledger.
		for _, p := range []string{"line_ci_", "lane_", "post_release_fixes", "line_out_of_domain"} {
			if strings.HasPrefix(n, p) {
				t.Fatalf("%s computed though not asked for", n)
			}
		}
	}
}
