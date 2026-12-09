package ledger

import (
	"context"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

type recHost struct {
	Host
	db eventlog.DB
}

func (h recHost) DB() eventlog.DB { return h.db }

// Origin: PROD 2026-12-06 19:34 CT (10-cockpit, task m_01M971B2Q3M8W0EGHGSHZX5Z5V;
// 5-approvals/I34): for a minute after a release the line read 25, 31, 33 of
// 44 delivered with items unread while the commit lineage was read again. A
// page computed with every commit read records each item's delivery; a page
// that cannot read the commits reads the record while the item's version is
// the one it was computed under.
func TestRecordedDeliveryStandsInWhileCommitsAreNotRead(t *testing.T) {
	t.Parallel()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{Now: func() time.Time { return now }}}
	item := Entry{ID: "l/I2", Line: "l", Kind: KindItem, Work: []string{"W"}}
	v1 := Version{Entry: item, At: now.Add(-5 * time.Hour)}
	live := Commit{Repo: "p", SHA: "a", At: now.Add(-4 * time.Hour), Work: []string{"W"}, Landed: true, ProdAt: now.Add(-3 * time.Hour)}
	page := func(why string, vs ...Version) context.Context {
		ctx := withPageMemo(context.WithValue(context.Background(), commitsUnreadKey{}, &why))
		pageVersions(ctx, map[string][]Version{item.ID: vs})
		return ctx
	}

	// A table with no row: the unread page reads not read (as before).
	st := rt.state(page("lineage building", v1), item, nil)
	if !st.Unread || st.Delivery == nil || st.Delivery.Delivered {
		t.Fatalf("no row: %+v unread %v", st.Delivery, st.Unread)
	}
	// Every commit read: delivered, and recorded.
	st = rt.state(page("", v1), item, []Commit{live})
	if st.Unread || st.Delivery == nil || !st.Delivery.Delivered {
		t.Fatalf("all read: %+v", st.Delivery)
	}
	// The next page, commits not read: the record stands in.
	st = rt.state(page("lineage building", v1), item, nil)
	if st.Unread || st.Delivery == nil || !st.Delivery.Delivered || !st.Delivery.DeliveredAt.Equal(live.ProdAt) {
		t.Fatalf("recorded delivery not read: %+v unread %v", st.Delivery, st.Unread)
	}
	// Some commits not read: still delivered by the record.
	unread := Commit{Repo: "p", SHA: "b", At: now.Add(-4 * time.Hour), Work: []string{"W"}, Landed: true, ReachUnknown: true}
	onMain := Commit{Repo: "p", SHA: "c", At: now.Add(-time.Hour), Work: []string{"W"}, Landed: true}
	if st = rt.state(page("", v1), item, []Commit{unread, onMain}); st.Unread || !st.Delivery.Delivered {
		t.Fatalf("partly read with a record: %+v unread %v", st.Delivery, st.Unread)
	}
	// Negative control: a version that changes the item's work makes the row stale.
	v2 := Version{Entry: item, At: now.Add(-time.Minute)}
	v2.Work = []string{"W", "W2"}
	st = rt.state(page("lineage building", v1, v2), item, nil)
	if !st.Unread || st.Delivery.Delivered {
		t.Fatalf("stale row read: %+v unread %v", st.Delivery, st.Unread)
	}
}

