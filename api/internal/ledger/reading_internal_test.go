package ledger

import (
	"encoding/json"
	"reflect"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/canon"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// 2026-12-02: the CI line's put_ledger_entry with reading target 0.95 got
// HTTP 500: canonical JSON takes no floats, and the body carried 0.95. A
// fractional target is stored as its decimal string and read back as the
// number; better and labels survive the round trip.
func TestFractionalTargetIsCanonicalAndRoundTrips(t *testing.T) {
	r := &ReadingRef{Source: "evaluation", Name: "ci_success_ratio", Target: 0.95, Better: "higher", Labels: map[string]string{"pipeline": "land"}}
	e := Entry{ID: "11-station/S2", Line: "11-station", Kind: KindStandard, Title: "x", Reading: r}
	if err := e.check(); err != nil {
		t.Fatalf("validate: %v", err)
	}
	b := e.body()
	if _, err := canon.Sum(b); err != nil {
		t.Fatalf("body is not canonical: %v", err)
	}
	raw, _ := json.Marshal(b)
	parsed, err := canon.Parse(raw)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	got := fromRow(eventlog.Row{Body: parsed.(map[string]any)})
	if !reflect.DeepEqual(got.Reading, r) {
		t.Fatalf("round trip: got %+v want %+v", got.Reading, r)
	}
}

// Origin as above: ci_success_ratio is better when higher; 0.97 against a
// target of 0.95 had read warn "over the target".
func TestReadingMetFollowsBetter(t *testing.T) {
	hi := ReadingRef{Target: 0.95, Better: "higher"}
	lo := ReadingRef{Target: 0}
	if !hi.Met(0.97) || hi.Met(0.9) || !lo.Met(0) || lo.Met(5) {
		t.Fatal("Met ignores the direction")
	}
	for _, bad := range []ReadingRef{{Source: "evaluation", Name: "x", Better: "up"}, {Source: "evaluation", Name: "x", Labels: map[string]string{"": "a"}}} {
		e := Entry{ID: "11-station/S3", Line: "11-station", Kind: KindStandard, Title: "x", Reading: &bad}
		if e.check() == nil {
			t.Fatalf("accepted %+v", bad)
		}
	}
}
