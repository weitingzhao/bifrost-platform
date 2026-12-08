package releasedrift

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	// The register declares release.drift.snapshot's body to the ledger.
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry"
)

// memStore keeps snapshots in memory, in order, one per run.
type memStore struct{ snaps []Snapshot }

func (m *memStore) has(_ context.Context, run string) (bool, error) {
	for _, s := range m.snaps {
		if s.Run == run {
			return true, nil
		}
	}
	return false, nil
}

func (m *memStore) last(context.Context) (Snapshot, bool, error) {
	if len(m.snaps) == 0 {
		return Snapshot{}, false, nil
	}
	return m.snaps[len(m.snaps)-1], true, nil
}

func (m *memStore) keep(ctx context.Context, s Snapshot) (bool, error) {
	if have, _ := m.has(ctx, s.Run); have {
		return false, nil
	}
	m.snaps = append(m.snaps, s)
	return true, nil
}

type letterSent struct{ key, to, body string }

// rig is a recorder over a list of releases and the ledger's counts that a
// test changes between passes.
type rig struct {
	rels    []Release
	lines   map[string]LineDone
	letters []letterSent
	reads   int
}

func (g *rig) recorder() Recorder {
	return Recorder{
		Releases: func(context.Context) ([]Release, error) { return g.rels, nil },
		Lines: func(context.Context) (map[string]LineDone, error) {
			g.reads++
			out := map[string]LineDone{}
			for k, v := range g.lines {
				out[k] = v
			}
			return out, nil
		},
		Post: func(_ context.Context, _ eventlog.DB, key, to, body string, _ int64) error {
			// A key already posted posts nothing, as coord's receipt table.
			for _, l := range g.letters {
				if l.key == key {
					return nil
				}
			}
			g.letters = append(g.letters, letterSent{key, to, body})
			return nil
		},
		Resolve: func(addr string) string { return "thread-ci:" + strings.TrimPrefix(addr, "roster:") },
	}
}

var t0 = time.Date(2026, 12, 6, 15, 0, 0, 0, time.UTC)

// Origin: incident 2026-12-05 (ledger 3-4-verify-release-ci/I28): during a
// Gitea overload the ledger counted PROD commits as not reached and nobody
// noticed. A first release keeps a snapshot and compares nothing; a later one
// with no fall keeps one and letters nothing; a fall letters the CI seat once,
// naming the run, sha, both times and each line's before→after; the next pass
// keeps and letters nothing more.
func TestRecorderLettersAFallOnce(t *testing.T) {
	ctx := context.Background()
	g := &rig{lines: map[string]LineDone{"a": {CommitsDone: 10, ItemsDone: 3}, "b": {CommitsDone: 4, ItemsDone: 1}}}
	st := &memStore{}
	r := g.recorder()

	g.rels = []Release{{Run: "prod-1", SHA: "aaa", CompletedAt: t0}}
	out, err := r.tick(ctx, st, t0.Add(10*time.Minute))
	if err != nil || !out.Kept || out.Rollback || len(out.Drops) != 0 || len(g.letters) != 0 {
		t.Fatalf("first release: %+v %v letters %d", out, err, len(g.letters))
	}

	g.lines["a"] = LineDone{CommitsDone: 12, ItemsDone: 3}
	g.rels = append(g.rels, Release{Run: "prod-2", SHA: "bbb", CompletedAt: t0.Add(time.Hour)})
	out, err = r.tick(ctx, st, t0.Add(70*time.Minute))
	if err != nil || !out.Kept || len(out.Drops) != 0 || len(g.letters) != 0 {
		t.Fatalf("no fall: %+v %v letters %d", out, err, len(g.letters))
	}

	g.lines["a"] = LineDone{CommitsDone: 7, ItemsDone: 3}
	g.lines["b"] = LineDone{CommitsDone: 3, ItemsDone: 0}
	g.rels = append(g.rels, Release{Run: "prod-3", SHA: "ccc", CompletedAt: t0.Add(2 * time.Hour)})
	out, err = r.tick(ctx, st, t0.Add(130*time.Minute))
	if err != nil || out.Kept || !out.Deferred || out.Lettered || len(g.letters) != 0 || len(st.snaps) != 2 {
		t.Fatalf("fall seen first: %+v %v letters %d", out, err, len(g.letters))
	}
	out, err = r.tick(ctx, st, t0.Add(140*time.Minute))
	if err != nil || !out.Kept || !out.Lettered || len(out.Drops) != 2 || len(g.letters) != 1 {
		t.Fatalf("fall: %+v %v letters %d", out, err, len(g.letters))
	}
	l := g.letters[0]
	if l.key != "sub:release-drift:prod-3" || l.to != "thread-ci:3-4-verify-release-ci" {
		t.Fatalf("letter key %q to %q", l.key, l.to)
	}
	for _, want := range []string{"prod-3", "ccc", "prod-2", "2026-12-06T16:10:00Z", "2026-12-06T17:20:00Z",
		"a: commits_done 12→7, items_done 3→3", "b: commits_done 4→3, items_done 1→0"} {
		if !strings.Contains(l.body, want) {
			t.Errorf("letter lacks %q:\n%s", want, l.body)
		}
	}

	reads := g.reads
	out, err = r.tick(ctx, st, t0.Add(150*time.Minute))
	if err != nil || out.Kept || out.Lettered || len(g.letters) != 1 || g.reads != reads {
		t.Fatalf("second pass: %+v %v letters %d reads %d→%d", out, err, len(g.letters), reads, g.reads)
	}
}

