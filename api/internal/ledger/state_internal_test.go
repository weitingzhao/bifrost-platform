package ledger

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// Origin: the lines' ledgers into the system (decision 2026-12-02). An item's
// state is computed, never written: from the commits that name its Work and
// the audit's newest conclusion; with no evidence it is unknown with a reason.
func TestStateFollowsTheEvidence(t *testing.T) {
	at := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	item := Entry{ID: "5-approvals/I1", Kind: KindItem, Work: []string{"TD-602"}}
	onMain := Commit{Repo: "p", SHA: "a", At: at, Work: []string{"TD-602"}, Landed: true}
	onProd := Commit{Repo: "p", SHA: "b", At: at, Work: []string{"TD-602"}, Landed: true, ProdAt: at}
	other := Commit{Repo: "p", SHA: "c", At: at, Work: []string{"TD-1"}, Landed: true, ProdAt: at}
	for _, tc := range []struct {
		name    string
		e       Entry
		commits []Commit
		v       Verdict
		audited bool
		want    string
	}{
		{"no evidence", item, []Commit{other}, Verdict{}, false, StateUnknown},
		{"no work id", Entry{ID: "x/I2", Kind: KindItem}, nil, Verdict{}, false, StateUnknown},
		{"not all on prod", item, []Commit{onMain, onProd}, Verdict{}, false, StatePending},
		{"all on prod", item, []Commit{onProd}, Verdict{}, false, StateOK},
		{"audit partly", item, []Commit{onProd}, Verdict{Verdict: "部分"}, true, StateWarn},
		{"audit missed", item, []Commit{onProd}, Verdict{Verdict: "没达到"}, true, StateFail},
		{"audit reached, no commit", item, nil, Verdict{Verdict: "达到"}, true, StateOK},
		{"waits", Entry{ID: "x/I3", Kind: KindItem, WaitingOn: "the Owner"}, nil, Verdict{}, false, StateBoundary},
		{"note", Entry{ID: "x/N1", Kind: KindNote}, nil, Verdict{}, false, StateInfo},
		{"wait within its limit", Entry{ID: "x/I4", Kind: KindItem, Wait: &Wait{What: "the audit", Since: at.Add(-time.Hour), MaxMinutes: 120, EscalateTo: "owner"}}, nil, Verdict{}, false, StateBoundary},
		{"wait past its limit", Entry{ID: "x/I5", Kind: KindItem, Wait: &Wait{What: "the audit", Since: at.Add(-3 * time.Hour), MaxMinutes: 120, EscalateTo: "owner"}}, nil, Verdict{}, false, StateWarn},
		{"handed out", Entry{ID: "x/I6", Kind: KindItem, HandedTo: &Handed{Line: "3-ci", At: at}}, nil, Verdict{}, false, StateInfo},
		{"decided", Entry{ID: "x/D1", Kind: KindDecided, Revisit: "three cards a week"}, nil, Verdict{}, false, StateInfo},
	} {
		got := stateOf(tc.e, tc.commits, tc.v, tc.audited, at)
		if got.Status != tc.want || got.Reason == "" {
			t.Errorf("%s: %s (%s), want %s", tc.name, got.Status, got.Reason, tc.want)
		}
	}
}

// Origin: the Owner asked each thread whether it was alive (12-02). The lamp
// says it from the records: ok within six hours of the newest activity, warn
// within a day, fail after; a day of unread mail warns even when active.
func TestLivenessLamp(t *testing.T) {
	now := time.Date(2026, 12, 2, 20, 0, 0, 0, time.UTC)
	ago := func(d time.Duration) *time.Time { t := now.Add(-d); return &t }
	for _, tc := range []struct {
		name string
		l    Liveness
		want string
	}{
		{"nothing", Liveness{}, StateUnknown},
		{"active", Liveness{LastCommitAt: ago(time.Hour)}, StateOK},
		{"quiet", Liveness{LastLedgerAt: ago(10 * time.Hour)}, StateWarn},
		{"gone", Liveness{LastStatusAt: ago(40 * time.Hour)}, StateFail},
		{"active but not reading", Liveness{LastCommitAt: ago(time.Hour), Unread: 6, LastMailReadAt: ago(200 * time.Hour)}, StateWarn},
	} {
		l := tc.l
		l.judge(now)
		if l.Lamp != tc.want || l.Reason == "" {
			t.Errorf("%s: %s (%s), want %s", tc.name, l.Lamp, l.Reason, tc.want)
		}
	}
}

