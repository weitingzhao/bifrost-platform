package ledger

import (
	"testing"
	"time"
)

// 2026-12-09, the shell line: nine items said they waited on the Owner with
// no card or question, and no page listed them. Controls: one with a request
// (its card is counted), one delivered, one waiting on another line.
func TestOwnerWaitsAreTheOnesNoCardCarries(t *testing.T) {
	at := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	wait := func(what string, on ...string) *Wait {
		return &Wait{What: what, Since: at, MaxMinutes: 60, EscalateTo: "x", On: on}
	}
	latest := map[string]Version{}
	d := LineDetail{ID: "a"}
	add := func(id, status string, delivered bool, e Entry) {
		e.ID, e.Line, e.Kind = id, "a", KindItem
		latest[id] = Version{Entry: e}
		d.Items = append(d.Items, ItemView{ID: id, Kind: KindItem, State: State{Status: status, Delivery: &Delivery{Delivered: delivered}}})
	}
	add("a/I1", StateBoundary, false, Entry{Wait: wait("等 Owner 放行")})
	add("a/I2", StateWarn, false, Entry{Wait: wait("R7 到没到", "owner")})
	add("a/I3", StateBoundary, false, Entry{Wait: wait("Owner"), Request: "approval:9"})
	add("a/I4", StateBoundary, true, Entry{Wait: wait("Owner")})
	add("a/I5", StateBoundary, false, Entry{Wait: wait("b 线回信", "b")})
	add("a/I6", StateBoundary, false, Entry{WaitingOn: "owner"})
	var got []string
	for _, w := range ownerWaits([]LineDetail{d}, latest) {
		got = append(got, w.ID+":"+w.By)
	}
	if len(got) != 3 || got[0] != "a/I1:words" || got[1] != "a/I2:on" || got[2] != "a/I6:words" {
		t.Fatalf("got %v", got)
	}
}
