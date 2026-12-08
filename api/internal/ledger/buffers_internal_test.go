package ledger

import (
	"context"
	"slices"
	"testing"
	"time"
)

// Origin: 5-approvals/I48 (the coordinator's reorganisation v5, 2026-12-07):
// the metrics line records two buffers from the ledger, overdue
// verifications by who owes them and how long Backlog items wait, by where
// they came from. Controls: an archived verification does not count; an
// item that left a round waits from then, one never in a round from its
// first write.
func TestBuffersCountOverdueChecksAndClassBacklogItems(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	now := t0.Add(72 * time.Hour)
	v := func(id, state, verifier, archived string) ItemView {
		return ItemView{ID: id, Kind: KindVerification, Archived: archived, State: State{Check: &CheckView{State: state, Verifier: verifier}}}
	}
	d := LineDetail{
		Verifications: []ItemView{v("l/V1", CheckOverdue, "12-audit", ""), v("l/V2", CheckOverdue, "l", ""), v("l/V3", "met", "l", ""), v("l/V4", CheckOverdue, "l", "put away")},
		Backlog:       Backlog{Count: 3, IDs: []string{"l/I1", "l/I2", "l/I3"}},
	}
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

// Origin: 2026-12-08 00:47 CT, PROD's first ledger.verify.daily buffers read
// buffer_verify_overdue 0 with no check counted on any line: bufferOf read
// verifications off a page's items, where a page never puts them (they are
// on Verifications), and the test above built the page by hand. This one
// goes through the page itself. Also Govern's ask (m_01M9AHY1FFTHWNHA9TXNSVHNDP,
// 12-audit's measure): across lines, the verifications concluded 部分 whose
// fixed_by is not delivered. Controls: 部分 with its fix delivered, 没达到,
// and one not yet due are not partly_unfixed.
func TestLinePageChecksReachBuffersAndPartlyUnfixed(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	verdicts := map[string]string{"l/V1": auditPartly, "l/V2": auditPartly, "l/V3": auditMissed, "l/V5": auditPartly}
	rt := Routes{Evidence: Evidence{Now: func() time.Time { return now }, Audit: func(_ context.Context, id string) (Verdict, bool, error) {
		if v, ok := verdicts[id]; ok {
			return Verdict{Verdict: v, At: now}, true, nil
		}
		return Verdict{}, false, nil
	}}}
	live := []Commit{
		{Repo: "p", SHA: "a", Work: []string{"W1"}, Landed: true, ProdAt: now.Add(-72 * time.Hour)},
		{Repo: "p", SHA: "b", Work: []string{"W3"}, Landed: true, ProdAt: now.Add(-time.Hour)},
	}
	item := func(id, work string) Version {
		return Version{Entry: Entry{ID: id, Line: "l", Kind: KindItem, Title: id, Work: []string{work}}}
	}
	check := func(id, after string, fixedBy ...string) Version {
		return Version{Entry: Entry{ID: id, Line: "l", Kind: KindVerification, Title: id, Verifies: []string{"l/I1"}, How: HowAudit, After: after, FixedBy: fixedBy}}
	}
	latest := map[string]Version{
		"l/I1": item("l/I1", "W1"), "l/I2": item("l/I2", "W2"), "l/I3": item("l/I3", "W3"),
		"l/V1": check("l/V1", "1h", "l/I2"), // 部分, fix not delivered
		"l/V2": check("l/V2", "1h", "l/I3"), // 部分, fix delivered
		"l/V3": check("l/V3", "1h"),         // 没达到
		"l/V4": check("l/V4", "1h"),         // no conclusion, past due and grace
		"l/V5": check("l/V5", "1h"),         // 部分, names no fix
		"l/V6": check("l/V6", "9d"),         // not due
	}
	details := rt.details(context.Background(), []string{"l"}, latest, nil, live)
	got := partlyUnfixed(details[0], deliveredItems(details))
	if !slices.Equal(got, []string{"l/V1", "l/V5"}) {
		t.Fatalf("partly_unfixed = %v", got)
	}
	lb := bufferOf("l", details[0], latest, nil, now)
	if lb.Checks[CheckShort] != 4 || lb.Checks[CheckOverdue] != 1 || lb.Checks[CheckNotDue] != 1 || !slices.Equal(lb.Overdue, []string{"l/V4"}) {
		t.Fatalf("buffers = %+v", lb)
	}
}
