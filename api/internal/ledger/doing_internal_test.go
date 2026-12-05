package ledger

import (
	"context"
	"testing"
	"time"
)

// Origin: 2026-12-03, the map line's workforce page shows each seat's doing
// (its newest open item) and could not reach the ledger's own judgement of
// open. Done, decided, handed-out items and notes are not doing; among the
// open ones the newest version wins; a line with none has nil.
func TestDoingIsTheNewestOpenItem(t *testing.T) {
	t0 := time.Date(2026, 12, 3, 6, 0, 0, 0, time.UTC)
	ver := func(e Entry, at time.Time) Version { return Version{Entry: e, At: at, Version: 1} }
	older := ver(Entry{ID: "5-approvals/I1", Line: "5-approvals", Kind: KindItem, Title: "older open", WaitingOn: "the audit"}, t0)
	newer := ver(Entry{ID: "5-approvals/I2", Line: "5-approvals", Kind: KindItem, Title: "newer open", WaitingOn: "the Owner"}, t0.Add(time.Hour))
	dropped := ver(Entry{ID: "5-approvals/I3", Line: "5-approvals", Kind: KindItem, Title: "dropped", Dropped: "not needed"}, t0.Add(2*time.Hour))
	note := ver(Entry{ID: "5-approvals/N1", Line: "5-approvals", Kind: KindNote, Title: "a note"}, t0.Add(3*time.Hour))
	latest := map[string]Version{older.ID: older, newer.ID: newer, dropped.ID: dropped, note.ID: note}
	all := map[string][]Version{}
	for id, v := range latest {
		all[id] = []Version{v}
	}
	rt := Routes{}
	got := rt.doing(context.Background(), "5-approvals", latest, all, nil)
	if got == nil || got.ID != newer.ID || !got.UpdatedAt.Equal(newer.At) {
		t.Fatalf("doing = %+v, want %s", got, newer.ID)
	}
	// 2026-12-05, task m_01M93A5YYV9SMYG3032KS9NFWQ: an idle team's opener is
	// told how many items remain; dropped items and notes are not open.
	if got.Open != 2 {
		t.Fatalf("open = %d, want 2", got.Open)
	}
	if rt.doing(context.Background(), "11-station", latest, all, nil) != nil {
		t.Fatal("a line with no entries has no doing")
	}
	// 2026-12-04: the workforce page called Doing once per seat, a whole
	// ledger read each; Doings answers all seats from one read, the same.
	many := rt.doings(context.Background(), []string{"5-approvals", "11-station"}, latest, all, nil)
	if len(many) != 2 || many["5-approvals"] == nil || many["5-approvals"].ID != newer.ID || many["11-station"] != nil {
		t.Fatalf("doings = %+v, want 5-approvals at %s and 11-station nil", many, newer.ID)
	}
}
