package ledger

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

func seededLedger(t *testing.T) eventlog.DB {
	t.Helper()
	db := agentrttest.MigratedWith(t, "seeded", func(ctx context.Context, owner *pgx.Conn) error {
		_, err := actor.Seed(ctx, owner)
		return err
	})
	return db.Pool(t, db.Runtime)
}

// Origin: 5-approvals/I43 (items of 10-cockpit to move to 8-4-cadence):
// moving an item keeps its Work and delivery, the old line's page counts it
// nowhere and lists it under moved, the new line counts it, a delivered_by
// naming the old id follows it, a round of the old line that held it reads
// it as included under the new id, and the old id's versions carry moved_to.
func TestAMovedItemCountsOnItsNewLineAndItsOldIDResolves(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := seededLedger(t)
	w := actor.Writer{Actor: "thread:local_a", Token: "test"}
	all := func(string) []string { return []string{"a", "b", "c"} }
	now := time.Now().UTC().Truncate(time.Second)
	started := now.Add(-48 * time.Hour)
	for _, e := range []Entry{
		{ID: "a/S1", Kind: KindStandard, Title: "s", Measure: "we look"},
		{ID: "a/R1", Kind: KindRound, Title: "r", Started: &started},
		{ID: "a/I1", Kind: KindItem, Title: "delivered", Work: []string{"W-1"}, Round: "a/R1", Standards: []string{"a/S1"}},
		{ID: "a/I2", Kind: KindItem, Title: "open", Work: []string{"W-2"}, Round: "a/R1"},
		{ID: "b/I1", Kind: KindItem, Title: "b's own", Work: []string{"W-3"}},
		{ID: "c/I1", Kind: KindItem, Title: "delivered by a/I1", DeliveredBy: []string{"a/I1"}},
	} {
		if _, err := Write(ctx, pool, all, w, e); err != nil {
			t.Fatalf("write %s: %v", e.ID, err)
		}
	}
	t0 := now.Add(-72 * time.Hour)
	commits := []Commit{
		{Repo: "bifrost-platform", SHA: "a1", Work: []string{"W-1"}, Landed: true, At: t0, ProdAt: t0.Add(time.Hour)},
		{Repo: "bifrost-platform", SHA: "a2", Work: []string{"W-2"}, Landed: true, At: t0},
		{Repo: "bifrost-platform", SHA: "a3", Work: []string{"W-3"}, Landed: true, At: t0},
	}
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{
		Commits: func(context.Context) ([]Commit, error) { return commits, nil },
		Now:     func() time.Time { return now },
	}}
	page := func(line string) LineDetail {
		ctx := withPageMemo(ctx)
		latest, all, cs, err := rt.load(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return rt.detail(ctx, line, latest, all, cs)
	}
	find := func(d LineDetail, id string) *ItemView {
		for _, iv := range append(append([]ItemView{}, d.Items...), d.Done.every...) {
			if iv.ID == id {
				return &iv
			}
		}
		return nil
	}
	before := page("a")
	if before.Rollup.ItemsTotal != 2 || before.Rollup.ItemsDelivered != 1 || page("b").Rollup.ItemsTotal != 1 {
		t.Fatalf("before: a %+v", before.Rollup)
	}
	wasAt := find(before, "a/I1").Delivery.DeliveredAt

	res, err := Move(ctx, pool, func(string) []string { return []string{"a"} }, w, MoveRequest{FromIDs: []string{"a/I1"}, ToLine: "b"})
	if err != nil || !slices.Equal(res.Moved, []MovePair{{From: "a/I1", To: "b/I2"}}) || len(res.Skipped) != 0 {
		t.Fatalf("move: %+v %v", res, err)
	}

	a, b := page("a"), page("b")
	if a.Rollup.ItemsTotal != 1 || a.Rollup.ItemsDelivered != 0 || find(a, "a/I1") != nil {
		t.Fatalf("old line still counts it: %+v", a.Rollup)
	}
	if a.Moved.Count != 1 || !slices.Equal(a.Moved.IDs, []string{"a/I1"}) {
		t.Fatalf("moved: %+v", a.Moved)
	}
	if b.Rollup.ItemsTotal != 2 || b.Rollup.ItemsDelivered != 1 {
		t.Fatalf("new line: %+v", b.Rollup)
	}
	cp := find(b, "b/I2")
	if cp == nil || cp.Delivery == nil || !cp.Delivery.Delivered || !cp.Delivery.DeliveredAt.Equal(*wasAt) {
		t.Fatalf("the copy's delivery is not the old one's (%v): %+v", wasAt, cp)
	}
	if !slices.Equal(cp.Work, []string{"W-1"}) || !slices.Contains(cp.Refs, "a/I1") || !slices.Contains(cp.Refs, "a/S1") || len(cp.Standards) != 0 {
		t.Fatalf("copy: work %v refs %v standards %v", cp.Work, cp.Refs, cp.Standards)
	}
	// The round that held it reads it as included under its new id, and still sums both.
	if len(a.Rounds) != 1 || slices.Contains(a.Rounds[0].Items, "a/I1") {
		t.Fatalf("rounds: %+v", a.Rounds)
	}
	r := a.Rounds[0]
	if len(r.Included) != 1 || r.Included[0].ID != "b/I2" || r.Included[0].Line != "b" || r.Included[0].Delivery == nil || !r.Included[0].Delivery.Delivered ||
		r.Rollup.ItemsTotal != 2 || r.Rollup.ItemsDelivered != 1 {
		t.Fatalf("round: included %+v rollup %+v", r.Included, r.Rollup)
	}
	// delivered_by naming the old id follows it.
	c := find(page("c"), "c/I1")
	if c == nil || c.Delivery == nil || !c.Delivery.Delivered {
		t.Fatalf("delivered_by on the old id: %+v", c)
	}
	for _, ev := range c.Evidence {
		if ev.Note == "no such item" {
			t.Fatalf("delivered_by reads the old id as missing: %+v", c.Evidence)
		}
	}
	// The old id keeps its versions, the newest naming the copy.
	vs, err := History(ctx, pool, "a/I1")
	if err != nil || len(vs) != 2 || vs[1].MovedTo != "b/I2" || vs[0].MovedTo != "" {
		t.Fatalf("history: %+v %v", vs, err)
	}
	if raw, _ := json.Marshal(vs[1]); !strings.Contains(string(raw), `"moved_to":"b/I2"`) {
		t.Fatalf("the version does not carry moved_to: %s", raw)
	}
}

