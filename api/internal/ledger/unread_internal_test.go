package ledger

import "testing"

// PROD 2026-12-05: in the minute after each platform release the commit
// lineage was not built, every item read pending and a line read 0 done;
// an item not read counts in neither done nor open, and no percent is given.
func TestRollupLeavesUnreadItemsOut(t *testing.T) {
	r := newRollup()
	r.add(ItemView{State: State{Status: StateOK}})
	r.add(ItemView{State: State{Status: StatePending}})
	r.finish()
	// Control: all read, the percent is done of done and open.
	if r.PercentDone == nil || *r.PercentDone != 50 || r.ItemsUnread != 0 {
		t.Fatalf("read: %+v", r)
	}
	r.add(ItemView{State: State{Status: StatePending, Unread: true}})
	r.finish()
	if r.PercentDone != nil || r.ItemsUnread != 1 || r.ItemsOpen != 1 || r.ItemsDone != 1 || r.ItemsTotal != 3 {
		t.Fatalf("one not read: %+v", r)
	}
	m := newRollup()
	m.merge(*r)
	m.finish()
	if m.ItemsUnread != 1 || m.PercentDone != nil {
		t.Fatalf("merged: %+v", m)
	}
}
