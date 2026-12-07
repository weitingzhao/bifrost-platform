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
	// Negative control: a newer version of the item makes the row stale.
	v2 := Version{Entry: item, At: now.Add(-time.Minute)}
	v2.Title = "rewritten"
	st = rt.state(page("lineage building", v1, v2), item, nil)
	if !st.Unread || st.Delivery.Delivered {
		t.Fatalf("stale row read: %+v unread %v", st.Delivery, st.Unread)
	}
}
