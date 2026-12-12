package catalog

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"
)

// Origin: 0-2-catalog/I39, task m_01M98T5922 from 8-4-cadence (12-07): the map
// shows which sessions change another domain's files and which share a
// domain at the same time, record only.

type overlapFixture struct {
	commits []OverlapCommit
	files   map[string][]string
	reads   int
}

func (f *overlapFixture) inputs() OverlapInputs {
	seats := map[string]Seat{
		"s1": {Seat: "1-plan", Domain: "plan"},
		"s2": {Seat: "2-lineage", Domain: "lineage"},
	}
	return OverlapInputs{
		Commits: func(int) []OverlapCommit { return f.commits },
		Files: func(_ context.Context, repo, sha string) ([]string, bool, bool, error) {
			f.reads++
			p, ok := f.files[sha]
			return p, false, ok, nil
		},
		SeatOf: func(s string) (Seat, bool) { st, ok := seats[s]; return st, ok },
	}
}

func overlapScanner(t *testing.T, now time.Time) *Scanner {
	t.Helper()
	s := scanned(t, "api/internal/a/a.go", "api/internal/m/m.go", "api/internal/b/b.go")
	s.Now = func() time.Time { return now }
	return s
}

func newOverlapFixture(t0 time.Time) *overlapFixture {
	return &overlapFixture{
		commits: []OverlapCommit{
			{Repo: "r", SHA: "c1", Session: "s1", At: t0},
			{Repo: "r", SHA: "c2", Session: "s2", At: t0.Add(time.Hour)},
			{Repo: "r", SHA: "c3", Session: "s3", At: t0.Add(2 * time.Hour)},
			{Repo: "r", SHA: "c4", Session: "s1", At: t0.Add(3 * time.Hour)},
			{Repo: "r", SHA: "c4", Session: "s1", At: t0.Add(3 * time.Hour)}, // listed twice
		},
		files: map[string][]string{
			// own (plan), shared with its own (plan+lineage), no row
			"c1": {"api/internal/a/a.go", "api/internal/m/m.go", "api/internal/b/b.go"},
			"c2": {"api/internal/a/a.go"}, // lineage's session in plan's package
			"c3": {"api/internal/a/a.go"}, // unseated: crosses nothing
			"c4": {"api/internal/a/a.go"},
		},
	}
}

func TestOverlapCountsCrossingsBySessionAndSharedSpansByDomain(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	s := overlapScanner(t, t0.Add(24*time.Hour))
	f := newOverlapFixture(t0)
	doc := s.overlap(context.Background(), f.inputs(), OverlapDays, &overlapFiles{}, 100)

	if doc.partial || doc.Totals.Commits != 4 || doc.Totals.CommitsUnread != 0 {
		t.Fatalf("totals %+v partial %v notes %v", doc.Totals, doc.partial, doc.Notes)
	}
	by := map[string]OverlapSession{}
	for _, x := range doc.Sessions {
		by[x.Session] = x
	}
	if x := by["s1"]; x.Seat != "1-plan" || x.Commits != 2 || x.Files != 4 || x.OutOfDomain != 0 || x.Unperceived != 1 {
		t.Errorf("s1: %+v", x)
	}
	if x := by["s2"]; x.OutOfDomain != 1 || len(x.Touched) != 1 || x.Touched[0].Domain != "plan" || x.Touched[0].Samples[0] != "r:api/internal/a/a.go" {
		t.Errorf("s2: %+v", x)
	}
	if x := by["s3"]; x.Seat != "" || x.OutOfDomain != 0 {
		t.Errorf("s3 unseated: %+v", x)
	}
	if doc.Sessions[0].Session != "s2" {
		t.Errorf("the crossing session first: %s", doc.Sessions[0].Session)
	}
	if doc.Totals.SessionsCrossing != 1 || doc.Totals.OutOfDomainFiles != 1 || doc.Totals.SessionsUnseated != 1 || doc.Totals.DomainsShared != 1 {
		t.Errorf("totals %+v", doc.Totals)
	}

	var plan OverlapDomain
	for _, d := range doc.Domains {
		if d.Domain == "plan" {
			plan = d
		}
	}
	// s1 spans 10:00-13:00 on plan; s2 (11:00) and s3 (12:00) fall in it and
	// not in each other's.
	if len(plan.Sessions) != 3 || len(plan.Overlaps) != 2 {
		t.Fatalf("plan: %+v", plan)
	}
	for _, p := range plan.Overlaps {
		if p.A != "s1" || (p.B != "s2" && p.B != "s3") || !p.From.Equal(p.To) {
			t.Errorf("pair %+v", p)
		}
	}
	for _, u := range plan.Sessions {
		if u.Session == "s2" && u.Own {
			t.Errorf("s2 is not plan's own: %+v", u)
		}
	}
}