// Origin: PROD 2026-12-06 21:00 CT (5-approvals/I34): 18 rows read not
// delivered for items every warm page served delivered, 13 "no commit names
// it in the window", so a process just started read them undelivered. A
// page whose window holds none of the item's commits writes nothing, and a
// delivered row is not taken back under the same version. Negative control:
// a newer version may record not delivered.
func TestADeliveredRowIsNotTakenBackUnderTheSameVersion(t *testing.T) {
	t.Parallel()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{Now: func() time.Time { return now }}}
	item := Entry{ID: "l/I3", Line: "l", Kind: KindItem, Work: []string{"W"}}
	v1 := Version{Entry: item, At: now.Add(-5 * time.Hour)}
	live := Commit{Repo: "p", SHA: "a", At: now.Add(-4 * time.Hour), Work: []string{"W"}, Landed: true, ProdAt: now.Add(-3 * time.Hour)}
	page := func(why string, vs ...Version) context.Context {
		ctx := withPageMemo(context.WithValue(context.Background(), commitsUnreadKey{}, &why))
		pageVersions(ctx, map[string][]Version{item.ID: vs})
		return ctx
	}
	if st := rt.state(page("", v1), item, []Commit{live}); !st.Delivery.Delivered {
		t.Fatalf("all read: %+v", st.Delivery)
	}
	// The window holds none of its commits: nothing is written.
	if st := rt.state(page("", v1), item, []Commit{}); st.Delivery.Delivered {
		t.Fatalf("the short window should read not delivered on its page: %+v", st.Delivery)
	}
	// Not delivered under the same version: nothing is written.
	rt.record(page("", v1), item, &Delivery{Why: "1 of 2 commits live: 1 on main, not on PROD", Stages: &Stages{OnMain: 1}})
	if st := rt.state(page("lineage building", v1), item, nil); st.Unread || !st.Delivery.Delivered {
		t.Fatalf("the row was taken back: %+v unread %v", st.Delivery, st.Unread)
	}
	// A version that changes its commits records what it computes.
	v2 := Version{Entry: item, At: now.Add(-time.Minute)}
	v2.Commits = []string{"p@c"}
	rt.record(page("", v1, v2), item, &Delivery{Why: "1 of 2 commits live: 1 on main, not on PROD", Stages: &Stages{OnMain: 1}})
	if st := rt.state(page("lineage building", v1, v2), item, nil); st.Delivery.Delivered || st.Unread {
		t.Fatalf("a newer version's row: %+v unread %v", st.Delivery, st.Unread)
	}
}

// Origin: PROD 2026-12-06 21:29 CT (5-approvals/I34): 0-foundation-decouple/I2
// and I26 served delivered with later commits whose repository's PROD is not
// read, and no page wrote their rows, so a process just started read them
// undelivered. A delivery is recorded with later commits not read.
func TestADeliveryWithLaterCommitsNotReadIsRecorded(t *testing.T) {
	t.Parallel()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{Now: func() time.Time { return now }}}
	item := Entry{ID: "l/I4", Line: "l", Kind: KindItem, Work: []string{"W"}}
	v1 := Version{Entry: item, At: now.Add(-5 * time.Hour)}
	live := Commit{Repo: "p", SHA: "a", At: now.Add(-4 * time.Hour), Work: []string{"W"}, Landed: true, ProdAt: now.Add(-3 * time.Hour)}
	later := Commit{Repo: "q", SHA: "b", At: now.Add(-time.Hour), Work: []string{"W"}, Landed: true, ReachUnknown: true}
	page := func(why string, vs ...Version) context.Context {
		ctx := withPageMemo(context.WithValue(context.Background(), commitsUnreadKey{}, &why))
		pageVersions(ctx, map[string][]Version{item.ID: vs})
		return ctx
	}
	st := rt.state(page("", v1), item, []Commit{live, later})
	if st.Unread || st.Delivery == nil || !st.Delivery.Delivered || st.Delivery.Stages == nil || st.Delivery.Stages.Unread == 0 {
		t.Fatalf("delivered with a later commit not read: %+v unread %v", st.Delivery, st.Unread)
	}
	if st = rt.state(page("lineage building", v1), item, nil); st.Unread || !st.Delivery.Delivered {
		t.Fatalf("the delivery was not recorded: %+v unread %v", st.Delivery, st.Unread)
	}
}

// Origin: PROD 2026-12-06 21:30 CT (10-cockpit/I44): an item rewritten with
// only its text changed read "0 of 1 commits live: 1 on STG, not on PROD"
// while its infra commit's release step was not read; its row, written
// under the version before, no longer stood in. A version that changes only
// the title or text keeps the row. Negative control: one that changes the
// work does not (TestRecordedDeliveryStandsInWhileCommitsAreNotRead).
func TestATextOnlyRewriteKeepsTheRecordedDelivery(t *testing.T) {
	t.Parallel()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{Now: func() time.Time { return now }}}
	item := Entry{ID: "l/I5", Line: "l", Kind: KindItem, Work: []string{"W"}}
	v1 := Version{Entry: item, At: now.Add(-5 * time.Hour)}
	live := Commit{Repo: "p", SHA: "a", At: now.Add(-4 * time.Hour), Work: []string{"W"}, Landed: true, ProdAt: now.Add(-3 * time.Hour)}
	page := func(why string, vs ...Version) context.Context {
		ctx := withPageMemo(context.WithValue(context.Background(), commitsUnreadKey{}, &why))
		pageVersions(ctx, map[string][]Version{item.ID: vs})
		return ctx
	}
	if st := rt.state(page("", v1), item, []Commit{live}); !st.Delivery.Delivered {
		t.Fatalf("all read: %+v", st.Delivery)
	}
	v2 := Version{Entry: item, At: now.Add(-time.Minute)}
	v2.Title, v2.Text = "rewritten", "only the text"
	if st := rt.state(page("lineage building", v1, v2), v2.Entry, nil); st.Unread || !st.Delivery.Delivered {
		t.Fatalf("a text-only rewrite dropped the row: %+v unread %v", st.Delivery, st.Unread)
	}
}

