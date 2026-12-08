package ledger

import (
	"slices"
	"testing"
	"time"
)

// Origin: 5-approvals/I48 (the coordinator's reorganisation v5, 2026-12-07):
// the metrics line records two buffers from the ledger, overdue
// verifications by who owes them and how long Backlog items wait, by where
// they came from. Controls: an archived verification and one counted twice
// (open and done) count once or not at all; an item that left a round waits
// from then, one never in a round from its first write.
func TestBuffersCountOverdueChecksAndClassBacklogItems(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	now := t0.Add(72 * time.Hour)
	v := func(id, state, verifier, archived string) ItemView {
		return ItemView{ID: id, Kind: KindVerification, Archived: archived, State: State{Check: &CheckView{State: state, Verifier: verifier}}}
	}
	d := LineDetail{
		Items:   []ItemView{v("l/V1", CheckOverdue, "12-audit", ""), v("l/V2", CheckOverdue, "l", ""), v("l/V3", "met", "l", ""), v("l/V4", CheckOverdue, "l", "put away")},
		Backlog: Backlog{Count: 3, IDs: []string{"l/I1", "l/I2", "l/I3"}},
	}
	d.Done.every = []ItemView{v("l/V1", CheckOverdue, "12-audit", "")}
	ver := func(id, round string, at time.Time, refs ...string) Version {
		return Version{Entry: Entry{ID: id, Line: "l", Kind: KindItem, Title: id, Round: round, Refs: refs}, At: at}
	}
	all := map[string][]Version{
		"l/I1": {ver("l/I1", "l/R1", t0), ver("l/I1", "", t0.Add(24*time.Hour))},
		"l/I2": {ver("l/I2", "", t0.Add(48*time.Hour), "sha256:abc")},
		"l/I3": {ver("l/I3", "", t0)},
	}
	latest := map[string]Version{
		"l/I1": all["l/I1"][1], "l/I2": all["l/I2"][0], "l/I3": all["l/I3"][0],
		"l/V1": {Entry: Entry{ID: "l/V1", Line: "l", Kind: KindVerification, Title: "v", FixedBy: []string{"l/I1"}}},
	}
	lb := bufferOf("l", d, latest, all, now)
	if lb.Checks[CheckOverdue] != 2 || lb.Checks["met"] != 1 || !slices.Equal(lb.Overdue, []string{"l/V1", "l/V2"}) || lb.OverdueBy["12-audit"] != 1 || lb.OverdueBy["l"] != 1 {
		t.Fatalf("checks: %+v", lb)
	}
	want := []BacklogWait{
		{ID: "l/I1", Class: BacklogFromVerification, Since: t0.Add(24 * time.Hour), WaitHours: 48},
		{ID: "l/I2", Class: BacklogFromAudit, Since: t0.Add(48 * time.Hour), WaitHours: 24},
		{ID: "l/I3", Class: BacklogOther, Since: t0, WaitHours: 72},
	}
	if !slices.Equal(lb.Backlog, want) {
		t.Fatalf("backlog = %+v", lb.Backlog)
	}
}
