package ledger

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

// Origin 2026-12-04: filling a measure for 19 items, the CI line could not
// tell on its page an item measured by its own word from one measured by
// nothing, and an item whose commits were all on PROD read done though the
// standard it answered to was still off target (UI chief of staff relaying
// the CI line, m_01M91V4NS8KVKR6RXV8YM9Z6GS). measured_by says which. Since
// 5-approvals/I31 the reading no longer holds the item: it reads ok on its
// commits, and the reading is its verification (verifying while off target,
// met on it), with the reading in its evidence.
func TestLandingIsMeasuredByTheReadingItCites(t *testing.T) {
	value := 3.0
	rt := Routes{Evidence: Evidence{Reading: func(context.Context, ReadingRef) (float64, bool, error) { return value, true, nil }}}
	latest := map[string]Version{
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s", Reading: &ReadingRef{Source: "evaluation", Name: "x", Target: 1}}},
		"l/S2": {Entry: Entry{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "words only"}},
	}
	item := Entry{ID: "l/I1", Line: "l", Kind: KindItem, Work: []string{"W-1"}, Standards: []string{"l/S1"}}
	commits := []Commit{{Repo: "p", SHA: "1", Work: []string{"W-1"}, Landed: true, ProdAt: time.Now()}}
	ctx := context.Background()

	if by := measuredBy(item, latest); by != MeasuredByReading {
		t.Fatalf("measured_by = %s, want reading", by)
	}
	st := rt.state(ctx, item, commits)
	rt.verify(ctx, &st, item.Standards, latest, map[string]*ReadingView{})
	if st.Status != StateOK || st.verifyState() != VerifyVerifying || !slices.ContainsFunc(st.Evidence, func(ev EvidenceRef) bool {
		return ev.Kind == "reading" && ev.Ref == "l/S1" && strings.HasPrefix(ev.Note, StateWarn)
	}) {
		t.Fatalf("off target: %s %+v %+v, want ok, verifying, l/S1 in the evidence", st.Status, st.Verification, st.Evidence)
	}
	value = 1
	st = rt.state(ctx, item, commits)
	rt.verify(ctx, &st, item.Standards, latest, map[string]*ReadingView{})
	if st.Status != StateOK || st.verifyState() != VerifyMet {
		t.Fatalf("on target: %s %+v, want ok and met", st.Status, st.Verification)
	}

	for _, c := range []struct {
		e    Entry
		want string
	}{
		{Entry{Kind: KindItem, Standards: []string{"l/S2"}, Work: []string{"W-1"}}, MeasuredByCommits},
		{Entry{Kind: KindItem, Measure: "the Laws page shows it"}, MeasuredBySelf},
		{Entry{Kind: KindItem, Standards: []string{"l/S2"}}, MeasuredByNone},
	} {
		if got := measuredBy(c.e, latest); got != c.want {
			t.Fatalf("%+v measured_by = %s, want %s", c.e, got, c.want)
		}
	}
}

// Origin as above: two items keyed by one generic Work id (the line's name)
// each counted every commit of the line, so both read on PROD and neither
// closed. The receipt names the shared id. Positive control: a dropped item
// with the same id does not count.
func TestReceiptNamesAWorkIDAnotherItemAlsoNames(t *testing.T) {
	latest := map[string]Version{
		"l/I2": {Entry: Entry{ID: "l/I2", Line: "l", Kind: KindItem, Title: "b", Work: []string{"LANE-CI"}}},
		"l/I3": {Entry: Entry{ID: "l/I3", Line: "l", Kind: KindItem, Title: "c", Work: []string{"W-9"}, Dropped: "moot"}},
	}
	e := Entry{ID: "l/I1", Line: "l", Kind: KindItem, Work: []string{"LANE-CI", "W-9"}}
	got := hints(e, latest)
	if !slices.ContainsFunc(got, func(h string) bool { return strings.Contains(h, "LANE-CI (also l/I2)") && !strings.Contains(h, "W-9") }) {
		t.Fatalf("hints = %q", got)
	}
}