// Origin: I28's rule that a fall after a rollback is the rollback's: the new
// release deploys the sha of a release older than the previous snapshot's,
// so nothing is compared and nothing is lettered.
func TestRecorderSkipsAFallAfterARollback(t *testing.T) {
	ctx := context.Background()
	g := &rig{lines: map[string]LineDone{"a": {CommitsDone: 10, ItemsDone: 3}}}
	st := &memStore{snaps: []Snapshot{{Run: "prod-2", SHA: "bbb", TakenAt: t0.Add(70 * time.Minute), Lines: map[string]LineDone{"a": {CommitsDone: 10, ItemsDone: 3}}}}}
	r := g.recorder()
	g.rels = []Release{
		{Run: "prod-1", SHA: "aaa", CompletedAt: t0},
		{Run: "prod-2", SHA: "bbb", CompletedAt: t0.Add(time.Hour)},
		{Run: "prod-3", SHA: "aaa", CompletedAt: t0.Add(2 * time.Hour)},
	}
	g.lines["a"] = LineDone{CommitsDone: 6, ItemsDone: 2}
	out, err := r.tick(ctx, st, t0.Add(130*time.Minute))
	if err != nil || !out.Kept || !out.Rollback || len(out.Drops) != 0 || len(g.letters) != 0 {
		t.Fatalf("rollback: %+v %v letters %d", out, err, len(g.letters))
	}
	// Positive control: the same fall after a release of a new sha letters.
	g.rels[2].SHA = "ccc"
	st.snaps = st.snaps[:1]
	out, err = r.tick(ctx, st, t0.Add(140*time.Minute))
	if err != nil || out.Rollback || !out.Lettered || len(g.letters) != 1 {
		t.Fatalf("control: %+v %v letters %d", out, err, len(g.letters))
	}
}

// Origin: 2026-12-07 01:05 UTC, nine minutes after release 22ff9874a two
// lines read lower and were back on the next read. A fall seen before confirm
// letters and keeps nothing; read again with the counts back, the release
// keeps the true counts and letters nothing.
func TestRecorderDefersAFallThatPasses(t *testing.T) {
	ctx := context.Background()
	g := &rig{lines: map[string]LineDone{"a": {CommitsDone: 486, ItemsDone: 26}}}
	st := &memStore{snaps: []Snapshot{{Run: "prod-1", SHA: "aaa", TakenAt: t0, Lines: map[string]LineDone{"a": {CommitsDone: 486, ItemsDone: 26}}}}}
	r := g.recorder()
	g.rels = []Release{{Run: "prod-1", SHA: "aaa", CompletedAt: t0.Add(-10 * time.Minute)}, {Run: "prod-2", SHA: "bbb", CompletedAt: t0.Add(time.Hour)}}
	g.lines["a"] = LineDone{CommitsDone: 477, ItemsDone: 24}
	out, err := r.tick(ctx, st, t0.Add(69*time.Minute))
	if err != nil || !out.Deferred || out.Kept || len(g.letters) != 0 || len(st.snaps) != 1 {
		t.Fatalf("misread: %+v %v letters %d", out, err, len(g.letters))
	}
	g.lines["a"] = LineDone{CommitsDone: 486, ItemsDone: 26}
	out, err = r.tick(ctx, st, t0.Add(79*time.Minute))
	if err != nil || out.Deferred || !out.Kept || len(out.Drops) != 0 || len(g.letters) != 0 {
		t.Fatalf("read again: %+v %v letters %d", out, err, len(g.letters))
	}
	if got := st.snaps[1].Lines["a"]; got.CommitsDone != 486 || got.ItemsDone != 26 {
		t.Fatalf("kept %+v, want the true counts", got)
	}
}