// Origin: 5-approvals/I43. A move run again moves nothing and reports what
// had moved; a writer that does not sit the items' line is refused (the
// route answers 403), and from_ids of two lines are refused before anything
// is written.
func TestMoveIsIdempotentAndTheItemsLinesOwn(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := seededLedger(t)
	w := actor.Writer{Actor: "thread:local_a", Token: "test"}
	other := actor.Writer{Actor: "thread:local_b", Token: "test"}
	seats := func(who string) []string {
		if who == w.Actor {
			return []string{"a"}
		}
		return []string{"b"}
	}
	for _, e := range []Entry{
		{ID: "a/I1", Kind: KindItem, Title: "one", Work: []string{"W-1"}},
		{ID: "a/I2", Kind: KindItem, Title: "two", Work: []string{"W-2"}},
		{ID: "b/I1", Kind: KindItem, Title: "b's", Work: []string{"W-3"}},
		{ID: "b/R1", Kind: KindRound, Title: "b's round"},
	} {
		if _, err := Write(ctx, pool, func(string) []string { return []string{"a", "b"} }, w, e); err != nil {
			t.Fatalf("write %s: %v", e.ID, err)
		}
	}
	req := MoveRequest{FromIDs: []string{"a/I1", "a/I2"}, ToLine: "b", ToRound: "b/R1"}
	if _, err := Move(ctx, pool, seats, other, req); !errors.Is(err, ErrNotYours) {
		t.Fatalf("a writer not on a moved: %v", err)
	}
	rec := httptest.NewRecorder()
	body, _ := json.Marshal(req)
	Routes{Host: moveHost{db: pool, who: other}, Seats: seats}.HandleMove(rec, httptest.NewRequest(http.MethodPost, "/ledger/move", strings.NewReader(string(body))))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("route: %d %s", rec.Code, rec.Body)
	}
	if _, err := Move(ctx, pool, func(string) []string { return []string{"a", "b"} }, w, MoveRequest{FromIDs: []string{"a/I1", "b/I1"}, ToLine: "c"}); !errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("two lines' items: %v", err)
	}
	res, err := Move(ctx, pool, seats, w, req)
	want := []MovePair{{From: "a/I1", To: "b/I2"}, {From: "a/I2", To: "b/I3"}}
	if err != nil || !slices.Equal(res.Moved, want) || len(res.Skipped) != 0 {
		t.Fatalf("move: %+v %v", res, err)
	}
	latest, _ := Read(ctx, pool)
	if latest["b/I2"].Round != "b/R1" || latest["b/I3"].By != w.Actor {
		t.Fatalf("copies: %+v %+v", latest["b/I2"], latest["b/I3"])
	}
	n := len(latest)
	res, err = Move(ctx, pool, seats, w, req)
	if err != nil || len(res.Moved) != 0 || !slices.Equal(res.Skipped, want) {
		t.Fatalf("again: %+v %v", res, err)
	}
	if latest, _ = Read(ctx, pool); len(latest) != n {
		t.Fatalf("the rerun wrote entries: %d, was %d", len(latest), n)
	}
	// Negative control: moved_to on the item's own line is refused.
	if _, err := Write(ctx, pool, seats, w, Entry{ID: "a/I3", Kind: KindItem, Title: "x", MovedTo: "a/I1"}); !errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("moved_to on its own line: %v", err)
	}
}

