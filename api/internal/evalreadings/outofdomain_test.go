package evalreadings

import (
	"context"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Origin: 2026-12-03, the seat-by-system project (station, standard S5) asks
// the readout which actions fall outside their author's domain, and the
// readout had no reading for it. Its definition, as station set it: code and
// config count, tests and docs apart; a path with several owners crosses only
// when none of them is the author's; each (commit, touched domain) once; a
// session the roster does not hold is unknown, not judged. One window holds:
//   - c1 by coordination: its own path, a foundation code path and a
//     foundation config path (one crossing, not two), a foundation test;
//   - c2 by ui (also station): a station path and a path shared by ui and
//     foundation, neither crosses;
//   - c3 by a session the roster does not hold;
//   - c4 by coordination, before the window;
//   - c5 by coordination: a path the map does not cover, its list maybe cut.
//
// Audit asked for two counts apart: the shared-row skips (c2's ui and
// foundation path) and the commits of unknown sessions (c3).
func TestOutOfDomainReadings(t *testing.T) {
	day := Window{From: time.Now().Add(-48 * time.Hour).Truncate(time.Hour), To: time.Now().Add(-24 * time.Hour).Truncate(time.Hour)}
	at := day.From.Add(time.Hour)
	commits := []AgentCommit{
		{Repo: "p", SHA: "c1", Session: "s-coord", At: at},
		{Repo: "p", SHA: "c2", Session: "s-ui", At: at},
		{Repo: "p", SHA: "c3", Session: "s-stranger", At: at},
		{Repo: "p", SHA: "c4", Session: "s-coord", At: day.From.Add(-time.Hour)},
		{Repo: "p", SHA: "c5", Session: "s-coord", At: at},
		{Repo: "p", SHA: "c1", Session: "s-coord", At: at}, // found again on a branch
	}
	files := map[string][]string{
		"c1": {"api/internal/evalreadings/x.go", "api/internal/catalog/y.go", "config/domain-ownership.json", "api/internal/catalog/y_test.go"},
		"c2": {"agent/station/a.go", "console/src/shared/b.ts"},
		"c3": {"api/internal/catalog/y.go"},
		"c4": {"api/internal/catalog/y.go"},
		"c5": {"nowhere/z.go"},
	}
	owners := map[string][]string{
		"api/internal/evalreadings/x.go": {"coordination"},
		"api/internal/catalog/y.go":      {"foundation"},
		"config/domain-ownership.json":   {"foundation"},
		"api/internal/catalog/y_test.go": {"foundation"},
		"agent/station/a.go":             {"station"},
		"console/src/shared/b.ts":        {"ui", "foundation"},
	}
	seats := map[string][]string{"s-coord": {"coordination"}, "s-ui": {"ui", "station"}}
	asked := map[string]int{}
	var reads atomic.Int32
	src := ledgerSource{
		ctx:          context.Background(),
		agentCommits: func(int) ([]AgentCommit, bool) { return commits, true },
		commitFiles: func(_ context.Context, repo, sha string) ([]string, bool, bool, error) {
			reads.Add(1)
			p, ok := files[sha]
			return p, sha == "c5", ok, nil
		},
		pathOwner: func(_, p string) ([]string, bool, error) {
			o, ok := owners[p]
			return o, ok, nil
		},
		seatDomains: func(s string) []string { asked[s]++; return seats[s] },
	}
	commitFilesCache.Range(func(k, _ any) bool { commitFilesCache.Delete(k); return true })
	rs := src.outOfDomainReadings(day)
	got := map[string]float64{}
	var note string
	for _, r := range rs {
		if r.Value == nil {
			t.Fatalf("%s unmeasured: %s", r.Name, r.Note)
		}
		got[r.Name+"|"+r.Labels["domain"]+"|"+r.Labels["touched"]] = *r.Value
		note = r.Note
	}
	want := map[string]float64{
		"line_out_of_domain|coordination|foundation":          1,
		"line_out_of_domain_test_doc|coordination|foundation": 1,
		"line_out_of_domain_commits|coordination|":            1,
		"line_out_of_domain_shared|ui|foundation":             1,
		"line_out_of_domain_unknown_commits||":                1,
	}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
	if !strings.Contains(note, "1 commits by sessions the roster does not hold") || !strings.Contains(note, "1 changed paths have no owner on the map") ||
		!strings.Contains(note, "the path lists of 1 commits may be cut short") {
		t.Fatalf("note %q", note)
	}
	// 2026-12-09, PROD: the roster was read once a commit, 21 seconds a 7-day readout.
	for session, n := range asked {
		if n != 1 {
			t.Fatalf("the roster was asked %d times for %s", n, session)
		}
	}
	if reads.Load() != 3 { // c1, c2, c5: not the stranger's, not the one before the window, c1 once
		t.Fatalf("read %d commits' files", reads.Load())
	}

	// Read again: the paths come from the cache.
	src.outOfDomainReadings(day)
	if reads.Load() != 3 {
		t.Fatalf("read %d commits' files on the second readout", reads.Load())
	}

	// Without the changed paths the readings are unmeasured, not zero.
	src.commitFiles = nil
	for _, r := range src.outOfDomainReadings(day) {
		if r.Status != StatusUnmeasured {
			t.Fatalf("%s without files: %s", r.Name, r.Status)
		}
	}
}

// Origin: same day; the path classes decide what counts in the main value.
// The control: a Go file under a docs-like name is still code.
func TestPathClass(t *testing.T) {
	for p, want := range map[string]string{
		"api/internal/x/y_test.go":         classTest,
		"api/internal/x/testdata/a.json":   classTest,
		"console/src/a.test.ts":            classTest,
		"scripts/laws/test_debt_scan.py":   classTest,
		"k8s/monitoring/rule-tests/a.yaml": classTest,
		"docs/RELEASE.md":                  classDoc,
		"agent-config/CLAUDE.md":           classDoc,
		"config/domain-ownership.json":     classConfig,
		"k8s/monitoring/rules.yaml":        classConfig,
		"api/internal/docsite/handler.go":  classCode,
		"mcp/platform/src/workOrder.ts":    classCode,
	} {
		if got := pathClass(p); got != want {
			t.Fatalf("%s: %s, want %s", p, got, want)
		}
	}
}

// Origin: 2026-12-03, the first readouts on PROD after the release counted
// 194 commits' crossings while 199 were still unread, status ok: the same
// window read a different value a minute later. And three readouts at once
// each read every unread commit from Gitea. While a commit is unread, the
// counts that need its paths are too_few; a commit being read is not read
// again. The control: unknown_commits needs no paths and keeps its value.
func TestOutOfDomainPartialWindowIsNotAValue(t *testing.T) {
	commitFilesCache.Range(func(k, _ any) bool { commitFilesCache.Delete(k); return true })
	day := Window{From: time.Now().Add(-48 * time.Hour).Truncate(time.Hour), To: time.Now().Add(-24 * time.Hour).Truncate(time.Hour)}
	at := day.From.Add(time.Hour)
	release := make(chan struct{})
	var reads atomic.Int32
	src := ledgerSource{
		agentCommits: func(int) ([]AgentCommit, bool) {
			return []AgentCommit{{Repo: "p", SHA: "slow", Session: "s-coord", At: at}, {Repo: "p", SHA: "x", Session: "s-stranger", At: at}}, true
		},
		commitFiles: func(context.Context, string, string) ([]string, bool, bool, error) {
			reads.Add(1)
			<-release
			return []string{"api/internal/catalog/y.go"}, false, true, nil
		},
		pathOwner:   func(_, _ string) ([]string, bool, error) { return []string{"foundation"}, true, nil },
		seatDomains: func(s string) []string { return map[string][]string{"s-coord": {"coordination"}}[s] },
	}
	src.ctx = context.WithValue(context.Background(), sessionDeadlineKey{}, time.Now().Add(20*time.Millisecond))
	for range 3 {
		for _, r := range src.outOfDomainReadings(day) {
			if r.Name == "line_out_of_domain_unknown_commits" {
				if r.Value == nil || *r.Value != 1 {
					t.Fatalf("unknown commits: %+v", r)
				}
				continue
			}
			if r.Status != StatusTooFew || r.Value != nil {
				t.Fatalf("%s with a commit unread: %s %v", r.Name, r.Status, r.Value)
			}
		}
	}
	if n := reads.Load(); n != 1 {
		t.Fatalf("the unread commit was read %d times by three readouts", n)
	}
	close(release)
	for i := 0; i < 100; i++ {
		if _, ok := commitFilesCache.Load("p@slow"); ok {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	src.ctx = context.Background()
	got := false
	for _, r := range src.outOfDomainReadings(day) {
		if r.Name == "line_out_of_domain" && r.Value != nil && *r.Value == 1 {
			got = true
		}
	}
	if !got {
		t.Fatal("once read, the crossing has its value")
	}
}