// Origin: 2026-12-07 02:09 UTC, after release 0db68bd29 every line read 0
// because the ledger had not read the commits (items_unread). An unread line
// is neither compared nor kept; with every line unread the pass keeps
// nothing, and a read in full later compares against the true counts.
func TestRecorderLeavesOutUnreadLines(t *testing.T) {
	ctx := context.Background()
	before := map[string]LineDone{"a": {CommitsDone: 486, ItemsDone: 26}, "b": {CommitsDone: 10, ItemsDone: 2}}
	st := &memStore{snaps: []Snapshot{{Run: "prod-1", SHA: "aaa", TakenAt: t0, Lines: before}}}
	g := &rig{lines: map[string]LineDone{"a": {Unread: true}, "b": {Unread: true}}}
	g.rels = []Release{{Run: "prod-1", SHA: "aaa", CompletedAt: t0.Add(-10 * time.Minute)}, {Run: "prod-2", SHA: "bbb", CompletedAt: t0.Add(time.Hour)}}
	r := g.recorder()
	out, err := r.tick(ctx, st, t0.Add(80*time.Minute))
	if err != nil || out.Kept || len(out.Drops) != 0 || len(out.Unread) != 2 || len(g.letters) != 0 || len(st.snaps) != 1 {
		t.Fatalf("all unread: %+v %v letters %d", out, err, len(g.letters))
	}
	// One line read, one not: the read one is compared and kept alone.
	g.lines = map[string]LineDone{"a": {CommitsDone: 486, ItemsDone: 26}, "b": {Unread: true}}
	out, err = r.tick(ctx, st, t0.Add(90*time.Minute))
	if err != nil || !out.Kept || len(out.Drops) != 0 || len(g.letters) != 0 || len(out.Unread) != 1 {
		t.Fatalf("b unread: %+v %v letters %d", out, err, len(g.letters))
	}
	if _, kept := st.snaps[1].Lines["b"]; kept {
		t.Fatalf("an unread line was kept: %+v", st.snaps[1].Lines)
	}
	// Positive control: the same read with a's count lower letters.
	st.snaps = st.snaps[:1]
	g.lines = map[string]LineDone{"a": {CommitsDone: 400, ItemsDone: 26}, "b": {Unread: true}}
	if out, err = r.tick(ctx, st, t0.Add(90*time.Minute)); err != nil || !out.Lettered || len(out.Drops) != 1 {
		t.Fatalf("control: %+v %v", out, err)
	}
}