// moveHost answers HandleMove with one writer.
type moveHost struct {
	Host
	db  eventlog.DB
	who actor.Writer
}

func (h moveHost) DB() eventlog.DB                            { return h.db }
func (h moveHost) Writer(*http.Request) (actor.Writer, error) { return h.who, nil }
func (h moveHost) Fail(w http.ResponseWriter, err error) {
	http.Error(w, err.Error(), http.StatusInternalServerError)
}
func (h moveHost) JSON(w http.ResponseWriter, status int, v any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func (h moveHost) Decode(w http.ResponseWriter, r *http.Request, v any) bool {
	return json.NewDecoder(r.Body).Decode(v) == nil
}

// Origin: 5-approvals/I43. The copy's first version is written at the move,
// so its own versions read it delivered from then: it keeps the delivered_at
// recorded for the old id while their delivery inputs are the same, and a
// page that cannot read the commits reads the old id's row for it.
// Negative control: a copy with other Work ids carries nothing.
func TestACopyKeepsTheDeliveredAtRecordedBeforeTheMove(t *testing.T) {
	t.Parallel()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{Now: func() time.Time { return now }}}
	old := Entry{ID: "l/I2", Line: "l", Kind: KindItem, Work: []string{"W"}}
	o1 := Version{Entry: old, At: now.Add(-5 * time.Hour)}
	live := Commit{Repo: "p", SHA: "a", At: now.Add(-4 * time.Hour), Work: []string{"W"}, Landed: true, ProdAt: now.Add(-3 * time.Hour)}
	page := func(why string, vs map[string][]Version) context.Context {
		ctx := withPageMemo(context.WithValue(context.Background(), commitsUnreadKey{}, &why))
		pageVersions(ctx, vs)
		return ctx
	}
	if st := rt.state(page("", map[string][]Version{old.ID: {o1}}), old, []Commit{live}); !st.Delivery.Delivered {
		t.Fatalf("old: %+v", st.Delivery)
	}
	moved := old
	moved.MovedTo = "m/I1"
	cp := Entry{ID: "m/I1", Line: "m", Kind: KindItem, Work: []string{"W"}, Refs: []string{"l/I2"}}
	vs := map[string][]Version{old.ID: {o1, {Entry: moved, At: now.Add(-time.Minute)}}, cp.ID: {{Entry: cp, At: now.Add(-time.Minute)}}}
	// Commits not read and no row of its own: the old id's row stands in.
	st := rt.state(page("lineage building", vs), cp, nil)
	if st.Unread || st.Delivery == nil || !st.Delivery.Delivered || !st.Delivery.DeliveredAt.Equal(live.ProdAt) {
		t.Fatalf("unread copy: %+v unread %v", st.Delivery, st.Unread)
	}
	// Every commit read: delivered at the old moment, not at the move, and recorded so.
	st = rt.state(page("", vs), cp, []Commit{live})
	if !st.Delivery.Delivered || !st.Delivery.DeliveredAt.Equal(live.ProdAt) {
		t.Fatalf("copy: %+v", st.Delivery)
	}
	rows, err := readRecorded(context.Background(), pool)
	if err != nil || rows[cp.ID].Delivery.DeliveredAt == nil || !rows[cp.ID].Delivery.DeliveredAt.Equal(live.ProdAt) {
		t.Fatalf("recorded: %+v %v", rows[cp.ID], err)
	}
	// Negative control: other Work ids carry nothing.
	other := Entry{ID: "m/I2", Line: "m", Kind: KindItem, Work: []string{"W", "X"}}
	moved2 := old
	moved2.MovedTo = other.ID
	vs = map[string][]Version{old.ID: {o1, {Entry: moved2, At: now.Add(-time.Minute)}}, other.ID: {{Entry: other, At: now.Add(-time.Minute)}}}
	if st = rt.state(page("", vs), other, []Commit{live}); !st.Delivery.Delivered || !st.Delivery.DeliveredAt.Equal(now.Add(-time.Minute)) {
		t.Fatalf("other inputs: %+v", st.Delivery)
	}
}

