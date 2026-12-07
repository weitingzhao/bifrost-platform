package evalreadings

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-02, #850 (LAW-17 四 second paragraph) asks for each gate's
// refusals over 90 days, and the platform's own refusing functions (map rule
// 16, kind refusal) had no record at all, so wall_blocks could not count
// them. One window holds: two rows of one declared wall (counts 3 and 2, two
// actors), a route: wall, a row whose first_at is before the window but was
// posted inside it, and a row posted after the window whose first_at is
// inside it (the per-minute fold posts late).
func TestRefusalReadings(t *testing.T) {
	day := Window{From: time.Date(2026, 12, 3, 6, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 4, 6, 0, 0, 0, time.UTC)}
	at := func(s string) time.Time { v, _ := time.Parse(time.RFC3339, s); return v }
	row := func(posted, first, wall, actor string, status float64, n float64) eventlog.Row {
		return eventlog.Row{Type: refusalType, At: at(posted), Body: map[string]any{
			"wall": wall, "status": status, "actor": actor, "count": n, "first_at": first, "route": "POST /api/v1/x"}}
	}
	rows := []eventlog.Row{
		row("2026-12-03T07:01:00Z", "2026-12-03T07:00:10Z", "assembly.body-cap", "seat:a", 413, 3),
		row("2026-12-03T08:01:00Z", "2026-12-03T08:00:10Z", "assembly.body-cap", "seat:b", 413, 2),
		row("2026-12-03T09:01:00Z", "2026-12-03T09:00:10Z", "route:GET /api/v1/y", "", 401, 7),
		row("2026-12-03T06:00:30Z", "2026-12-03T05:59:50Z", "assembly.body-cap", "seat:a", 413, 100),
		row("2026-12-04T06:00:40Z", "2026-12-04T05:59:30Z", "assembly.write-own", "seat:a", 403, 1),
	}
	var asked [2]time.Time
	src := ledgerSource{
		ofType: func(typ string, from, to time.Time) ([]eventlog.Row, error) {
			if typ != "wall.request.refused" {
				t.Fatalf("read %s", typ)
			}
			asked = [2]time.Time{from, to}
			return rows, nil
		},
		mapStatus: func() ([]byte, error) {
			return []byte(`{"walls":{"list":[{"id":"assembly.body-cap","law":"LAW-5"},{"id":"assembly.write-own","law":"LAW-10 二"}]}}`), nil
		},
	}
	rs, err := src.refusalReadings(day, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !asked[1].After(day.To) {
		t.Fatalf("read up to %v: a row posted after the window's end is missed", asked[1])
	}
	walls, laws := map[string]float64{}, map[string]float64{}
	for _, r := range rs {
		switch r.Name {
		case "wall_blocks":
			if r.Labels["kind"] != "refusal" || r.Definition.Version != WallBlocksDefinitionVersion {
				t.Fatalf("wall_blocks %+v", r)
			}
			walls[r.Labels["wall"]+"|"+r.Labels["seat"]+"|"+r.Labels["status"]] = *r.Value
		case "law_blocks":
			laws[r.Labels["law"]] = *r.Value
			if r.Labels["kind"] != "refusal" || r.Note != "blocks whose wall the map declares with a law: refusal 6 of 13" {
				t.Fatalf("law note %q", r.Note)
			}
		}
	}
	want := map[string]float64{"assembly.body-cap|seat:a|413": 3, "assembly.body-cap|seat:b|413": 2, "route:GET /api/v1/y|anonymous|401": 7, "assembly.write-own|seat:a|403": 1}
	if len(walls) != len(want) {
		t.Fatalf("walls %v", walls)
	}
	for k, v := range want {
		if walls[k] != v {
			t.Fatalf("walls %v, want %v", walls, want)
		}
	}
	if laws["LAW-5"] != 5 || laws["LAW-10"] != 1 || laws[lawUnknown] != 7 || len(laws) != 3 {
		t.Fatalf("laws %v", laws)
	}

	// No row: the refusal count is unmeasured, not a zero (the recorder may
	// not be released); law_blocks, with no block of any kind, is a zero.
	// The three tier readings follow (tiers_test.go).
	empty := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}
	rs, _ = empty.refusalReadings(day, nil)
	if len(rs) != 5 || rs[0].Status != StatusUnmeasured || rs[0].Labels["kind"] != "refusal" || rs[1].Name != "law_blocks" || rs[1].Value == nil || *rs[1].Value != 0 {
		t.Fatalf("empty %+v", rs)
	}

	// The map unreadable: every law unknown, said in the note.
	src.mapStatus = func() ([]byte, error) { return nil, errors.New("down") }
	rs, _ = src.refusalReadings(day, nil)
	for _, r := range rs {
		if r.Name == "law_blocks" && (r.Labels["law"] != lawUnknown || !strings.HasPrefix(r.Note, "the map has kept no status yet: every law is unknown; ")) {
			t.Fatalf("map down %+v", r)
		}
	}
}