// Origin: 2026-12-07 08:05 UTC, during release 4af5851ed's rollout every
// line read commits_done and items_done 0 with items_delivered unchanged and
// no items_unread. Delivered items with no commit done is a missed read: the
// line is left out like an unread one, and nothing is lettered.
func TestRecorderLeavesOutDeliveredWithNoCommitsDone(t *testing.T) {
	ctx := context.Background()
	before := map[string]LineDone{"a": {CommitsDone: 514, ItemsDone: 29, ItemsDelivered: 43}, "b": {CommitsDone: 42, ItemsDone: 19, ItemsDelivered: 19}}
	st := &memStore{snaps: []Snapshot{{Run: "prod-1", SHA: "aaa", TakenAt: t0, Lines: before}}}
	g := &rig{lines: map[string]LineDone{"a": {ItemsDelivered: 43}, "b": {ItemsDelivered: 19}}}
	g.rels = []Release{{Run: "prod-1", SHA: "aaa", CompletedAt: t0.Add(-10 * time.Minute)}, {Run: "prod-2", SHA: "bbb", CompletedAt: t0.Add(time.Hour)}}
	r := g.recorder()
	out, err := r.tick(ctx, st, t0.Add(80*time.Minute))
	if err != nil || out.Kept || len(out.Drops) != 0 || len(out.Unread) != 2 || len(g.letters) != 0 || len(st.snaps) != 1 {
		t.Fatalf("missed read: %+v %v letters %d", out, err, len(g.letters))
	}
	// Positive control: a line with nothing delivered and no commits is a
	// true reading and is compared.
	g.lines = map[string]LineDone{"a": {CommitsDone: 400, ItemsDone: 29, ItemsDelivered: 43}, "b": {}}
	if out, err = r.tick(ctx, st, t0.Add(80*time.Minute)); err != nil || !out.Lettered || len(out.Drops) != 2 || len(out.Unread) != 0 {
		t.Fatalf("control: %+v %v", out, err)
	}
}

// Origin: I28, reads drop for a minute or two while a release rolls out: a
// release that finished under five minutes ago is left alone, then kept.
func TestRecorderWaitsForTheReleaseToSettle(t *testing.T) {
	ctx := context.Background()
	g := &rig{lines: map[string]LineDone{"a": {CommitsDone: 1}}, rels: []Release{{Run: "prod-1", SHA: "aaa", CompletedAt: t0}}}
	st := &memStore{}
	r := g.recorder()
	out, err := r.tick(ctx, st, t0.Add(4*time.Minute))
	if err != nil || out.Kept || g.reads != 0 || len(st.snaps) != 0 {
		t.Fatalf("inside the window: %+v %v reads %d", out, err, g.reads)
	}
	if out, err = r.tick(ctx, st, t0.Add(5*time.Minute)); err != nil || !out.Kept {
		t.Fatalf("after the window: %+v %v", out, err)
	}
	// No release at all is nothing to do.
	g.rels = nil
	if out, err = r.tick(ctx, st, t0.Add(time.Hour)); err != nil || out.Run != "" || out.Kept {
		t.Fatalf("no release: %+v %v", out, err)
	}
}

// The ledger keeps one snapshot per run and reads it back as it was kept;
// the registered body accepts it.
func TestLedgerStoreKeepsOnePerRun(t *testing.T) {
	tdb := agentrttest.Migrated(t)
	pool := tdb.Pool(t, tdb.Runtime)
	ctx := context.Background()
	if _, err := actor.Seed(ctx, tdb.Connect(t, tdb.Owner)); err != nil {
		t.Fatal(err)
	}
	st := ledgerStore{pool}
	if _, found, err := st.last(ctx); err != nil || found {
		t.Fatalf("empty: %v %v", found, err)
	}
	s := Snapshot{Run: "bifrost-deliver-platform-prod-x1", SHA: strings.Repeat("a", 40), TakenAt: t0, Lines: map[string]LineDone{"a": {CommitsDone: 5, ItemsDone: 2}}}
	for i := 0; i < 2; i++ {
		wrote, err := st.keep(ctx, s)
		if err != nil || wrote != (i == 0) {
			t.Fatalf("keep %d: %v %v", i, wrote, err)
		}
	}
	if have, err := st.has(ctx, s.Run); err != nil || !have {
		t.Fatalf("has: %v %v", have, err)
	}
	got, found, err := st.last(ctx)
	if err != nil || !found || got.Run != s.Run || got.SHA != s.SHA || !got.TakenAt.Equal(t0) || got.Lines["a"] != s.Lines["a"] {
		t.Fatalf("last: %+v %v %v", got, found, err)
	}
}