// Origin: 5-approvals/I43. moved_to is followed at most maxMoveHops times:
// a cycle or a longer chain dangles, and so does what names it; a chain
// within the bound resolves to its end.
func TestAMovedToCycleDangles(t *testing.T) {
	t.Parallel()
	latest := map[string]Version{}
	add := func(id, to string) {
		line, _, _ := strings.Cut(id, "/")
		latest[id] = Version{Entry: Entry{ID: id, Line: line, Kind: KindItem, Title: id, MovedTo: to}}
	}
	add("x/I1", "y/I1")
	add("y/I1", "x/I1")
	latest["r/R1"] = Version{Entry: Entry{ID: "r/R1", Line: "r", Kind: KindRound, Title: "r", Includes: []string{"x/I1"}}}
	s := structure(latest, nil, time.Now())
	if ids := slices.Sorted(slices.Values(s.Dangling.IDs)); !slices.Equal(ids, []string{"r/R1", "x/I1", "y/I1"}) {
		t.Fatalf("dangling: %+v", s.Dangling)
	}
	// A chain of five hops resolves; six dangle.
	for i, l := range []string{"a", "b", "c", "d", "e"} {
		add(l+"/I1", []string{"b", "c", "d", "e", "f"}[i]+"/I1")
	}
	add("f/I1", "")
	if to, ok := resolveMoved("a/I1", latest); !ok || to != "f/I1" {
		t.Fatalf("five hops: %s %v", to, ok)
	}
	add("z/I1", "a/I1")
	if _, ok := resolveMoved("z/I1", latest); ok {
		t.Fatal("six hops resolved")
	}
	if s = structure(latest, nil, time.Now()); !slices.Contains(s.Dangling.IDs, "z/I1") || slices.Contains(s.Dangling.IDs, "a/I1") {
		t.Fatalf("chains: %+v", s.Dangling)
	}
}
