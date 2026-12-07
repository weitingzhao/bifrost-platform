package ledger

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// storeOld appends e as its id's next version the way a write stored it
// before the goal layer went (5-approvals/I41): no check, so goals, parents
// and a round's goals and standards go in as the stored history holds them.
func storeOld(t *testing.T, ctx context.Context, db eventlog.DB, who actor.Writer, e Entry) {
	t.Helper()
	e.Line = lineOf(e)
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, who, false); err != nil {
			return err
		}
		all, err := read(ctx, tx)
		if err != nil {
			return err
		}
		b := e.body()
		b["version"] = all[e.ID].Version + 1
		_, err = eventlog.Append(ctx, tx, eventlog.Event{Stream: Stream(e.Line), Type: EventType, Actor: who.Actor, Body: b})
		return err
	})
	if err != nil {
		t.Fatalf("store %s: %v", e.ID, err)
	}
}

// Origin: 5-approvals/I41 (task m_01M977A6Q2, 2026-12-06): the goal layer is
// gone; MigrateGoals copies each line's goals verbatim into one note and
// archives them naming it. Run again it writes nothing (idempotent); a line
// without goals is not touched (control); the archived goal versions go
// through the write's own rule (an archive of an existing goal), while a
// new goal is still refused.
func TestMigrateGoalsCopiesThemIntoANoteAndArchivesThem(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.MigratedWith(t, "seeded", func(ctx context.Context, owner *pgx.Conn) error {
		_, err := actor.Seed(ctx, owner)
		return err
	})
	pool := db.Pool(t, db.Runtime)
	w := actor.Writer{Actor: "thread:local_a", Token: "test"}
	for _, e := range []Entry{
		{ID: "l/G1", Kind: KindGoal, Title: "ship the engine", Text: "every page on it"},
		{ID: "l/G2", Kind: KindGoal, Title: "keep it fast"},
		{ID: "l/N3", Kind: KindNote, Title: "an older note"},
		{ID: "l/I1", Kind: KindItem, Title: "i", Parent: "l/G1"},
		{ID: "m/I1", Kind: KindItem, Title: "no goals here"},
	} {
		storeOld(t, ctx, pool, w, e)
	}
	rep, err := MigrateGoals(ctx, pool, w)
	if err != nil {
		t.Fatal(err)
	}
	if len(rep.Lines) != 1 || rep.Lines[0].Line != "l" || rep.Lines[0].Note != "l/N4" || !rep.Lines[0].NoteWritten ||
		!slices.Equal(rep.Lines[0].Archived, []string{"l/G1", "l/G2"}) {
		t.Fatalf("report: %+v", rep)
	}
	all, _ := Read(ctx, pool)
	note := all["l/N4"]
	if note.Kind != KindNote || note.Title != "本线目标（原 G1、G2）" || note.Text != "G1 ship the engine\nevery page on it\n\nG2 keep it fast" || note.By != w.Actor {
		t.Fatalf("note: %+v", note)
	}
	for _, g := range []string{"l/G1", "l/G2"} {
		if v := all[g]; v.Version != 2 || v.Archived != "goal layer removed 2026-12-07 (5-approvals/I41); its text is in l/N4" {
			t.Fatalf("%s: %+v", g, v)
		}
	}
	if all["l/I1"].Version != 1 || all["l/I1"].Parent != "l/G1" {
		t.Fatalf("an item was written: %+v", all["l/I1"])
	}
	again, err := MigrateGoals(ctx, pool, w)
	if err != nil {
		t.Fatal(err)
	}
	if len(again.Lines) != 1 || again.Lines[0].NoteWritten || len(again.Lines[0].Archived) != 0 || len(again.Lines[0].Skipped) != 2 {
		t.Fatalf("second run: %+v", again)
	}
	after, _ := Read(ctx, pool)
	if len(after) != len(all) || after["l/G1"].Version != 2 {
		t.Fatalf("second run wrote: %d entries, G1 v%d", len(after), after["l/G1"].Version)
	}
	seats := func(string) []string { return []string{"l"} }
	if _, err := Write(ctx, pool, seats, w, Entry{ID: "l/G3", Kind: KindGoal, Title: "new", Archived: "x"}); err == nil || !strings.Contains(err.Error(), "5-approvals/I41") {
		t.Fatalf("a new goal: %v", err)
	}
}

