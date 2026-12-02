package ledger

import (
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
	} {
		got := stateOf(tc.e, tc.commits, tc.v, tc.audited)
		if got.Status != tc.want || got.Reason == "" {
			t.Errorf("%s: %s (%s), want %s", tc.name, got.Status, got.Reason, tc.want)
		}
	}
}