// Origin: 2026-12-02, the first lines to write their ledgers. The workshop's
// items done before it carried LANE trailers read unknown with no way to
// close them; the metrics line's monitoring manifests take effect by
// apply_manifest, which no release carries, so their items stayed pending.
func TestStateFromNamedCommitsApplyAndDropped(t *testing.T) {
	at := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	untrailed := Commit{Repo: "bifrost-platform", SHA: "abcdef1234", At: at, Landed: true, ProdAt: at}
	applied := Commit{Repo: "bifrost-trade-infra", SHA: "130038bb99", At: at, Work: []string{"LANE-M"}, Landed: true, AppliedAt: at, ApplyRun: "apply-plan-130038bb-1"}
	landedOnly := Commit{Repo: "bifrost-trade-infra", SHA: "deadbeef00", At: at, Work: []string{"LANE-M"}, Landed: true}
	named := Entry{ID: "x/I1", Kind: KindItem, Commits: []string{"bifrost-platform@abcdef1"}}
	if got := stateOf(named, []Commit{untrailed}, Verdict{}, false, at); got.Status != StateOK {
		t.Errorf("a named commit on PROD: %s (%s)", got.Status, got.Reason)
	}
	// Positive control for the line above: the same sha in another repository is not named.
	other := untrailed
	other.Repo = "bifrost-ui"
	if got := stateOf(named, []Commit{other}, Verdict{}, false, at); got.Status != StateUnknown {
		t.Errorf("another repository's commit: %s", got.Status)
	}
	m := Entry{ID: "x/I2", Kind: KindItem, Work: []string{"LANE-M"}}
	if got := stateOf(m, []Commit{applied}, Verdict{}, false, at); got.Status != StateOK || got.Evidence[0].Note != "applied by apply-plan-130038bb-1" {
		t.Errorf("an applied manifest: %s (%s) %+v", got.Status, got.Reason, got.Evidence)
	}
	if got := stateOf(m, []Commit{applied, landedOnly}, Verdict{}, false, at); got.Status != StatePending {
		t.Errorf("one landed, not applied: %s", got.Status)
	}
	d := Entry{ID: "x/I3", Kind: KindItem, Work: []string{"LANE-M"}, Dropped: "superseded by I2"}
	if got := stateOf(d, []Commit{landedOnly}, Verdict{}, false, at); got.Status != StateInfo {
		t.Errorf("dropped: %s", got.Status)
	}
}

// Origin: the UI ledger line (12-02) parsed the wait's end out of the
// reason's UTC ISO text; the Owner (12-02) found the all-lines page without
// focus. A wait gives until; a line leads with its worst open entry.
func TestUntilAndHeadline(t *testing.T) {
	since := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	e := Entry{ID: "5-approvals/I1", Kind: KindItem, Wait: &Wait{What: "rows", Since: since, MaxMinutes: 60, EscalateTo: "1-plan"}}
	st := stateOf(e, nil, Verdict{}, false, since.Add(time.Minute))
	if st.Until == nil || !st.Until.Equal(since.Add(time.Hour)) {
		t.Fatalf("until: %v", st.Until)
	}
	soon, late := since.Add(time.Hour), since.Add(2*time.Hour)
	d := LineDetail{
		Items: []ItemView{
			{ID: "x/I1", State: State{Status: StateBoundary, Until: &late}},
			{ID: "x/I2", State: State{Status: StateBoundary, Until: &soon}},
			{ID: "x/I3", State: State{Status: StateInfo}},
		},
	}
	if h := headline(d); h == nil || h.ID != "x/I2" {
		t.Fatalf("soonest wait leads: %+v", h)
	}
	d.Standards = []StandardView{{ID: "x/S1", Reading: &ReadingView{Status: StateWarn, Reason: "5 over the target 0"}}}
	if h := headline(d); h == nil || h.ID != "x/S1" {
		t.Fatalf("a warning reading leads a wait: %+v", h)
	}
	d.Items = append(d.Items, ItemView{ID: "x/I4", State: State{Status: StateFail}})
	if h := headline(d); h == nil || h.ID != "x/I4" {
		t.Fatalf("fail leads: %+v", h)
	}
	if h := headline(LineDetail{Items: []ItemView{{ID: "x/I5", State: State{Status: StateOK}}}}); h != nil {
		t.Fatalf("nothing to look at: %+v", h)
	}
}

// 2026-12-09 PROD: a named commit the lineage holds none of was served at
// 0001-01-01, and the page read it waiting 739959 days. No time, no field.
func TestEvidenceWithoutATimeServesNone(t *testing.T) {
	for at, want := range map[time.Time]bool{{}: false, time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC): true} {
		b, err := json.Marshal(EvidenceRef{Kind: "commit", Ref: "r@s", At: at})
		if err != nil || strings.Contains(string(b), `"at"`) != want {
			t.Fatalf("%s %v", b, err)
		}
	}
}
