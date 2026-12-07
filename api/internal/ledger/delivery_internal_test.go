package ledger

import (
	"context"
	"strings"
	"testing"
	"time"
)

// Origin: task m_01M96HPAW6WDC5NQF9M3ZWVPHP (2026-12-06). On PROD 10-cockpit
// I12 and I14 had every commit on PROD and read pending (a reading short), I20
// and I34 read warn (the audit's 部分), I33 read boundary (a wait on a
// reading): one status mixed delivery with what is checked after it, and the
// round's progress could not say what was delivered. Delivery is now read
// from commits alone and verification apart.
func TestDeliveryIsReadFromCommitsAlone(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	item := Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W"}}
	live := Commit{Repo: "p", SHA: "a", Work: []string{"W"}, Landed: true, ProdAt: now.Add(-time.Hour)}
	onMain := Commit{Repo: "p", SHA: "b", Work: []string{"W"}, Landed: true}
	notMain := Commit{Repo: "p", SHA: "c", Work: []string{"W"}}
	waiting := item
	waiting.Wait = &Wait{What: "the reading of l/S1", Since: now.Add(-time.Hour), MaxMinutes: 600, EscalateTo: "l"}
	more := item
	more.More = true
	for _, tc := range []struct {
		name      string
		e         Entry
		commits   []Commit
		v         Verdict
		audited   bool
		delivered bool
		why       string
	}{
		{"all live", item, []Commit{live}, Verdict{}, false, true, ""},
		// A wait on a reading (10-cockpit/I33) and the audit's 部分 (I20) do not undeliver.
		{"all live, waits on a reading", waiting, []Commit{live}, Verdict{}, false, true, ""},
		{"all live, audit 部分", item, []Commit{live}, Verdict{Verdict: auditPartly}, true, true, ""},
		// Controls: the audit's 达到 with no commit live is not delivered; more holds it.
		{"audit 达到, no commit", item, nil, Verdict{Verdict: auditReached}, true, false, "no commit names [W]"},
		{"more to come", more, []Commit{live}, Verdict{}, false, false, "more to come"},
		{"stuck", item, []Commit{live, onMain, notMain}, Verdict{}, false, false, "1 of 3 commits live: 1 not on main, 1 on main, not on STG"},
		{"no work", Entry{ID: "l/I2", Kind: KindItem, Measure: "by hand"}, nil, Verdict{}, false, false, "names no Work id or commit"},
	} {
		st := stateOf(tc.e, tc.commits, tc.v, tc.audited, now)
		d := st.Delivery
		if d == nil || d.Delivered != tc.delivered || !strings.Contains(d.Why, tc.why) || d.Delivered != (d.DeliveredAt != nil) {
			t.Errorf("%s: delivery %+v (status %s), want delivered %v why ~%q", tc.name, d, st.Status, tc.delivered, tc.why)
		}
	}
	if st := stateOf(Entry{ID: "l/N1", Kind: KindNote}, nil, Verdict{}, false, now); st.Delivery != nil {
		t.Errorf("a note has no delivery: %+v", st.Delivery)
	}
}

// Same origin: what is checked after delivery reads apart, each state from its
// own evidence; an item not delivered waits for delivery, one that checks
// nothing reads none.
func TestVerificationReadsApartFromDelivery(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	value := 3.0
	rt := Routes{Evidence: Evidence{
		Reading: func(context.Context, ReadingRef) (float64, bool, error) { return value, true, nil },
		Now:     func() time.Time { return now },
	}}
	later, earlier := now.Add(24*time.Hour), now.Add(-time.Hour)
	latest := map[string]Version{
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, ExpectedBy: &later, Reading: &ReadingRef{Source: "evaluation", Name: "x", Target: 1}}},
		"l/S2": {Entry: Entry{ID: "l/S2", Line: "l", Kind: KindStandard, ExpectedBy: &earlier, Reading: &ReadingRef{Source: "evaluation", Name: "x", Target: 1}}},
		"l/S3": {Entry: Entry{ID: "l/S3", Line: "l", Kind: KindStandard}},
	}
	live := []Commit{{Repo: "p", SHA: "a", Work: []string{"W"}, Landed: true, ProdAt: now.Add(-time.Hour)}}
	item := func(std ...string) Entry {
		return Entry{ID: "l/I1", Line: "l", Kind: KindItem, Work: []string{"W"}, Standards: std}
	}
	read := func(e Entry, commits []Commit, v Verdict, audited bool) State {
		st := stateOf(e, commits, v, audited, now)
		rt.verify(context.Background(), &st, e.Standards, latest, map[string]*ReadingView{})
		return st
	}
	for _, tc := range []struct {
		name    string
		st      State
		want    string
		withDue bool
	}{
		{"short before its date", read(item("l/S1"), live, Verdict{}, false), VerifyVerifying, true},
		{"short past its date", read(item("l/S2"), live, Verdict{}, false), VerifyOverdue, true},
		{"audit 达到 over a short reading", read(item("l/S1"), live, Verdict{Ref: "sha256:a", Verdict: auditReached}, true), VerifyAccepted, false},
		{"audit 部分", read(item(), live, Verdict{Ref: "sha256:a", Verdict: auditPartly}, true), VerifyShort, false},
		{"not delivered", read(item("l/S1"), nil, Verdict{}, false), VerifyWaitingDelivery, false},
		// Controls: a standard with no reading and no date checks nothing; nothing cited reads none.
		{"undated standard", read(item("l/S3"), live, Verdict{}, false), VerifyNone, false},
		{"nothing cited", read(item(), live, Verdict{}, false), VerifyNone, false},
	} {
		v := tc.st.Verification
		if v == nil || v.State != tc.want || (v.VerifyDue != nil) != tc.withDue {
			t.Errorf("%s: verification %+v, want %s (due %v)", tc.name, v, tc.want, tc.withDue)
		}
		if tc.name != "not delivered" && (tc.st.Delivery == nil || !tc.st.Delivery.Delivered) {
			t.Errorf("%s: verification moved delivery: %+v", tc.name, tc.st.Delivery)
		}
	}
	value = 0
	if st := read(item("l/S1"), live, Verdict{}, false); st.Verification.State != VerifyMet {
		t.Errorf("reading met: %+v", st.Verification)
	}
}

