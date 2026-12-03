package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-03, LAW-17 六 4 (map rule 22, platform f54cf85f): a check
// declared a probe that shows up in the block records is read as a block.
// One window holds a refusal and a CI failure on walls the map reads as
// probes, a refusal and a landing refusal on blocks (the control: not
// counted), and a CI failure no blocks_as label names.
func TestProbeInBlockRecordsIsATierMismatch(t *testing.T) {
	day := Window{From: time.Date(2026, 12, 3, 6, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 4, 6, 0, 0, 0, time.UTC)}
	refused := func(wall string, n float64) eventlog.Row {
		return eventlog.Row{Type: refusalType, At: day.From.Add(time.Hour), Body: map[string]any{
			"wall": wall, "status": 403.0, "actor": "seat:a", "count": n, "first_at": day.From.Add(time.Hour).Format(time.RFC3339)}}
	}
	src := func(status string) ledgerSource {
		return ledgerSource{
			ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) {
				return []eventlog.Row{refused("probe.size", 3), refused("block.auth", 1)}, nil
			},
			mapStatus: func() ([]byte, error) { return []byte(status), nil },
		}
	}
	tiered := `{"walls":{"list":[{"id":"probe.size","law":"LAW-17","tier":"probe"},{"id":"probe.lint","law":"LAW-9","tier":"probe"},{"id":"block.auth","law":"CORE-1","tier":"block"},{"id":"land.trailers","law":"LAW-10","tier":"block"}],
		"blocks_as":{"ci_red:lint":"probe.lint","land_refused:missing-trailer":"land.trailers"}}}`
	blocks := []wallBlock{{kind: "ci_red", wall: "lint"}, {kind: "ci_red", wall: "lint"}, {kind: "land_refused", wall: "missing-trailer"}, {kind: "ci_red", wall: "test-console"}}
	rs, err := src(tiered).refusalReadings(day, blocks)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]float64{}
	probes := 0
	for _, r := range rs {
		switch r.Name {
		case "wall_tier_mismatch":
			if r.Value == nil || r.Definition.Version != TierDefinitionVersion {
				t.Fatalf("mismatch %+v", r)
			}
			got[r.Labels["wall"]+"|"+r.Labels["kind"]] = *r.Value
		case "probe_hits", "probe_misses":
			probes++
			if r.Status != StatusUnmeasured {
				t.Fatalf("%s is measured with no record source: %+v", r.Name, r)
			}
		}
	}
	want := map[string]float64{"probe.size|refusal": 3, "probe.lint|ci_red": 2}
	if len(got) != len(want) || probes != 2 {
		t.Fatalf("got %v (probe readings %d), want %v", got, probes, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("got %v, want %v", got, want)
		}
	}

	// A map with no tier yet says so instead of a zero.
	for _, r := range mustRefusals(t, src(`{"walls":{"list":[{"id":"probe.size","law":"LAW-17"}],"blocks_as":{}}}`), day, blocks) {
		if r.Name == "wall_tier_mismatch" && (r.Status != StatusUnmeasured || r.Value != nil) {
			t.Fatalf("untiered map %+v", r)
		}
	}
	// Probes that stopped no one: a measured zero.
	none := `{"walls":{"list":[{"id":"probe.quiet","law":"LAW-17","tier":"probe"},{"id":"block.auth","law":"CORE-1","tier":"block"}],"blocks_as":{}}}`
	for _, r := range mustRefusals(t, src(none), day, nil) {
		if r.Name == "wall_tier_mismatch" && (r.Value == nil || *r.Value != 0) {
			t.Fatalf("quiet probes %+v", r)
		}
	}
}