func TestOverlapReadsEachCommitOnceWithinABudget(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	s := overlapScanner(t, t0.Add(24*time.Hour))
	f := newOverlapFixture(t0)
	kept := &overlapFiles{}
	doc := s.overlap(context.Background(), f.inputs(), OverlapDays, kept, 1)
	if !doc.partial || doc.Totals.CommitsUnread != 3 || f.reads != 1 || len(doc.Notes) == 0 {
		t.Fatalf("first build: reads %d totals %+v", f.reads, doc.Totals)
	}
	doc = s.overlap(context.Background(), f.inputs(), OverlapDays, kept, 10)
	if doc.partial || f.reads != 4 {
		t.Fatalf("second build reads only the rest: reads %d totals %+v", f.reads, doc.Totals)
	}
	// A shorter window asks Gitea nothing and drops nothing kept.
	doc = s.overlap(context.Background(), f.inputs(), 1, kept, 0)
	if f.reads != 4 || len(kept.paths) != 4 {
		t.Fatalf("days=1: reads %d kept %d", f.reads, len(kept.paths))
	}
}

func TestOverlapLeavesOutCommitsBeforeTheWindow(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	s := overlapScanner(t, t0.Add(8*24*time.Hour))
	f := newOverlapFixture(t0)
	f.commits = append(f.commits, OverlapCommit{Repo: "r", SHA: "c5", Session: "s2", At: t0.Add(7*24*time.Hour + time.Hour)})
	f.files["c5"] = []string{"api/internal/a/a.go"}
	doc := s.overlap(context.Background(), f.inputs(), OverlapDays, &overlapFiles{}, 10)
	if doc.Totals.Commits != 1 || f.reads != 1 {
		t.Fatalf("totals %+v reads %d", doc.Totals, f.reads)
	}
}

func TestOverlapRouteServesFromMemoryAndFilters(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	s := overlapScanner(t, t0.Add(24*time.Hour))
	f := newOverlapFixture(t0)
	rt := NewOverlapRoute(s, f.inputs())
	get := func(q string) Overlap {
		t.Helper()
		w := httptest.NewRecorder()
		rt.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/overlap"+q, nil))
		if w.Code != 200 {
			t.Fatalf("%s: %d %s", q, w.Code, w.Body.String())
		}
		var o Overlap
		if err := json.Unmarshal(w.Body.Bytes(), &o); err != nil {
			t.Fatal(err)
		}
		return o
	}
	if o := get(""); len(o.Sessions) != 3 || o.Totals.Commits != 4 {
		t.Fatalf("whole: %+v", o.Totals)
	}
	reads := f.reads
	if o := get("?session=thread:s2"); len(o.Sessions) != 1 || o.Sessions[0].Session != "s2" || len(o.Domains) != 1 || o.Domains[0].Domain != "plan" {
		t.Errorf("session filter: %+v %+v", o.Sessions, o.Domains)
	}
	if o := get("?domain=lineage"); len(o.Domains) != 1 || len(o.Sessions) != 1 || o.Sessions[0].Session != "s1" {
		t.Errorf("domain filter: %+v %+v", o.Sessions, o.Domains)
	}
	if f.reads != reads {
		t.Errorf("a fresh answer read Gitea again: %d -> %d", reads, f.reads)
	}
	w := httptest.NewRecorder()
	rt.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/overlap?days=99", nil))
	if w.Code != 400 {
		t.Errorf("days=99: %d", w.Code)
	}
}

// m_01M9E7T7EY: after a release the paths are read from what was kept, and
// the wiring every line edits is no crossing.
func TestOverlapKeepsThePathsAcrossARestart(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	s := overlapScanner(t, t0.Add(24*time.Hour))
	f := newOverlapFixture(t0)
	s.overlap(context.Background(), f.inputs(), OverlapDays, &overlapFiles{}, 100)
	doc := s.overlap(context.Background(), f.inputs(), OverlapDays, &overlapFiles{}, 1)
	if f.reads != 4 || doc.Totals.CommitsUnread != 0 || doc.Totals.OutOfDomainFiles != 1 {
		t.Fatalf("reads %d totals %+v", f.reads, doc.Totals)
	}
	for p, want := range map[string]bool{"api/internal/server/mount_x.go": true, "api/internal/server/testdata/route_y.json": true,
		"config/domain-ownership.json": true, "api/internal/owner/assembly/ports.go": true, "mcp/platform/src/registerCi.ts": true,
		"api/internal/server/server.go": false, "api/internal/a/a.go": false} {
		if everyonesFile(p) != want {
			t.Errorf("%s: %v", p, !want)
		}
	}
}