// Origin as above: put replaced the whole entry, so to change one field the
// CI line re-sent all 19 items with their waits, commits and refs by hand.
// merge true keeps what is not sent and a null clears; without merge the
// entry is whole as before (positive control); merge onto no entry and an
// unknown field are refused.
func TestMergePutKeepsWhatIsNotSent(t *testing.T) {
	since := time.Date(2026, 12, 4, 18, 0, 0, 0, time.UTC)
	latest := map[string]Version{"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", Work: []string{"W-1"},
		Refs: []string{"r"}, WaitingOn: "x", Wait: &Wait{What: "x", Since: since, MaxMinutes: 60, EscalateTo: "y"}}}}

	e, err := putEntry(json.RawMessage(`{"id":"l/I1","merge":true,"measure":"m","refs":null}`), latest)
	if err != nil {
		t.Fatal(err)
	}
	if e.Measure != "m" || e.Refs != nil || !slices.Equal(e.Work, []string{"W-1"}) || e.Wait == nil || !e.Wait.Since.Equal(since) || e.Title != "t" || e.Line != "l" {
		t.Fatalf("merged = %+v", e)
	}
	e, err = putEntry(json.RawMessage(`{"id":"l/I1","line":"l","kind":"item","title":"t","measure":"m"}`), latest)
	if err != nil || e.Wait != nil || e.Work != nil {
		t.Fatalf("whole put = %+v %v", e, err)
	}
	if _, err := putEntry(json.RawMessage(`{"id":"l/I9","merge":true,"measure":"m"}`), latest); err == nil {
		t.Fatal("merge onto no entry accepted")
	}
	if _, err := putEntry(json.RawMessage(`{"id":"l/I1","merge":true,"mesure":"m"}`), latest); err == nil {
		t.Fatal("unknown field accepted")
	}
}

// Origin: PROD 2026-12-05, after a release the first GET /ledger/lines took
// about 9 s (the evaluation readout computing a day) and the progress page
// timed out. A page waits at most readingWait for readings in all; one not
// ready reads pending. Positive control: a reading that answers in time reads
// as before.
func TestASlowReadingReadsPendingWithinThePageBudget(t *testing.T) {
	slow := Routes{Evidence: Evidence{Reading: func(ctx context.Context, _ ReadingRef) (float64, bool, error) {
		<-ctx.Done()
		return 0, false, ctx.Err()
	}}}
	ref := &ReadingRef{Source: "evaluation", Name: "x", Target: 1}
	req := slow.withReadingWait(httptest.NewRequest(http.MethodGet, "/", nil))
	start := time.Now()
	rv := slow.reading(req.Context(), ref)
	if rv.Status != StatePending || time.Since(start) > readingWait+time.Second {
		t.Fatalf("slow reading = %s %q after %s", rv.Status, rv.Reason, time.Since(start))
	}
	// Later readings on the same page do not wait again.
	start = time.Now()
	if rv := slow.reading(req.Context(), ref); rv.Status != StatePending || time.Since(start) > 100*time.Millisecond {
		t.Fatalf("second reading waited %s", time.Since(start))
	}
	fast := Routes{Evidence: Evidence{Reading: func(context.Context, ReadingRef) (float64, bool, error) { return 1, true, nil }}}
	if rv := fast.reading(fast.withReadingWait(httptest.NewRequest(http.MethodGet, "/", nil)).Context(), ref); rv.Status != StateOK {
		t.Fatalf("fast reading = %s %q", rv.Status, rv.Reason)
	}
}