// Origin: PROD 2026-12-08 (3-4-verify-release-ci's release.drift probe):
// 10-cockpit's commits_done read 569, 620, 622, 569, 567, 602, 567 across
// release snapshots while a direct read gave 647 and items_unread 0: items
// read delivered by their recorded delivery while their commits were not
// all read counted short. Such an item says counts_unread and its rollup
// counts it; a fully read item does not (negative control).
func TestARecordStandingInSaysItsCountsAreNotRead(t *testing.T) {
	t.Parallel()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{Now: func() time.Time { return now }}}
	item := Entry{ID: "l/I5", Line: "l", Kind: KindItem, Work: []string{"W"}}
	v1 := Version{Entry: item, At: now.Add(-5 * time.Hour)}
	live := Commit{Repo: "p", SHA: "a", At: now.Add(-4 * time.Hour), Work: []string{"W"}, Landed: true, ProdAt: now.Add(-3 * time.Hour)}
	page := func(why string) context.Context {
		ctx := withPageMemo(context.WithValue(context.Background(), commitsUnreadKey{}, &why))
		pageVersions(ctx, map[string][]Version{item.ID: {v1}})
		return ctx
	}
	st := rt.state(page(""), item, []Commit{live})
	if st.Unread || st.CountsUnread || !st.Delivery.Delivered {
		t.Fatalf("all read: %+v counts_unread %v", st.Delivery, st.CountsUnread)
	}
	r := newRollup()
	r.add(ItemView{State: st})
	if r.ItemsCountsUnread != 0 || r.CommitsDone != 1 {
		t.Fatalf("all read rollup: %+v", r)
	}
	// The lineage not read: the record stands in, the counts say so.
	st = rt.state(page("lineage building"), item, nil)
	if st.Unread || !st.CountsUnread || !st.Delivery.Delivered {
		t.Fatalf("record stands in: %+v unread %v counts_unread %v", st.Delivery, st.Unread, st.CountsUnread)
	}
	// A commit whose PROD is not read: delivered by the live one, counts short.
	unread := Commit{Repo: "p", SHA: "b", At: now.Add(-2 * time.Hour), Work: []string{"W"}, Landed: true, ReachUnknown: true}
	st = rt.state(page(""), item, []Commit{live, unread})
	if st.Unread || !st.CountsUnread || !st.Delivery.Delivered {
		t.Fatalf("partly read: %+v unread %v counts_unread %v", st.Delivery, st.Unread, st.CountsUnread)
	}
	r = newRollup()
	r.add(ItemView{State: st})
	if r.ItemsCountsUnread != 1 || r.ItemsUnread != 0 {
		t.Fatalf("partly read rollup: %+v", r)
	}
}

// Origin: PROD 2026-12-09 (the shell line's letter): the page of a line an
// item was handed to wrote the item's delivery with no line, and the table
// refused the row (ledger_delivery_line_check) on every read.
func TestAHandedInItemsDeliveryIsRecordedUnderItsLine(t *testing.T) {
	t.Parallel()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{Now: func() time.Time { return now }}}
	v := Version{Entry: Entry{ID: "l/I5", Line: "l", Kind: KindItem, Title: "t", HandedTo: &Handed{Line: "m", At: now}}, Version: 1, At: now.Add(-time.Hour)}
	latest, all := map[string]Version{v.ID: v}, map[string][]Version{v.ID: {v}}
	why := ""
	ctx := withPageMemo(context.WithValue(context.Background(), commitsUnreadKey{}, &why))
	pageVersions(ctx, all)
	if d := rt.detail(ctx, "m", latest, all, []Commit{}); len(d.HandedIn) != 1 {
		t.Fatalf("handed in: %+v", d.HandedIn)
	}
	var line string
	if err := pool.QueryRow(context.Background(), `SELECT line FROM agentrt.ledger_delivery WHERE item_id = 'l/I5'`).Scan(&line); err != nil || line != "l" {
		t.Fatalf("recorded line %q: %v", line, err)
	}
}
