package ledger

import (
	"context"
	"strings"
	"testing"
	"time"
)

// Origin 2026-12-04: on PROD the CI line's plan said two items waited on the
// Owner (one naming card #865 in free text) while the open-card count said
// none (UI chief of staff, m_01M91SCTCBJJCJQX7704B7CZHG). An item that names
// its card in request reads boundary while the card is pending; once it is
// decided the wait ends whatever waiting_on says; a card that does not exist
// warns. Positive control: the same item without request still reads the
// free-text wait.
func TestItemWaitFollowsTheCardItNames(t *testing.T) {
	cards := map[string]RequestState{"865": {Number: 865, Status: "pending", Open: true}}
	rt := Routes{Evidence: Evidence{Request: func(_ context.Context, kind, ref string) (RequestState, bool, error) {
		if kind != "approval" {
			return RequestState{}, false, nil
		}
		rs, ok := cards[ref]
		return rs, ok, nil
	}}}
	e := Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W-1"}, WaitingOn: "the Owner: card #865", Request: "approval:865"}
	commits := []Commit{{Repo: "p", SHA: "1", Work: []string{"W-1"}, Landed: true, ProdAt: time.Now()}}
	ctx := context.Background()

	if st := rt.state(ctx, e, commits); st.Status != StateBoundary || !strings.Contains(st.Reason, "approval:865 (pending)") {
		t.Fatalf("pending card: %s %q", st.Status, st.Reason)
	}
	cards["865"] = RequestState{Number: 865, Status: "executed"}
	if st := rt.state(ctx, e, commits); st.Status != StateOK || !strings.Contains(st.Reason, "approval:865 executed") {
		t.Fatalf("decided card: %s %q, want ok from its commits", st.Status, st.Reason)
	}
	e.Request = "approval:999"
	if st := rt.state(ctx, e, commits); st.Status != StateWarn {
		t.Fatalf("missing card: %s %q, want warn", st.Status, st.Reason)
	}
	e.Request = ""
	if st := rt.state(ctx, e, commits); st.Status != StateBoundary {
		t.Fatalf("free-text wait: %s %q, want boundary", st.Status, st.Reason)
	}
	if h := hints(Entry{Kind: KindItem, Work: []string{"W-1"}, WaitingOn: "card #865"}, nil); len(h) != 2 {
		t.Fatalf("hints = %q, want the request hint beside the wait one", h)
	}
	ok := Entry{ID: "0-foundation-decouple/I1", Line: "0-foundation-decouple", Kind: KindItem, Title: "t", Request: "question:q_0123456789abcdef"}
	if err := ok.check(); err != nil {
		t.Fatalf("a valid request refused: %v", err)
	}
	for _, bad := range []string{"approval", "card:865", "approval:86 5"} {
		e := ok
		e.Request = bad
		if err := e.check(); err == nil {
			t.Fatalf("request %q accepted", bad)
		}
	}
}