// Origin STG 2026-12-05 00:23 CT (as TestCachedCommitsDoesNotWaitForAColdBuild):
// while the lineage builds, the page answers at once and an item that needs
// commits reads pending with the reason, not unmeasured. Positive control: a
// note-like item without Work or commits reads as before.
func TestItemsReadPendingWhileCommitsAreNotRead(t *testing.T) {
	rt := Routes{Evidence: Evidence{Commits: func(context.Context) ([]Commit, error) {
		return nil, errors.New("the commit lineage is still being built after a restart")
	}}}
	req := rt.withReadingWait(httptest.NewRequest(http.MethodGet, "/", nil))
	ctx := req.Context()
	var commits []Commit
	if why, ok := ctx.Value(commitsUnreadKey{}).(*string); ok {
		var err error
		commits, err = rt.Evidence.Commits(ctx)
		*why = err.Error()
	}
	st := rt.state(ctx, Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W-1"}}, commits)
	if st.Status != StatePending || !strings.Contains(st.Reason, "still being built") || !st.Unread {
		t.Fatalf("item while commits unread = %s %q unread=%v", st.Status, st.Reason, st.Unread)
	}
	if st := rt.state(ctx, Entry{ID: "l/I2", Kind: KindItem}, commits); st.Status != StateUnknown || st.Unread {
		t.Fatalf("item without Work = %s, want unknown as before", st.Status)
	}
}

// Origin 5-approvals/I31 (12-07): an item whose commits were all live read
// pending (stage shipped_verifying) while a standard it cites read short, and
// warn (verify_overdue) past the standard's date, so a line's done and open
// counts moved with readings nobody on the line could ship. An item's status
// now goes by its delivery alone; the short reading is its verification:
// verifying, overdue past the date, and the rollup and acceptance count it
// there, delivered and done. Positive controls: an item with a commit not yet
// on PROD stays pending and waits on delivery; a delivered-by parent of the
// verifying item reads ok.
func TestAStandardShortOfTargetDoesNotHoldBackADeliveredItem(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	rt := Routes{Evidence: Evidence{
		Reading: func(context.Context, ReadingRef) (float64, bool, error) { return 3, true, nil },
		Now:     func() time.Time { return now },
	}}
	later, earlier := now.Add(24*time.Hour), now.Add(-time.Hour)
	latest := map[string]Version{
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s", ExpectedBy: &later, Reading: &ReadingRef{Source: "evaluation", Name: "x", Target: 1}}},
	}
	item := Entry{ID: "l/I1", Line: "l", Kind: KindItem, Work: []string{"W-1"}, Standards: []string{"l/S1"}}
	shipped := []Commit{{Repo: "p", SHA: "1", Work: []string{"W-1"}, Landed: true, ProdAt: now}}
	ctx := context.Background()
	read := func(cs []Commit) State {
		st := rt.state(ctx, item, cs)
		rt.verify(ctx, &st, item.Standards, latest, map[string]*ReadingView{})
		return st
	}
	counts := func(st State) (*Rollup, Acceptance) {
		r, a := newRollup(), newAcceptance()
		iv := ItemView{ID: item.ID, Kind: KindItem, State: st, MeasuredBy: MeasuredByReading}
		r.add(iv)
		a.add(iv)
		r.finish()
		return r, a
	}

	st := read(shipped)
	if st.Status != StateOK || st.Delivery == nil || !st.Delivery.Delivered || st.verifyState() != VerifyVerifying || st.verifyDue() == nil || !st.verifyDue().Equal(later) {
		t.Fatalf("shipped, before expected_by: %s %q %+v %+v, want ok, delivered, verifying due %v", st.Status, st.Reason, st.Delivery, st.Verification, later)
	}
	r, a := counts(st)
	if r.ItemsDone != 1 || r.ItemsOpen != 0 || r.ItemsDelivered != 1 || r.ItemsShippedVerifying != 1 || r.ItemsVerifyOverdue != 0 {
		t.Fatalf("rollup %+v, want 1 done, 0 open, 1 delivered, 1 verifying", r)
	}
	if a.ShippedVerifying != 1 || a.NextVerifyDue == nil || !a.NextVerifyDue.Equal(later) || a.ShippedUnrequested != 0 {
		t.Fatalf("acceptance %+v, want 1 verifying due %v", a, later)
	}

	st = read([]Commit{{Repo: "p", SHA: "1", Work: []string{"W-1"}, Landed: true}})
	if st.Status != StatePending || st.verifyState() != VerifyWaitingDelivery {
		t.Fatalf("not on PROD: %s %+v, want pending, waiting_delivery", st.Status, st.Verification)
	}

	parent := Entry{ID: "l/I2", Line: "l", Kind: KindItem, DeliveredBy: []string{"l/I1"}}
	latest["l/I1"] = Version{Entry: item}
	ps := rt.state(ctx, parent, shipped)
	rt.follow(ctx, &ps, parent, latest, shipped)
	if ps.Status != StateOK || ps.Delivery == nil || !ps.Delivery.Delivered {
		t.Fatalf("parent: %s %q %+v, want ok and delivered", ps.Status, ps.Reason, ps.Delivery)
	}

	s1 := latest["l/S1"]
	s1.ExpectedBy = &earlier
	latest["l/S1"] = s1
	st = read(shipped)
	if st.Status != StateOK || st.verifyState() != VerifyOverdue {
		t.Fatalf("past expected_by: %s %q %+v, want ok and overdue", st.Status, st.Reason, st.Verification)
	}
	// 2026-12-06, 8-3 m_01M950ZS: the daily archive stores how many items
	// are past verify_due; the rollup counts them apart from verifying.
	r, a = counts(st)
	if r.ItemsDone != 1 || r.ItemsVerifyOverdue != 1 || r.ItemsShippedVerifying != 0 || a.VerifyOverdue != 1 {
		t.Fatalf("rollup %+v acceptance %+v, want done, overdue 1, verifying 0", r, a)
	}
}

// Origin 2026-12-05: a shipped item verifying its reading could only sit in
// a round or read as a candidate, and its due date was hand-written,
// unrelated to when it shipped (UI chief of staff, item 8 of
// m_01M94WKZB9B16SF959FK2MYD8T). verify_after on the standard gives
// verify_due = delivered_at + verify_after (taking precedence over
// expected_by), past it the item's verification reads overdue; such an item
// is no candidate, and the line lists it under verifying by verify_due.
// Negative control: verify_after on an item, or malformed, is refused.
func TestVerifyingGoesByTimeFromShipping(t *testing.T) {
	shipped := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	now := shipped.Add(30 * time.Hour)
	rt := Routes{Evidence: Evidence{
		Reading: func(context.Context, ReadingRef) (float64, bool, error) { return 3, true, nil },
		Now:     func() time.Time { return now },
	}}
	far := now.Add(240 * time.Hour)
	std := func(after string) Version {
		return Version{Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s", ExpectedBy: &far, VerifyAfter: after,
			Reading: &ReadingRef{Source: "evaluation", Name: "x", Target: 1}}}
	}
	item := Entry{ID: "l/I1", Line: "l", Kind: KindItem, Work: []string{"W-1"}, Standards: []string{"l/S1"}}
	commits := []Commit{
		{Repo: "p", SHA: "1", Work: []string{"W-1"}, Landed: true, ProdAt: shipped.Add(-time.Hour)},
		{Repo: "p", SHA: "2", Work: []string{"W-1"}, Landed: true, ProdAt: shipped},
	}
	ctx := context.Background()
	read := func(after string) State {
		latest := map[string]Version{"l/S1": std(after)}
		st := rt.state(ctx, item, commits)
		rt.verify(ctx, &st, item.Standards, latest, map[string]*ReadingView{})
		return st
	}

	st := read("2d")
	if st.ShippedAt == nil || !st.ShippedAt.Equal(shipped) {
		t.Fatalf("shipped_at = %v, want %v", st.ShippedAt, shipped)
	}
	if st.Status != StateOK || st.verifyState() != VerifyVerifying || st.verifyDue() == nil || !st.verifyDue().Equal(shipped.Add(48*time.Hour)) {
		t.Fatalf("2d: %s %+v, want ok, verifying due shipped+48h", st.Status, st.Verification)
	}
	if st = read("1d"); st.Status != StateOK || st.verifyState() != VerifyOverdue {
		t.Fatalf("1d, 30h after shipping: %s %+v, want ok and overdue", st.Status, st.Verification)
	}
	if st = read(""); st.verifyState() != VerifyVerifying || st.verifyDue() == nil || !st.verifyDue().Equal(far) {
		t.Fatalf("no verify_after: %+v, want verifying due expected_by %v", st.Verification, far)
	}

	verifying := read("2d")
	tp := func(s string) *time.Time { x, _ := time.Parse(time.RFC3339, s); return &x }
	latest := map[string]Version{
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Started: tp("2026-12-05T09:00:00Z")}},
		"l/I1": {Entry: item},
		"l/I2": {Entry: Entry{ID: "l/I2", Line: "l", Kind: KindItem}},
	}
	items := []ItemView{
		{ID: "l/I1", Kind: KindItem, Title: "v", State: verifying},
		{ID: "l/I2", Kind: KindItem, State: State{Status: StatePending}},
	}
	_, cand := rounds("l", latest, items, now)
	if len(cand) != 1 || cand[0].ID != "l/I2" {
		t.Fatalf("candidates = %+v, want l/I2 only", cand)
	}
	vs := verifyingOf(items, latest)
	if len(vs) != 1 || vs[0].ID != "l/I1" || vs[0].VerifyDue == nil {
		t.Fatalf("verifying = %+v", vs)
	}

	for _, e := range []Entry{
		{ID: "l/I3", Line: "l", Kind: KindItem, Title: "t", VerifyAfter: "1d"},
		{ID: "l/S3", Line: "l", Kind: KindStandard, Title: "t", VerifyAfter: "0d"},
		{ID: "l/S3", Line: "l", Kind: KindStandard, Title: "t", VerifyAfter: "1w"},
		{ID: "l/S3", Line: "l", Kind: KindStandard, Title: "t", VerifyAfter: "+1d"},
	} {
		if err := e.check(); err == nil {
			t.Errorf("%s verify_after %q accepted", e.Kind, e.VerifyAfter)
		}
	}
	if err := (Entry{ID: "l/S3", Line: "l", Kind: KindStandard, Title: "t", VerifyAfter: "7d"}).check(); err != nil {
		t.Errorf("7d refused: %v", err)
	}
}