// Origin: 2026-12-03, I11 (#850, LAW-17 four): the other gates' blocks are
// counted by law too, each naming its wall through the map's blocks_as. One
// window holds a refusal, a landing refusal and a CI failure the map maps to
// walls with laws, a PROD refusal it maps to a wall with no law, and a CI
// failure no blocks_as label names. A wall with a law that no label names
// and that did not refuse is said in the note.
func TestLawBlocksEveryKind(t *testing.T) {
	day := Window{From: time.Date(2026, 12, 3, 6, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 4, 6, 0, 0, 0, time.UTC)}
	src := ledgerSource{
		ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) {
			return []eventlog.Row{{Type: refusalType, At: day.From.Add(time.Hour), Body: map[string]any{
				"wall": "assembly.body-cap", "status": 413.0, "actor": "seat:a", "count": 2.0, "first_at": day.From.Add(time.Hour).Format(time.RFC3339)}}}, nil
		},
		mapStatus: func() ([]byte, error) {
			return []byte(`{"walls":{"list":[{"id":"assembly.body-cap","law":"LAW-5"},{"id":"land.trailers","law":"LAW-10 五"},{"id":"ci.go-test","law":"LAW-9"},{"id":"prod.hold"},{"id":"quiet.wall","law":"LAW-3"}],
				"blocks_as":{"land_refused:missing-trailer":"land.trailers","ci_red:test-api":"ci.go-test","prod_refused:ci_full_missing":"prod.hold"}}}`), nil
		},
	}
	blocks := []wallBlock{
		{kind: "land_refused", wall: "missing-trailer"},
		{kind: "land_refused", wall: "missing-trailer"},
		{kind: "ci_red", wall: "test-api"},
		{kind: "ci_red", wall: "test-console"},
		{kind: "prod_refused", wall: "ci_full_missing"},
	}
	rs, err := src.refusalReadings(day, blocks)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]float64{}
	var note string
	for _, r := range rs {
		if r.Name == "law_blocks" {
			got[r.Labels["law"]+"|"+r.Labels["kind"]] = *r.Value
			note = r.Note
			if r.Definition.Version != LawBlocksDefinitionVersion {
				t.Fatalf("version %s", r.Definition.Version)
			}
		}
	}
	want := map[string]float64{"LAW-5|refusal": 2, "LAW-10|land_refused": 2, "LAW-9|ci_red": 1, lawUnknown + "|ci_red": 1, lawUnknown + "|prod_refused": 1}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
	// assembly.body-cap and quiet.wall carry a law and no label.
	if note != "blocks whose wall the map declares with a law: ci_red 1 of 2, land_refused 2 of 2, prod_refused 0 of 1, refusal 2 of 2; 2 walls with a law are named by no blocks_as label: they are counted here only when they refuse" {
		t.Fatalf("note %q", note)
	}

	// Over 92 days: not computed.
	long := Window{From: day.To.Add(-93 * 24 * time.Hour), To: day.To}
	for _, r := range mustRefusals(t, src, long, blocks) {
		if r.Name == "law_blocks" && r.Status != StatusUnmeasured {
			t.Fatalf("long window %+v", r)
		}
	}
}

// Origin: 1-plan/I15, decided 2026-12-06 (letter m_01M9746K9Y): a superseded
// landing, a closed pull request, a timed-out or unrecorded CI run stop no
// one; they read law not_a_wall, apart from unknown, and the note says how
// many. A label the map claims for a wall keeps that wall's law.
func TestLawBlocksNotAWall(t *testing.T) {
	day := Window{From: time.Date(2026, 12, 6, 6, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 7, 6, 0, 0, 0, time.UTC)}
	src := ledgerSource{
		ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil },
		mapStatus: func() ([]byte, error) {
			return []byte(`{"walls":{"list":[{"id":"landing.ci-green","law":"LAW-17 二"}],"blocks_as":{"land_refused:ci-red":"landing.ci-green"}}}`), nil
		},
	}
	blocks := []wallBlock{
		{kind: "land_refused", wall: "superseded"},
		{kind: "land_refused", wall: "superseded"},
		{kind: "land_refused", wall: "pull-request-closed"},
		{kind: "land_refused", wall: "ci-red"},
		{kind: "land_refused", wall: "rebase-conflict"},
		{kind: "ci_red", wall: "reason:PipelineRunTimeout"},
		{kind: "ci_red", wall: "unrecorded"},
		{kind: "deliver_failed", wall: "bifrost-deliver-platform/build-platform-console"},
		{kind: "deliver_failed", wall: "bifrost-deliver-platform-prod/rollout"},
	}
	got := map[string]float64{}
	var note string
	for _, r := range mustRefusals(t, src, day, blocks) {
		if r.Name == "law_blocks" {
			got[r.Labels["law"]+"|"+r.Labels["kind"]] = *r.Value
			note = r.Note
		}
	}
	want := map[string]float64{lawNotAWall + "|land_refused": 3, "LAW-17|land_refused": 1, lawUnknown + "|land_refused": 1, lawNotAWall + "|ci_red": 2,
		lawNotAWall + "|deliver_failed": 1, lawUnknown + "|deliver_failed": 1}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
	if !strings.Contains(note, "ci_red 0 of 2 (2 not a wall)") || !strings.Contains(note, "land_refused 1 of 5 (3 not a wall)") {
		t.Fatalf("note %q", note)
	}
}

func mustRefusals(t *testing.T, s ledgerSource, w Window, b []wallBlock) []Reading {
	t.Helper()
	rs, err := s.refusalReadings(w, b)
	if err != nil {
		t.Fatal(err)
	}
	return rs
}