// Same origin (m_01M96HY30MMF6F4C7SN055KXQ9): an item delivered by another
// line's item takes that item's delivery, not its status: the part that
// waits only on a reading is delivered, and since 5-approvals/I31 the parent
// reads ok on it. A round whose items are all delivered is ready to close
// though a reading is short; one left undelivered holds it.
func TestDeliveredByAndRoundsCountDelivery(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	rt := Routes{Evidence: Evidence{
		Reading: func(context.Context, ReadingRef) (float64, bool, error) { return 3, true, nil },
		Now:     func() time.Time { return now },
	}}
	later := now.Add(24 * time.Hour)
	part := Entry{ID: "o/I52", Line: "o", Kind: KindItem, Work: []string{"W"}, Standards: []string{"o/S1"}}
	latest := map[string]Version{
		"o/S1":  {Entry: Entry{ID: "o/S1", Line: "o", Kind: KindStandard, ExpectedBy: &later, Reading: &ReadingRef{Source: "evaluation", Name: "x", Target: 1}}},
		"o/I52": {Entry: part},
	}
	live := []Commit{{Repo: "p", SHA: "a", Work: []string{"W"}, Landed: true, ProdAt: now.Add(-time.Hour)}}
	ctx := context.Background()
	parent := Entry{ID: "l/I13", Line: "l", Kind: KindItem, DeliveredBy: []string{"o/I52"}}
	ps := rt.state(ctx, parent, live)
	rt.follow(ctx, &ps, parent, latest, live)
	if ps.Status != StateOK || ps.Delivery == nil || !ps.Delivery.Delivered {
		t.Fatalf("delivered by a verifying part: %s %+v", ps.Status, ps.Delivery)
	}
	// Control: the part's commit not live leaves the parent undelivered, naming the part.
	ns := rt.state(ctx, parent, nil)
	rt.follow(ctx, &ns, parent, latest, nil)
	if ns.Delivery == nil || ns.Delivery.Delivered || !strings.Contains(ns.Delivery.Why, "o/I52") {
		t.Fatalf("part not delivered: %+v", ns.Delivery)
	}

	r := newRollup()
	r.add(ItemView{ID: "l/I13", Kind: KindItem, State: ps})
	r.add(ItemView{ID: "l/I14", Kind: KindItem, State: State{Status: StateOK, Delivery: &Delivery{Delivered: true}, Verification: &Verification{State: VerifyVerifying}}})
	r.finish()
	if !r.readyToClose() || r.ItemsDelivered != 2 || r.PercentDelivered == nil || *r.PercentDelivered != 100 || len(r.LeftIDs) != 0 {
		t.Fatalf("all delivered: %+v", r)
	}
	r.add(ItemView{ID: "l/I23", Kind: KindItem, State: ns})
	r.finish()
	if r.readyToClose() || r.ItemsDelivered != 2 || *r.PercentDelivered != 66.7 || len(r.LeftIDs) != 1 || r.LeftIDs[0] != "l/I23" {
		t.Fatalf("one left: %+v", r)
	}
	if (&Rollup{}).readyToClose() {
		t.Fatal("an empty round is not ready to close")
	}
}

// Same origin, item 3: ?undelivered=true keeps only what is not delivered,
// a done item the audit accepted with no commit live included; a delivered
// item that is only verifying is left to the verifying side.
func TestUndeliveredKeepsWhatIsNotDelivered(t *testing.T) {
	got := undelivered([]ItemView{
		{ID: "l/I1", Kind: KindItem, State: State{Status: StateOK, Delivery: &Delivery{Delivered: true}, Verification: &Verification{State: VerifyVerifying}}},
		{ID: "l/I2", Kind: KindItem, State: State{Status: StatePending, Delivery: &Delivery{Why: "1 of 2 commits live"}}},
		{ID: "l/I3", Kind: KindItem, State: State{Status: StateOK, Delivery: &Delivery{Why: "no commit names [W]"}}},
		{ID: "l/N1", Kind: KindNote, State: State{Status: StateInfo}},
	})
	if len(got) != 2 || got[0].ID != "l/I2" || got[1].ID != "l/I3" {
		t.Fatalf("undelivered: %+v", got)
	}
}
