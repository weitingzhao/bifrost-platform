package ledger

import (
	"context"
	"testing"
	"time"
)

// Origin: PROD 2026-12-06 19:16 CT (10-cockpit, task m_01M971B2Q3M8W0EGHGSHZX5Z5V):
// a minute after a platform release, 10-cockpit read 25 of 43 delivered for 35.
// I2 read "21 of 89 commits live, 68 where PROD or main is not read" and
// counted undelivered because it also had commits on main; I24, delivered by
// another item, followed it. An item not delivered while some of its commits
// are not read reads not read, and so does an item delivered by it.
func TestUnreadCommitsLeaveAnItemNotRead(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	rt := Routes{Evidence: Evidence{Now: func() time.Time { return now }}}
	ctx := context.Background()
	live := Commit{Repo: "p", SHA: "a", At: now.Add(-3 * time.Hour), Work: []string{"W"}, Landed: true, ProdAt: now.Add(-2 * time.Hour)}
	unread := Commit{Repo: "p", SHA: "b", At: now.Add(-3 * time.Hour), Work: []string{"W"}, Landed: true, ReachUnknown: true}
	onMain := Commit{Repo: "p", SHA: "c", At: now.Add(-time.Hour), Work: []string{"W"}, Landed: true}
	item := Entry{ID: "l/I2", Line: "l", Kind: KindItem, Work: []string{"W"}}

	st := rt.state(ctx, item, []Commit{live, unread, onMain})
	if st.Delivery == nil || st.Delivery.Delivered || !st.Unread {
		t.Fatalf("unread commits beside one on main: unread %v, %+v", st.Unread, st.Delivery)
	}
	// Controls: every commit read leaves it undelivered and read; an item
	// that says more is undelivered whatever is read.
	if st := rt.state(ctx, item, []Commit{live, onMain}); st.Unread {
		t.Fatalf("all read: %+v", st.Delivery)
	}
	more := item
	more.More = true
	if st := rt.state(ctx, more, []Commit{live, unread}); st.Unread {
		t.Fatal("an item that says more read as not read")
	}

	latest := map[string]Version{"l/I2": {Entry: item}}
	parent := Entry{ID: "l/I24", Line: "l", Kind: KindItem, DeliveredBy: []string{"l/I2"}}
	ps := rt.state(ctx, parent, []Commit{live, unread, onMain})
	rt.follow(ctx, &ps, parent, latest, []Commit{live, unread, onMain}, map[string]*ReadingView{})
	if ps.Delivery == nil || ps.Delivery.Delivered || !ps.Unread {
		t.Fatalf("delivered by an item not read: unread %v, %+v", ps.Unread, ps.Delivery)
	}
	ps = rt.state(ctx, parent, []Commit{live})
	rt.follow(ctx, &ps, parent, latest, []Commit{live}, map[string]*ReadingView{})
	if ps.Unread || ps.Delivery == nil || !ps.Delivery.Delivered {
		t.Fatalf("delivered by a delivered item: unread %v, %+v", ps.Unread, ps.Delivery)
	}
}