// m_01M9F9F9WT: the card shows whether the lines keep to their domains day by
// day; a line's own block in ui's directory read as a crossing.
func TestOverlapCountsByDayAndLeavesOutALinesOwnPart(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	s := overlapScanner(t, t0.Add(48*time.Hour))
	f := newOverlapFixture(t0)
	f.commits = append(f.commits, OverlapCommit{Repo: "r", SHA: "c5", Session: "s1", At: t0.Add(19 * time.Hour)}) // 23:00 in Chicago
	f.files["c5"] = []string{"api/internal/a/a.go"}
	f.commits = append(f.commits, OverlapCommit{Repo: "r", SHA: "c6", Session: "s2", At: t0.Add(21 * time.Hour)}) // past midnight
	f.files["c6"] = []string{"api/internal/a/a.go"}
	doc := s.overlap(context.Background(), f.inputs(), OverlapDays, &overlapFiles{}, 100)
	want := []OverlapDay{{Day: "2026-12-07", Files: 6, OutOfDomainFiles: 1, UnperceivedFiles: 1, Sessions: 2, SessionsCrossing: 1},
		{Day: "2026-12-08", Files: 1, OutOfDomainFiles: 1, Sessions: 1, SessionsCrossing: 1}}
	if !reflect.DeepEqual(doc.Days, want) || doc.Totals.Files != 7 || doc.Totals.OutOfDomainFiles != 2 || doc.Totals.UnperceivedFiles != 1 {
		t.Errorf("days %+v totals %+v", doc.Days, doc.Totals)
	}

	files := map[string]string{
		briefDir + "pgBlock.ts":    "export const PG = defineBlocks(\n  'pg',\n)",
		briefDir + "mailBlocks.ts": "defineBlocks('mail', 'gone')",
		briefDir + "helper.ts":     "export const x = 'pg'",
	}
	tr := Tree{Read: func(p string) ([]byte, bool, error) { b, ok := files[p]; return []byte(b), ok, nil }}
	for p := range files {
		tr.Files = append(tr.Files, p)
	}
	_ = s.kept().Write(keptUIBlocks, []byte(`{"repo":"r"}`))
	s.keepBlockFiles(tr, "lobby/ui-blocks.json", []UIBlock{{ID: "pg", Line: "1-plan"}, {ID: "mail", Line: "8-2"}})
	lines := s.blockFiles()
	for p, want := range map[string]bool{briefDir + "pgBlock.ts": true, briefDir + "__tests__/pgBlock.test.ts": true, briefDir + "__tests__/pg.test.ts": true,
		briefDir + "mailBlocks.ts": false, briefDir + "helper.ts": false,
		"agent-config/charters/cards/1-plan.yaml": true, "agent-config/charters/cards/2-lineage.yaml": false} {
		if got := ownPart("1-plan", "r", p, lines); got != want {
			t.Errorf("%s: %v", p, got)
		}
	}
	if ownPart("1-plan", "other", briefDir+"pgBlock.ts", lines) || !ownPart("8-2", "r", briefDir+"mailBlocks.ts", lines) {
		t.Errorf("the repository and the line count: %v", lines)
	}
}

// m_01M9FA3FQA: the card says what share is the aim. An old sum reads
// unmeasured, not as today's.
func TestS21IsTheShareOfFilesOutOfDomain(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	now := t0.Add(24 * time.Hour)
	s := overlapScanner(t, now)
	s.Now = func() time.Time { return now }
	if r := s.outOfDomainRow(); r.Measured || r.Value != nil {
		t.Errorf("nothing kept: %+v", r)
	}
	s.keepOverlapSum(s.overlap(context.Background(), newOverlapFixture(t0).inputs(), OverlapDays, &overlapFiles{}, 100))
	if r := s.outOfDomainRow(); !r.Measured || *r.Value != 20 || *r.Of != 5 || r.Target != 5 || r.Why != "1 of 5 files; 2-lineage in plan: 1" {
		t.Errorf("%+v", r)
	}
	now = now.Add(25 * time.Hour)
	if r := s.outOfDomainRow(); r.Measured {
		t.Errorf("a day old: %+v", r)
	}
}

// The brief's modules sit beside the registry file, in bifrost-platform's
// lobby/ or at the root of the Lobby's own repository (m_01M9MP91FA).
var briefDir = briefDirOf("lobby/ui-blocks.json")

func TestBriefDirFollowsTheRegistry(t *testing.T) {
	for file, want := range map[string]string{"lobby/ui-blocks.json": "lobby/src/pages/brief/", "ui-blocks.json": "src/pages/brief/"} {
		if got := briefDirOf(file); got != want {
			t.Errorf("%s: %s, want %s", file, got, want)
		}
	}
}

// m_01M9MPY3FB: after a restart the last whole answer kept is served at
// once; the first request does not wait for a build.
func TestOverlapRouteServesTheKeptAnswerAfterARestart(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	s := overlapScanner(t, t0.Add(24*time.Hour))
	f := newOverlapFixture(t0)
	get := func(rt OverlapRoute) Overlap {
		t.Helper()
		w := httptest.NewRecorder()
		rt.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/overlap", nil))
		var o Overlap
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &o) != nil {
			t.Fatalf("%d %s", w.Code, w.Body.String())
		}
		return o
	}
	first := get(NewOverlapRoute(s, f.inputs()))
	reads := f.reads
	// The restarted platform would count one more commit if it built.
	f.commits = append(f.commits, OverlapCommit{Repo: "r", SHA: "c9", Session: "s2", At: t0.Add(2 * time.Hour)})
	f.files["c9"] = []string{"api/internal/a/a.go"}
	again := get(NewOverlapRoute(s, f.inputs()))
	if f.reads != reads || again.Totals.Commits != first.Totals.Commits || !again.ReadAt.Equal(first.ReadAt) {
		t.Fatalf("restart: reads %d -> %d, totals %+v, read_at %v want %v", reads, f.reads, again.Totals, again.ReadAt, first.ReadAt)
	}
}
