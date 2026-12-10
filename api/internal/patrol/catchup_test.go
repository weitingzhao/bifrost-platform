package patrol

import (
	"context"
	"testing"
	"time"
)

// A restart at a skill's slot must not cost a whole period (2026-12-09: two
// rollouts at minute 5 fired BifrostMaintainerPatrolFleetDriftStale).
func TestCatchUpRunsASlotMissedByARestart(t *testing.T) {
	// The fixture's fleet-drift-scan is daily at 03:00.
	for _, tc := range []struct {
		name    string
		runs    []PatrolRun // newest first
		wantRun bool
	}{
		{"missed", []PatrolRun{{Result: ResultSuccess, StartedAt: "2026-08-08T03:00:00Z"}}, true},
		{"cut short by the restart", []PatrolRun{
			{Result: ResultRunning, StartedAt: "2026-08-09T03:00:00Z"},
			{Result: ResultSuccess, StartedAt: "2026-08-08T03:00:00Z"},
		}, true},
		{"already ran", []PatrolRun{{Result: ResultSuccess, StartedAt: "2026-08-09T03:00:00Z"}}, false},
		{"no history", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			writeFixtureSkills(t, dir)
			now := time.Date(2026, 8, 9, 3, 0, 30, 0, time.UTC)
			ran := 0
			h, err := NewHandlerWithOptions(HandlerOptions{
				SkillsDir: dir,
				StateDir:  t.TempDir(),
				Dispatcher: dispatchFunc(func(context.Context, PatrolSkill, Trigger, string) dispatchOutcome {
					ran++
					return dispatchOutcome{Result: ResultSuccess, Status: StatusCompleted}
				}),
				Now:      func() time.Time { return now },
				SyncScan: true,
			})
			if err != nil {
				t.Fatal(err)
			}
			for i := len(tc.runs) - 1; i >= 0; i-- {
				r := tc.runs[i]
				r.SkillID = "fleet-drift-scan"
				if err := h.store.AppendRun(r); err != nil {
					t.Fatal(err)
				}
			}
			h.catchUp()
			h.scanDue()
			if ran != 0 {
				t.Fatalf("ran %d before the delay", ran)
			}
			now = now.Add(catchUpDelay)
			h.scanDue()
			h.scanDue()
			want := 0
			if tc.wantRun {
				want = 1
			}
			if ran != want {
				t.Fatalf("ran %d, want %d", ran, want)
			}
		})
	}
}
