package evalreadings

import (
	"errors"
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
		return eventlog.Row{Type: "wall.refused", At: at(posted), Body: map[string]any{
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
			if typ != "wall.refused" {
				t.Fatalf("read %s", typ)
			}
			asked = [2]time.Time{from, to}
			return rows, nil
		},
		mapStatus: func() ([]byte, error) {
			return []byte(`{"walls":{"list":[{"id":"assembly.body-cap","law":"LAW-5"},{"id":"assembly.write-own","law":"LAW-10 二"}]}}`), nil
		},
	}
	rs, err := src.refusalReadings(day)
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
			if r.Note != "6 of 13 refusals have a wall the map declares with a law" {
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

	// No row: unmeasured, not a zero (the recorder may not be released).
	empty := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}
	rs, _ = empty.refusalReadings(day)
	if len(rs) != 2 || rs[0].Status != StatusUnmeasured || rs[1].Status != StatusUnmeasured || rs[0].Labels["kind"] != "refusal" {
		t.Fatalf("empty %+v", rs)
	}

	// The map unreadable: every law unknown, said in the note.
	src.mapStatus = func() ([]byte, error) { return nil, errors.New("down") }
	rs, _ = src.refusalReadings(day)
	for _, r := range rs {
		if r.Name == "law_blocks" && (r.Labels["law"] != lawUnknown || r.Note != "the map has kept no status yet: every law is unknown") {
			t.Fatalf("map down %+v", r)
		}
	}
}