// Origin 2026-12-05: 10-cockpit/I12 cites S5, a standard with no reading
// that the audit judges on 12-11; with every commit live it read ok and
// folded into done (UI chief of staff, gap 1 of
// m_01M94XJDZMXVD7YG69WJF54CN1). A standard the line dated (expected_by or
// verify_after) is verified by the audit's conclusion: none yet or short
// reads verifying, past the date overdue, 达到 met; the item reads ok on its
// commits throughout (5-approvals/I31). Negative control: an undated
// standard with no reading is not checked, as before.
func TestADatedStandardWithNoReadingIsVerifiedByTheAudit(t *testing.T) {
	shipped := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	now := shipped.Add(time.Hour)
	verdicts := map[string]Verdict{}
	rt := Routes{Evidence: Evidence{
		Now: func() time.Time { return now },
		Audit: func(_ context.Context, id string) (Verdict, bool, error) {
			v, ok := verdicts[id]
			return v, ok, nil
		},
	}}
	due := time.Date(2026, 12, 11, 18, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/S5": {Entry: Entry{ID: "l/S5", Line: "l", Kind: KindStandard, Title: "s", ExpectedBy: &due}},
		"l/S6": {Entry: Entry{ID: "l/S6", Line: "l", Kind: KindStandard, Title: "undated"}},
	}
	commits := []Commit{{Repo: "p", SHA: "1", Work: []string{"W-1"}, Landed: true, ProdAt: shipped}}
	ctx := context.Background()
	read := func(std string) State {
		item := Entry{ID: "l/I12", Line: "l", Kind: KindItem, Work: []string{"W-1"}, Standards: []string{std}}
		st := rt.state(ctx, item, commits)
		rt.verify(ctx, &st, item.Standards, latest, map[string]*ReadingView{})
		if st.Status != StateOK {
			t.Fatalf("%s: status %s %q, want ok on its commits", std, st.Status, st.Reason)
		}
		return st
	}

	if st := read("l/S5"); st.verifyState() != VerifyVerifying || st.verifyDue() == nil || !st.verifyDue().Equal(due) {
		t.Fatalf("not audited yet: %+v, want verifying due %v", st.Verification, due)
	}
	if st := read("l/S6"); st.verifyState() != VerifyNone {
		t.Fatalf("undated, no reading: %+v, want none", st.Verification)
	}
	verdicts["l/S5"] = Verdict{Verdict: auditReached, At: now}
	if st := read("l/S5"); st.verifyState() != VerifyMet {
		t.Fatalf("audit 达到: %+v, want met", st.Verification)
	}
	verdicts["l/S5"] = Verdict{Verdict: auditPartly, At: now}
	now = due.Add(time.Hour)
	if st := read("l/S5"); st.verifyState() != VerifyOverdue {
		t.Fatalf("audit 部分 past expected_by: %+v, want overdue", st.Verification)
	}
}

