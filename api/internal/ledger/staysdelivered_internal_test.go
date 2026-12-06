package ledger

import (
	"context"
	"testing"
	"time"
)

// Origin: PROD 2026-12-06 16:48–16:54 CT (10-cockpit/G1, letter
// m_01M96S02HGHTHQ1J6B2XRAJG3T): G1 read 9, 8, 10 of 12 delivered while new
// commits of delivered items went from main to PROD. A delivered item stays
// delivered from its first moment; later commits are in flight, by stage.
func TestDeliveredItemStaysDelivered(t *testing.T) {
	t0 := time.Date(2026, 12, 6, 10, 0, 0, 0, time.UTC)
	h := func(n int) time.Time { return t0.Add(time.Duration(n) * time.Hour) }
	item := Entry{ID: "l/I2", Kind: KindItem, Work: []string{"W"}}
	vs := []Version{{Entry: item, Version: 1, At: h(0)}}
	first := Commit{Repo: "p", SHA: "a", At: h(1), Work: []string{"W"}, Landed: true, ProdAt: h(2)}
	onSTG := Commit{Repo: "p", SHA: "b", At: h(3), Work: []string{"W"}, Landed: true, StgAt: h(4)}
	onMain := Commit{Repo: "p", SHA: "c", At: h(5), Work: []string{"W"}, Landed: true}
	engine := Commit{Repo: "e", SHA: "d", At: h(5), Work: []string{"W"}, Landed: true, StgUnread: true}
	notMain := Commit{Repo: "p", SHA: "f", At: h(6), Work: []string{"W"}}
	mine := []Commit{first, onSTG, onMain, engine, notMain}

	d := keepDelivered(deliveryOf(item, mine, 1, h(2)), vs, mine, releasesOf(mine))
	if !d.Delivered || d.DeliveredAt == nil || !d.DeliveredAt.Equal(h(2)) || d.InFlight != 4 {
		t.Fatalf("delivery = %+v", d)
	}
	if want := (Stages{NotOnMain: 1, OnMain: 2, OnSTG: 1, STGUnread: 1}); d.Stages == nil || *d.Stages != want {
		t.Fatalf("stages = %+v, want %+v", d.Stages, want)
	}
	if want := "delivered; 4 later commits in flight: 1 not on main, 1 on main, not on STG, 1 on main, not on PROD (STG not read), 1 on STG, not on PROD"; d.Why != want {
		t.Fatalf("why = %q\nwant %q", d.Why, want)
	}

	// Once the later ones are live too, delivered_at stays the first moment.
	all := []Commit{first, {Repo: "p", SHA: "b", At: h(3), Work: []string{"W"}, Landed: true, ProdAt: h(7)}}
	if d := keepDelivered(deliveryOf(item, all, 2, h(7)), vs, all, releasesOf(all)); !d.Delivered || !d.DeliveredAt.Equal(h(2)) || d.InFlight != 0 || d.Stages != nil {
		t.Fatalf("all live = %+v", d)
	}

	// Controls. Never all live at once: not delivered, with its stages.
	never := []Commit{{Repo: "p", SHA: "a", At: h(1), Work: []string{"W"}, Landed: true, ProdAt: h(4)}, onSTG}
	if d := keepDelivered(deliveryOf(item, never, 1, h(4)), vs, never, releasesOf(never)); d.Delivered || d.Stages == nil || d.Stages.OnSTG != 1 ||
		d.Why != "1 of 2 commits live: 1 on STG, not on PROD" {
		t.Fatalf("never all live = %+v", d)
	}
	// The version then in force said more: not delivered then; delivered
	// from when a version stopped saying it, if all named were live then.
	more := item
	more.More = true
	vsMore := []Version{{Entry: more, Version: 1, At: h(0)}, {Entry: item, Version: 2, At: h(3)}}
	if _, ok := firstDelivered(vsMore[:1], []Commit{first, onSTG}, nil); ok {
		t.Fatal("delivered under a version that said more")
	}
	if at, ok := firstDelivered(vsMore, []Commit{first}, nil); !ok || !at.Equal(h(3)) {
		t.Fatalf("delivered at %v %v, want when more was dropped", at, ok)
	}
	// No versions read (outside a page): the delivery is left as computed.
	if d := keepDelivered(deliveryOf(item, mine, 1, h(2)), nil, mine, releasesOf(mine)); d.Delivered {
		t.Fatalf("no versions = %+v", d)
	}
}

// A page's load hands the versions to the items' states through the page
// memo; outside a page there are none.
func TestPageVersionsReachTheItems(t *testing.T) {
	all := map[string][]Version{"l/I1": {{Version: 1}}}
	if vs := versionsOf(context.Background(), "l/I1"); vs != nil {
		t.Fatalf("outside a page = %v", vs)
	}
	ctx := withPageMemo(context.Background())
	pageVersions(ctx, all)
	pageVersions(ctx, nil) // a second load of the page keeps the first
	if vs := versionsOf(ctx, "l/I1"); len(vs) != 1 {
		t.Fatalf("in a page = %v", vs)
	}
}

// PROD 2026-12-06 17:39-17:50 CT (m_01M96VCBM5DZ73M6G24WHK4171): commits made
// before a PROD release and landed after it cut its revision read as made
// before it; 10-cockpit/I92 and I3 fell back to not delivered once those
// commits reached STG. A release that did not carry a commit says it was not
// on main yet; one an STG release carried first is not excused.
func TestCommitLandedAfterAReleaseCutDoesNotUndeliver(t *testing.T) {
	t0 := time.Date(2026, 12, 6, 17, 0, 0, 0, time.UTC)
	m := func(n int) time.Time { return t0.Add(time.Duration(n) * time.Minute) }
	item := Entry{ID: "l/I92", Kind: KindItem, Work: []string{"W"}}
	vs := []Version{{Entry: item, Version: 1, At: m(0)}}
	first := Commit{Repo: "p", SHA: "a", At: m(10), Work: []string{"W"}, Landed: true, StgAt: m(30), ProdAt: m(33)}
	late := Commit{Repo: "p", SHA: "b", At: m(25), Work: []string{"W"}, Landed: true, StgAt: m(39)}
	mine := []Commit{first, late}
	d := keepDelivered(deliveryOf(item, mine, 1, m(33)), vs, mine, releasesOf(mine))
	if !d.Delivered || !d.DeliveredAt.Equal(m(33)) || d.InFlight != 1 || d.Stages.OnSTG != 1 {
		t.Fatalf("landed after the cut = %+v", d)
	}
	// Control: on STG before the PROD release that passed it over.
	early := late
	early.StgAt = m(30)
	mine = []Commit{first, early}
	if d := keepDelivered(deliveryOf(item, mine, 1, m(33)), vs, mine, releasesOf(mine)); d.Delivered {
		t.Fatalf("on STG before PROD, not carried = %+v", d)
	}
	// Control: no release of its repository since it was made.
	other := Commit{Repo: "e", SHA: "c", At: m(20), Work: []string{"W"}, Landed: true, StgUnread: true}
	mine = []Commit{first, other}
	if d := keepDelivered(deliveryOf(item, mine, 1, m(33)), vs, mine, releasesOf(mine)); d.Delivered {
		t.Fatalf("no release passed it over = %+v", d)
	}
}