// Origin: 5-approvals/I41 (task m_01M977A6Q2, 2026-12-06), the acceptance's
// conservation: a ledger written with goals, parents and two goals' rounds
// both current reads, before and after MigrateGoals, the same item total and
// delivered count per line; each item is in exactly one of delivered, the
// current round, another round, the Backlog or dropped; no Backlog item is
// delivered; the current round is the one started last, and the page names
// the other current round in a notice.
func TestTheLinePageConservesItemsAcrossTheGoalMigration(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.MigratedWith(t, "seeded", func(ctx context.Context, owner *pgx.Conn) error {
		_, err := actor.Seed(ctx, owner)
		return err
	})
	pool := db.Pool(t, db.Runtime)
	w := actor.Writer{Actor: "thread:local_a", Token: "test"}
	now := time.Now().UTC().Truncate(time.Second)
	t1, t2, t0 := now.Add(-48*time.Hour), now.Add(-24*time.Hour), now.Add(-96*time.Hour)
	for _, e := range []Entry{
		{ID: "l/G1", Kind: KindGoal, Title: "g1"},
		{ID: "l/G2", Kind: KindGoal, Title: "g2"},
		{ID: "l/S1", Kind: KindStandard, Title: "s1", Parent: "l/G1", Measure: "we look"},
		{ID: "l/R1", Kind: KindRound, Title: "g1 round", Parent: "l/G1", Goals: []string{"l/G1"}, Standards: []string{"l/S1"}, Started: &t1},
		{ID: "l/R2", Kind: KindRound, Title: "g2 round", Parent: "l/G2", Started: &t2},
		{ID: "l/R3", Kind: KindRound, Title: "past", Parent: "l/G1", Started: &t0, Ended: &t1},
		{ID: "l/I1", Kind: KindItem, Title: "R1 delivered", Parent: "l/G1", Round: "l/R1", Work: []string{"W-1"}},
		{ID: "l/I2", Kind: KindItem, Title: "R1 open", Parent: "l/G1", Round: "l/R1", Work: []string{"W-2"}},
		{ID: "l/I3", Kind: KindItem, Title: "R2 open", Parent: "l/G2", Round: "l/R2", Work: []string{"W-3"}},
		{ID: "l/I4", Kind: KindItem, Title: "R2 delivered", Parent: "l/G2", Round: "l/R2", Work: []string{"W-4"}},
		{ID: "l/I5", Kind: KindItem, Title: "past round open", Parent: "l/G1", Round: "l/R3", Work: []string{"W-5"}},
		{ID: "l/I6", Kind: KindItem, Title: "no round open", Parent: "l/G1", Work: []string{"W-6"}},
		{ID: "l/I7", Kind: KindItem, Title: "no round delivered", Parent: "l/G2", Work: []string{"W-7"}, Standards: []string{"l/S1"}},
		{ID: "l/I8", Kind: KindItem, Title: "dropped", Parent: "l/G2", Work: []string{"W-8"}, Dropped: "moot"},
		{ID: "l/I9", Kind: KindItem, Title: "no goal, no round", Work: []string{"W-9"}},
	} {
		storeOld(t, ctx, pool, w, e)
	}
	live := func(sha, work string) Commit {
		return Commit{Repo: "bifrost-platform", SHA: sha, Work: []string{work}, Landed: true, At: t2, ProdAt: t2.Add(time.Hour)}
	}
	onMain := func(sha, work string) Commit {
		return Commit{Repo: "bifrost-platform", SHA: sha, Work: []string{work}, Landed: true, At: t2}
	}
	commits := []Commit{live("a1", "W-1"), onMain("a2", "W-2"), onMain("a3", "W-3"), live("a4", "W-4"), onMain("a5", "W-5"),
		onMain("a6", "W-6"), live("a7", "W-7"), live("a8", "W-8"), onMain("a9", "W-9")}
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{
		Commits: func(context.Context) ([]Commit, error) { return commits, nil },
		Now:     func() time.Time { return now },
	}}
	page := func() LineDetail {
		ctx := withPageMemo(ctx)
		latest, all, cs, err := rt.load(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return rt.detail(ctx, "l", latest, all, cs)
	}
	check := func(when string, d LineDetail) {
		latest, _ := Read(ctx, pool)
		if d.Rollup.ItemsTotal != 8 || d.Rollup.ItemsDelivered != 3 {
			t.Fatalf("%s: total %d delivered %d, want 8 and 3", when, d.Rollup.ItemsTotal, d.Rollup.ItemsDelivered)
		}
		if d.CurrentRound == nil || d.CurrentRound.ID != "l/R2" || d.CurrentRound.ItemsTotal != 2 || d.CurrentRound.ItemsDelivered != 1 ||
			!slices.Equal(d.CurrentRound.LeftIDs, []string{"l/I3"}) {
			t.Fatalf("%s: current round %+v", when, d.CurrentRound)
		}
		if !slices.Equal(d.Notices, []string{alsoCurrent("l/R1")}) {
			t.Fatalf("%s: notices %q", when, d.Notices)
		}
		delivered := map[string]bool{}
		for _, iv := range append(append(append([]ItemView{}, d.Items...), d.Done.every...), d.Decided...) {
			if iv.Delivery != nil && iv.Delivery.Delivered {
				delivered[iv.ID] = true
			}
		}
		in := map[string][]string{}
		for id, v := range latest {
			if v.Line != "l" || v.Kind != KindItem {
				continue
			}
			switch {
			case v.Dropped != "":
				in["dropped"] = append(in["dropped"], id)
			case delivered[id]:
				in["delivered"] = append(in["delivered"], id)
			case v.Round == d.CurrentRound.ID:
				in["current"] = append(in["current"], id)
			case v.Round != "":
				in["other"] = append(in["other"], id)
			default:
				in["backlog"] = append(in["backlog"], id)
			}
		}
		for k := range in {
			slices.SortFunc(in[k], func(a, b string) int { return strings.Compare(a, b) })
		}
		want := map[string][]string{"dropped": {"l/I8"}, "delivered": {"l/I1", "l/I4", "l/I7"}, "current": {"l/I3"}, "other": {"l/I2", "l/I5"}, "backlog": {"l/I6", "l/I9"}}
		n := 0
		for k, ids := range want {
			if !slices.Equal(in[k], ids) {
				t.Fatalf("%s: %s = %v, want %v", when, k, in[k], ids)
			}
			n += len(ids)
		}
		if n != 9 {
			t.Fatalf("%s: %d items placed, want 9", when, n)
		}
		if d.Backlog.Count != 2 || !slices.Equal(d.Backlog.IDs, in["backlog"]) {
			t.Fatalf("%s: backlog %+v", when, d.Backlog)
		}
		for _, id := range d.Backlog.IDs {
			if delivered[id] {
				t.Fatalf("%s: backlog item %s is delivered", when, id)
			}
		}
		for _, r := range d.Rounds {
			if strings.Contains(r.ID, "/G") {
				t.Fatalf("%s: implicit round %s", when, r.ID)
			}
		}
		if len(d.Scorecard) != 1 || d.Scorecard[0].ID != "l/S1" || d.Scorecard[0].Source != ScoreSelf {
			t.Fatalf("%s: scorecard %+v", when, d.Scorecard)
		}
	}
	before := page()
	check("before", before)
	if _, err := MigrateGoals(ctx, pool, w); err != nil {
		t.Fatal(err)
	}
	after := page()
	check("after", after)
	// The deprecated goals list (5-approvals/I44) drops what MigrateGoals archived.
	if len(before.Goals) == 0 || len(after.Goals) != 0 {
		t.Fatalf("goals: %d before, %d after", len(before.Goals), len(after.Goals))
	}
	if after.Rollup.ItemsTotal != before.Rollup.ItemsTotal || after.Rollup.ItemsDelivered != before.Rollup.ItemsDelivered {
		t.Fatalf("rollup moved: %+v -> %+v", before.Rollup, after.Rollup)
	}
	notes := 0
	for _, iv := range after.Items {
		if iv.Kind == KindNote && strings.HasPrefix(iv.Title, goalNoteTitlePrefix) {
			notes++
		}
	}
	if notes != 1 {
		t.Fatalf("notes of the goals: %d", notes)
	}
}