// 2026-12-05, 11-station m_01M94Y14: line owners knew how to drive a round
// and did not; the receipt says it at the moment of writing. A standard
// nothing measures and a round's first version with no item get a hint;
// never a refusal. Since 5-approvals/I41 (task m_01M977A6Q2, 2026-12-06) a
// round holds items only: no hint about close standards, and a goal's write
// gets none. Positive controls: a standard with measure, a round with an
// item and a round's second version get none of those.
func TestReceiptSaysWhatARoundLacks(t *testing.T) {
	latest := map[string]Version{
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound}},
		"l/I2": {Entry: Entry{ID: "l/I2", Line: "l", Kind: KindItem, Round: "l/R2", Standards: []string{"l/S9"}}},
	}
	has := func(got []string, sub string) bool {
		return slices.ContainsFunc(got, func(h string) bool { return strings.Contains(h, sub) })
	}
	if got := hints(Entry{ID: "l/I1", Kind: KindItem, Round: "l/R1", Work: []string{"W"}, Standards: []string{"l/S9"}}, latest); has(got, "close standards") {
		t.Fatalf("item in a round: %q", got)
	}
	if got := hints(Entry{ID: "l/S3", Kind: KindStandard}, latest); !has(got, "how it is measured") {
		t.Fatalf("standard nothing measures: %q", got)
	}
	if got := hints(Entry{ID: "l/S3", Kind: KindStandard, Measure: "audit reads it"}, latest); len(got) != 0 {
		t.Fatalf("standard with measure: %q", got)
	}
	if got := hints(Entry{ID: "l/R2", Kind: KindRound}, latest); has(got, "no item names") || !has(got, "line-owner-loop") {
		t.Fatalf("a round's first version with an item: %q", got)
	}
	if got := hints(Entry{ID: "l/R3", Kind: KindRound}, latest); !has(got, "no item names this round yet") {
		t.Fatalf("a round's first version with no item: %q", got)
	}
	if got := hints(Entry{ID: "l/R1", Kind: KindRound}, latest); len(got) != 0 {
		t.Fatalf("a round's later version: %q", got)
	}
	if got := hints(Entry{ID: "l/G3", Kind: KindGoal, Archived: "x"}, latest); len(got) != 0 {
		t.Fatalf("a goal's write: %q", got)
	}
}

