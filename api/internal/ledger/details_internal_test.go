package ledger

import (
	"context"
	"testing"
	"time"
)

// Origin: 2026-12-03, PROD GET /agentrt/ledger/lines averaged 3.3 s (p95
// 9.3 s) because every line's evidence was read one line after another. The
// lines are read side by side: four lines whose evidence takes 200 ms each
// come back in well under the 800 ms a serial read takes, in name order.
func TestDetailsReadTheLinesSideBySide(t *testing.T) {
	names := []string{"a-line", "b-line", "c-line", "d-line"}
	latest := map[string]Version{}
	for _, n := range names {
		id := n + "/I1"
		latest[id] = Version{Entry: Entry{ID: id, Line: n, Kind: KindItem, Title: "x"}}
	}
	rt := Routes{Evidence: Evidence{Live: func(ctx context.Context, line string) (Liveness, error) {
		time.Sleep(200 * time.Millisecond)
		return Liveness{Thread: "thread:" + line}, nil
	}}}
	start := time.Now()
	got := rt.details(context.Background(), names, latest, map[string][]Version{}, nil)
	if took := time.Since(start); took > 600*time.Millisecond {
		t.Fatalf("four lines took %v: read one after another", took)
	}
	for i, d := range got {
		if d.ID != names[i] || d.Liveness.Thread != "thread:"+names[i] {
			t.Fatalf("line %d is %q (%q), want %q", i, d.ID, d.Liveness.Thread, names[i])
		}
	}
}