// 10-cockpit, 2026-12-06 17:33 CT: after a platform release its
// items_delivered fell by 3 while its done counts held. A fall of
// items_delivered alone is a drop; a snapshot kept before items_delivered was
// recorded reads 0 there and is no fall.
func TestDropsItemsDelivered(t *testing.T) {
	before := map[string]LineDone{"a": {CommitsDone: 10, ItemsDone: 3, ItemsDelivered: 9}, "old": {CommitsDone: 4, ItemsDone: 1}}
	now := map[string]LineDone{"a": {CommitsDone: 10, ItemsDone: 3, ItemsDelivered: 6}, "old": {CommitsDone: 4, ItemsDone: 1, ItemsDelivered: 5}}
	ds, _ := drops(before, now, t0)
	if len(ds) != 1 || ds[0].Line != "a" || ds[0].After.ItemsDelivered != 6 {
		t.Fatalf("drops = %+v, want only a (items_delivered 9 -> 6)", ds)
	}
	back := snapshotOf(map[string]any{"run": "r", "lines": map[string]any{"a": map[string]any{"commits_done": 1.0, "items_done": 1.0, "items_delivered": 2.0}}})
	if back.Lines["a"].ItemsDelivered != 2 {
		t.Fatalf("items_delivered read back: %+v", back.Lines["a"])
	}
}

// Origin: 2026-12-07 03:48 UTC, 10-cockpit fell 27→25 items_done because I38
// and I49 were given more:true between the two snapshots: an edit, not a
// misread. A line written after the previous snapshot is not compared (but is
// kept); positive control: the same fall on a line not written is lettered.
func TestRecorderLeavesOutLinesEditedSinceTheSnapshot(t *testing.T) {
	ctx := context.Background()
	before := map[string]LineDone{"edited": {CommitsDone: 514, ItemsDone: 27, ItemsDelivered: 43}, "quiet": {CommitsDone: 10, ItemsDone: 2, ItemsDelivered: 2}}
	st := &memStore{snaps: []Snapshot{{Run: "prod-1", SHA: "aaa", TakenAt: t0, Lines: before}}}
	g := &rig{lines: map[string]LineDone{
		"edited": {CommitsDone: 514, ItemsDone: 25, ItemsDelivered: 43, WrittenAt: t0.Add(5 * time.Minute)},
		"quiet":  {CommitsDone: 10, ItemsDone: 2, ItemsDelivered: 2, WrittenAt: t0.Add(-time.Hour)},
	}}
	g.rels = []Release{{Run: "prod-1", SHA: "aaa", CompletedAt: t0.Add(-10 * time.Minute)}, {Run: "prod-2", SHA: "bbb", CompletedAt: t0.Add(time.Hour)}}
	r := g.recorder()
	out, err := r.tick(ctx, st, t0.Add(80*time.Minute))
	if err != nil || !out.Kept || len(out.Drops) != 0 || len(g.letters) != 0 || len(out.Edited) != 1 || out.Edited[0] != "edited" {
		t.Fatalf("edited: %+v %v letters %d", out, err, len(g.letters))
	}
	if got := st.snaps[1].Lines["edited"]; got.ItemsDone != 25 {
		t.Fatalf("the edited line was not kept as read: %+v", got)
	}
	st.snaps = st.snaps[:1]
	g.lines["edited"] = LineDone{CommitsDone: 500, ItemsDone: 25, ItemsDelivered: 43, WrittenAt: t0.Add(-time.Hour)}
	if out, err = r.tick(ctx, st, t0.Add(80*time.Minute)); err != nil || !out.Lettered || len(out.Drops) != 1 {
		t.Fatalf("control: %+v %v", out, err)
	}
}

// 2026-12-08 10:21 UTC: after release 2b258ad6f, 8-4-cadence read items_done
// 4→3 with commits_done and items_delivered as before and no ledger write: an
// item's state had turned on a wait or verification coming due, not a misread
// commit. items_done alone falling is no drop; positive control: the same line
// with commits_done falling is one.
func TestItemsDoneAloneIsNoDrop(t *testing.T) {
	before := map[string]LineDone{"a": {CommitsDone: 11, ItemsDone: 4, ItemsDelivered: 7}}
	now := map[string]LineDone{"a": {CommitsDone: 11, ItemsDone: 3, ItemsDelivered: 7}}
	if ds, _ := drops(before, now, t0); len(ds) != 0 {
		t.Fatalf("items_done alone dropped: %+v", ds)
	}
	now["a"] = LineDone{CommitsDone: 10, ItemsDone: 3, ItemsDelivered: 7}
	if ds, _ := drops(before, now, t0); len(ds) != 1 {
		t.Fatalf("control: commits_done fell and no drop: %+v", ds)
	}
}