// 2026-12-06, 10-cockpit m_01M955CN: the plan page splits delivery from
// effect; delivery is accepted when the audit concludes 达到 on the item
// itself, so the item reads accepted_at. Positive controls: shipped with no
// conclusion, and a 部分 conclusion, read none.
func TestItemAcceptedByTheAuditOnItself(t *testing.T) {
	now := time.Date(2026, 12, 6, 8, 0, 0, 0, time.UTC)
	e := Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W"}}
	live := []Commit{{Repo: "r", SHA: "a", Work: []string{"W"}, Landed: true, ProdAt: now.Add(-time.Hour)}}
	if st := stateOf(e, live, Verdict{}, false, now); st.AcceptedAt != nil {
		t.Fatalf("shipped, no conclusion: accepted_at %v", st.AcceptedAt)
	}
	at := now.Add(-time.Minute)
	if st := stateOf(e, live, Verdict{Verdict: auditReached, At: at}, true, now); st.AcceptedAt == nil || !st.AcceptedAt.Equal(at) {
		t.Fatalf("达到: accepted_at %v, want %v", st.AcceptedAt, at)
	}
	if st := stateOf(e, live, Verdict{Verdict: auditPartly, At: at}, true, now); st.AcceptedAt != nil {
		t.Fatalf("部分: accepted_at %v", st.AcceptedAt)
	}
}