// Origin: 5-approvals/I41 (task m_01M977A6Q2, 2026-12-06), the field table:
// a write takes per kind only the fields kindFields lists, and a field off
// the table is refused naming the field and the kind, never dropped. A merge
// into a version stored with goal fields passes when it does not send them,
// and when it clears them; one that sends them is refused.
func TestTheFieldTableRefusesNamingFieldAndKind(t *testing.T) {
	start := time.Date(2026, 12, 6, 0, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		e    Entry
		want string
	}{
		{Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G1"}, "parent does not belong to a round"},
		{Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Goals: []string{"l/G1"}}, "goals does not belong to a round"},
		{Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Standards: []string{"l/S1"}}, "standards does not belong to a round"},
		{Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Parent: "l/G1"}, "parent does not belong to an item"},
		{Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s", Parent: "l/G1"}, "parent does not belong to a standard"},
		{Entry{ID: "l/N1", Line: "l", Kind: KindNote, Title: "n", Started: &start}, "started does not belong to a note"},
		{Entry{ID: "l/V1", Line: "l", Kind: KindVerification, Title: "v", Verifies: []string{"l/I1"}, How: HowSelf, Work: []string{"W-1"}}, "work does not belong to a verification"},
		{Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "g"}, "goal layer is gone"},
	} {
		if err := c.e.check(); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%+v: %v, want %q", c.e, err, c.want)
		}
	}
	// Every field the table lists for a kind is one a write may set, and
	// the common ones go everywhere.
	for kind := range kindFields {
		if !takes(kind, "title") || takes(kind, "parent") || takes(kind, "goals") {
			t.Errorf("%s: common or goal fields wrong", kind)
		}
	}
	latest := map[string]Version{
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G1", Goals: []string{"l/G1"}, Standards: []string{"l/S1"}, Started: &start}},
		"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Parent: "l/G1", Work: []string{"W-1"}}},
	}
	for _, body := range []string{
		`{"id":"l/R1","merge":true,"title":"renamed"}`,
		`{"id":"l/R1","merge":true,"parent":"","goals":[],"standards":[]}`,
		`{"id":"l/I1","merge":true,"text":"where it stands"}`,
		`{"id":"l/I1","merge":true,"parent":null}`,
	} {
		e, err := putEntry([]byte(body), latest)
		if err != nil || e.check() != nil || e.Parent != "" || len(e.Goals) > 0 || e.Kind == KindRound && len(e.Standards) > 0 {
			t.Errorf("%s: %+v %v / %v", body, e, err, e.check())
		}
	}
	if e, err := putEntry([]byte(`{"id":"l/R1","merge":true,"standards":["l/S1"]}`), latest); err != nil || e.check() == nil {
		t.Errorf("a merge sending a round's standards went through: %+v %v", e, err)
	}
}
