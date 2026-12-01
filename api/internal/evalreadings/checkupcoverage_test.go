package evalreadings

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-11-30, five audit rounds each missed files a check never read
// (engine on Gitea only); coverage had no system record. Two universe
// repositories, so 12 expected pairs: one ok, one stale, one whose files
// differ, one read > should, one read < should, an older failing record
// replaced by a later ok one, and a record checked outside the window that
// is ignored; the rest are missing.
func TestCheckupCoverage(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC), 1)
	posted := day.To.Add(time.Hour)
	const (
		cA, cB = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
		sX, sY = "xx", "yy"
	)
	universe := []any{"engine", "ui"}
	rec := func(item, repo string, at time.Time, commit, uniCommit, files, treeFiles string, read, should int) eventlog.Row {
		return row("checkup.coverage.recorded", posted, map[string]any{
			"item": item, "repo": repo, "commit": commit, "files_sha256": files, "read": float64(read), "checked_at": ts(at),
			"platform_should": float64(should), "platform_tree_files_sha256": treeFiles, "platform_universe_commit": uniCommit,
			"platform_universe_repos": universe,
		})
	}
	h := func(n int) time.Time { return day.From.Add(time.Duration(n) * time.Hour) }
	rows := []eventlog.Row{
		rec("comments", "engine", h(1), cA, cA, sX, sX, 10, 10), // ok
		rec("comments", "ui", h(1), cA, cB, sX, sX, 10, 10),     // stale
		rec("walls", "engine", h(1), cA, cA, sX, sY, 10, 10),    // files differ
		rec("walls", "ui", h(1), cA, cA, sX, sX, 11, 10),        // read > should
		rec("homes", "engine", h(1), cA, cA, sX, sX, 9, 10),     // read < should
		rec("homes", "ui", h(1), cA, cA, sX, sX, 9, 10),         // replaced by the later ok one
		rec("homes", "ui", h(2), cA, cA, sX, sX, 10, 10),
		rec("claims", "engine", day.From.Add(-time.Hour), cA, cA, sX, sX, 10, 10), // checked before the window
	}
	src := ledgerSource{ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
		if typ != "checkup.coverage.recorded" {
			t.Fatalf("read %s", typ)
		}
		return rows, nil
	}}
	r, err := src.checkupCoverageReading(day)
	if err != nil {
		t.Fatal(err)
	}
	if r.Definition.Version != CheckupCoverageDefinitionVersion || r.Unit != "ratio" {
		t.Fatalf("own version and unit: %+v", r)
	}
	if r.Status != StatusOK || *r.Value != 0.167 || r.Samples != 7 { // 2/12
		t.Fatalf("value: %+v", r)
	}
	if want := "claims 0/2, comments 1/2, homes 1/2, landing 0/2, residual 0/2, walls 0/2"; r.Labels["by_item"] != want {
		t.Fatalf("by_item = %q", r.Labels["by_item"])
	}
	for _, want := range []string{"claims/engine missing", "comments/ui stale", "walls/engine files differ", "walls/ui read > should", "homes/engine read < should", "residual/ui missing"} {
		if !strings.Contains(r.Labels["failing"], want) {
			t.Errorf("failing lacks %q: %s", want, r.Labels["failing"])
		}
	}
	if strings.Contains(r.Labels["failing"], "homes/ui") {
		t.Errorf("the later ok record of homes/ui must win: %s", r.Labels["failing"])
	}
	empty := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}
	if r, _ := empty.checkupCoverageReading(day); r.Status != StatusUnmeasured || r.Value != nil || r.Note == "" {
		t.Fatalf("no record is unmeasured with a note: %+v", r)
	}
	outside := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return rows[7:], nil }}
	if r, _ := outside.checkupCoverageReading(day); r.Status != StatusUnmeasured {
		t.Fatalf("only a record outside the window is unmeasured: %+v", r)
	}
}

// Origin: 2026-11-30, with many repositories the failing label is cut so the
// readout stays readable; the cut says how many it left out.
func TestCheckupCoverageFailingIsTruncated(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC), 1)
	var repos []any
	for _, c := range "abcdefgh" {
		repos = append(repos, string(c))
	}
	rows := []eventlog.Row{row("checkup.coverage.recorded", day.To, map[string]any{
		"item": "walls", "repo": "a", "commit": "c", "files_sha256": "s", "read": float64(1), "checked_at": ts(day.From.Add(time.Hour)),
		"platform_should": float64(1), "platform_tree_files_sha256": "s", "platform_universe_commit": "c", "platform_universe_repos": repos,
	})}
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return rows, nil }}
	r, _ := src.checkupCoverageReading(day)
	if !strings.HasSuffix(r.Labels["failing"], ", +27 more") || strings.Count(r.Labels["failing"], ",") != maxFailing {
		t.Fatalf("47 failing pairs shown as %d and +27 more: %q", maxFailing, r.Labels["failing"])
	}
}