// 2026-12-06: the audit progress page asked, per line, how many shipped items
// were accepted, are verifying, are overdue, or shipped with nobody asking for
// the check (m_01M964HREFDVGKF7XA0J5QDS9N); the last kind the audit cannot see.
func TestAcceptanceCountsWhereEachShippedItemStands(t *testing.T) {
	now := time.Date(2026, 12, 6, 8, 0, 0, 0, time.UTC)
	due1, due2 := now.Add(2*time.Hour), now.Add(time.Hour)
	item := func(id string, st State, by string) ItemView {
		return ItemView{ID: id, Kind: KindItem, MeasuredBy: by, State: st}
	}
	acc := newAcceptance()
	for _, iv := range []ItemView{
		item("l/I1", State{Status: StateOK, AcceptedAt: &now}, MeasuredByCommits),
		// Accepted and still verifying: counted in both, as the rollup counts its verification (m_01M968WN0FCHASA452FEW5BPAM).
		item("l/I9", State{Status: StateOK, Verification: &Verification{State: VerifyVerifying, VerifyDue: &due1}, AcceptedAt: &now}, MeasuredByReading),
		item("l/I2", State{Status: StateOK, Verification: &Verification{State: VerifyVerifying, VerifyDue: &due1}}, MeasuredByReading),
		item("l/I3", State{Status: StateOK, Verification: &Verification{State: VerifyVerifying, VerifyDue: &due2}}, MeasuredByReading),
		item("l/I4", State{Status: StateOK, Verification: &Verification{State: VerifyOverdue}}, MeasuredByReading),
		item("l/I5", State{Status: StateOK, Delivery: &Delivery{Delivered: true, DeliveredAt: &due1}}, MeasuredByCommits),
		// Controls: an audit conclusion short of 达到, a reading-bound item, an open item and a note are not "unrequested".
		item("l/I6", State{Status: StateOK, Evidence: []EvidenceRef{{Kind: "audit", Note: auditPartly}}}, MeasuredByCommits),
		item("l/I7", State{Status: StateOK}, MeasuredByReading),
		item("l/I8", State{Status: StatePending, Delivery: &Delivery{Delivered: true, DeliveredAt: &due2}}, MeasuredByCommits),
		{ID: "l/N1", Kind: KindNote, State: State{Status: StateOK}},
	} {
		acc.add(iv)
	}
	want := Acceptance{Accepted: 2, AcceptedIDs: []string{"l/I1", "l/I9"}, ShippedVerifying: 3, ShippedVerifyingIDs: []string{"l/I9", "l/I2", "l/I3"}, NextVerifyDue: &due2,
		VerifyOverdue: 1, VerifyOverdueIDs: []string{"l/I4"}, ShippedUnrequested: 1, ShippedUnrequestedIDs: []string{"l/I5"}, PartlyUnfixedIDs: []string{},
		// Delivered at, by id, for the ids listed only (l/I8 is delivered and in no list: 10-cockpit, m_01M96RADP974864MYHB1JSEGS6).
		DeliveredAt: map[string]time.Time{"l/I5": due1}}
	if !reflect.DeepEqual(acc, want) {
		t.Fatalf("acceptance %+v, want %+v", acc, want)
	}
	var sum Acceptance
	sum.merge(acc)
	sum.merge(Acceptance{ShippedUnrequested: 2})
	if sum.ShippedUnrequested != 3 || sum.Accepted != 2 || sum.NextVerifyDue == nil || !sum.NextVerifyDue.Equal(due2) || sum.AcceptedIDs != nil {
		t.Fatalf("sum %+v", sum)
	}
}
