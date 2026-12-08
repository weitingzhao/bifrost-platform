// Package releasedrift is the verification line's probe after a platform PROD
// release: once the release has settled it keeps every line's ledger done
// counts (event release.drift.snapshot), compares them with the snapshot of
// the release before, and writes the CI seat one letter when a line's
// commits_done, items_done or items_delivered fell with no rollback in between.
//
// Why: incident 2026-12-05. During a Gitea overload the ledger counted
// commits that had reached PROD as not reached, and nobody noticed: a done
// count only grows unless a release is rolled back, so a fall right after a
// release is a ledger that misread, not work undone.
//
// It is a probe only: it blocks nothing and changes no release. The server
// runs Recorder.Run in the workers, with the release records, the ledger
// rollups and coordination's letter path lent as funcs (this package imports
// neither delivery nor the ledger).
package releasedrift

import (
	"context"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// SnapshotType and SnapshotStream are the snapshot's event type and stream
// (bus registry release.drift.snapshot). The stream holds only snapshots, in
// the order they were kept.
const (
	SnapshotType   = "release.drift.snapshot"
	SnapshotStream = "release-drift"
)

// Seat is where a drop letter goes: the CI line's seat, resolved through the
// roster at each send.
const Seat = "roster:3-4-verify-release-ci"

// every is how often the recorder looks for a release not yet kept.
const every = 10 * time.Minute

// settle is how long after a release finished the recorder waits: the
// ledger's reads drop for a minute or two while the new pods roll out, and a
// snapshot then would be the rollout, not the ledger.
const settle = 5 * time.Minute

// confirm is how long after a release finished a fall must still be there to
// be lettered: a fall seen earlier is read again on the next pass, and
// nothing is lettered or kept until then. Why: 2026-12-07 01:05 UTC, nine
// minutes after release 22ff9874a, two lines read lower and were back by the
// next read; the letter was a misread, and the low snapshot would have been
// the next release's baseline.
const confirm = settle + every

// Release is one successful platform PROD deployment: its delivery run, the
// platform commit it deployed ("" when the record names none) and when it
// finished.
type Release struct {
	Run         string
	SHA         string
	CompletedAt time.Time
}

// LineDone is one line's done counts, as the ledger rollup has them now.
type LineDone struct {
	CommitsDone int
	ItemsDone   int
	// ItemsDelivered is the rollup's items_delivered (from commits alone).
	// Snapshots kept before it was recorded read 0 and never count as a fall.
	ItemsDelivered int
	// Unread says some of the line's items were not read this time: the
	// rollup's items_unread, or its items_counts_unread (an item read as
	// delivered whose commits were not all read; 10-cockpit's commits_done
	// went 622, 569, 567, 602, 567 between releases on 2026-12-08). Its counts
	// then mean nothing, so the line is neither compared nor kept.
	Unread bool
	// WrittenAt is when the line's ledger was last written. A line written
	// after the previous snapshot is not compared: its counts may have moved
	// with the edit (an item given more:true, a new commit), not with a
	// misread. Kept snapshots do not need it.
	WrittenAt time.Time
}

// Snapshot is one kept release.drift.snapshot.
type Snapshot struct {
	Run     string
	SHA     string
	TakenAt time.Time
	Lines   map[string]LineDone
}

// Drop is a line whose done counts fell between two snapshots.
type Drop struct {
	Line          string
	Before, After LineDone
}

// Recorder keeps a snapshot per platform PROD release and letters a fall.
type Recorder struct {
	DB eventlog.DB
	// Releases reads every successful platform PROD deployment, in any order.
	Releases func(ctx context.Context) ([]Release, error)
	// Lines reads every line's done counts now (ledger LineRollups).
	Lines func(ctx context.Context) (map[string]LineDone, error)
	// Post writes a controller letter once per key
	// (coord.PostConclusionCaused); Resolve gives the thread an address
	// reaches now (coord.Reaching); nil sends to the address as is.
	Post    func(ctx context.Context, db eventlog.DB, key, to, body string, cause int64) error
	Resolve func(addr string) string
}

// Outcome is what one pass did, for the tests and the log.
type Outcome struct {
	// Run is the release the pass looked at; "" when there is none.
	Run string
	// Kept says a snapshot was written; Rollback that a release since the
	// previous snapshot deployed an older commit, so nothing was compared.
	Kept, Rollback bool
	// Drops are the lines that fell; Lettered says the letter was sent.
	Drops    []Drop
	Lettered bool
	// Deferred says a fall was seen before confirm: nothing was lettered or
	// kept, and the next pass reads the counts again.
	Deferred bool
	// Unread are the lines left out because their items were not all read;
	// with every line unread nothing is kept and the next pass reads again.
	Unread []string
	// Edited are the lines not compared because their ledger was written
	// after the previous snapshot; they are kept.
	Edited []string
}

var writer = actor.Writer{Actor: "controller"}

// store is the snapshots' keeping; ledgerStore is the event ledger's.
type store interface {
	has(ctx context.Context, run string) (bool, error)
	last(ctx context.Context) (Snapshot, bool, error)
	keep(ctx context.Context, s Snapshot) (bool, error)
}

// Record runs one pass at now against the event ledger.
func (r Recorder) Record(ctx context.Context, now time.Time) (Outcome, error) {
	return r.tick(ctx, ledgerStore{r.DB}, now)
}

// Run passes every ten minutes until ctx ends; a failed pass is logged and
// tried again on the next.
func (r Recorder) Run(ctx context.Context) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		if out, err := r.Record(ctx, time.Now()); err != nil && ctx.Err() == nil {
			slog.Warn("release drift", "err", err)
		} else if len(out.Drops) > 0 {
			slog.Info("release drift: done counts fell", "run", out.Run, "lines", len(out.Drops), "lettered", out.Lettered)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// tick: the newest release, once it has settled and has no snapshot, gets
// one. A fall seen before confirm defers the pass (no letter, no snapshot),
// so a passing misread neither letters nor becomes the next baseline. The letter is sent before the snapshot is kept: a pass whose letter
// failed keeps nothing and the next pass tries again, and one whose snapshot
// failed after the letter sends it again under the same key, which posts
// nothing twice.
func (r Recorder) tick(ctx context.Context, st store, now time.Time) (Outcome, error) {
	rels, err := r.Releases(ctx)
	if err != nil {
		return Outcome{}, fmt.Errorf("release records: %w", err)
	}
	newest, ok := newestRelease(rels)
	if !ok {
		return Outcome{}, nil
	}
	out := Outcome{Run: newest.Run}
	if now.Sub(newest.CompletedAt) < settle {
		return out, nil
	}
	if have, err := st.has(ctx, newest.Run); err != nil || have {
		return out, err
	}
	prev, hasPrev, err := st.last(ctx)
	if err != nil {
		return out, err
	}
	lines, err := r.Lines(ctx)
	if err != nil {
		return out, fmt.Errorf("ledger rollups: %w", err)
	}
	// Why: 2026-12-07 02:09 UTC, after release 0db68bd29, every line read 0:
	// the ledger had not read the commits yet, its rollups said items_unread
	// and their counts were zeros, and the probe lettered eleven falls to 0.
	// Why: 2026-12-07 08:05 UTC, while release 4af5851ed rolled out, every
	// line read commits_done and items_done 0 with items_delivered as before
	// and no items_unread: items delivered by their commits with no commit
	// done is a read that missed the commits, so it counts as unread.
	for line, c := range lines {
		if c.Unread || (c.ItemsDelivered > 0 && c.CommitsDone == 0) {
			out.Unread = append(out.Unread, line)
			delete(lines, line)
		}
	}
	sort.Strings(out.Unread)
	if len(lines) == 0 {
		return out, nil
	}
	snap := Snapshot{Run: newest.Run, SHA: newest.SHA, TakenAt: now.UTC(), Lines: lines}
	if hasPrev && prev.Run != snap.Run {
		if out.Rollback = rolledBack(rels, prev, newest); !out.Rollback {
			out.Drops, out.Edited = drops(prev.Lines, lines, prev.TakenAt)
		}
	}
	if len(out.Drops) > 0 && now.Sub(newest.CompletedAt) < confirm {
		out.Deferred = true
		return out, nil
	}
	if len(out.Drops) > 0 && r.Post != nil {
		to := Seat
		if r.Resolve != nil {
			to = r.Resolve(Seat)
		}
		if err := r.Post(ctx, r.DB, "sub:"+SnapshotStream+":"+snap.Run, to, letter(prev, snap, out.Drops), 0); err != nil {
			return out, fmt.Errorf("letter: %w", err)
		}
		out.Lettered = true
	}
	out.Kept, err = st.keep(ctx, snap)
	return out, err
}

// newestRelease is the release that finished last.
func newestRelease(rels []Release) (Release, bool) {
	var best Release
	for _, rel := range rels {
		if rel.Run != "" && rel.CompletedAt.After(best.CompletedAt) {
			best = rel
		}
	}
	return best, best.Run != ""
}

// rolledBack says a release after prev's, up to newest, deployed a commit a
// release older than prev's had deployed: a rollback, whose fall in the
// counts is the rollback's and not the ledger's. prev's release time is its
// record's; a record no longer read falls back to when prev was taken.
func rolledBack(rels []Release, prev Snapshot, newest Release) bool {
	prevAt := prev.TakenAt
	for _, rel := range rels {
		if rel.Run == prev.Run {
			prevAt = rel.CompletedAt
		}
	}
	older := map[string]bool{}
	for _, rel := range rels {
		if rel.SHA != "" && rel.Run != prev.Run && rel.CompletedAt.Before(prevAt) {
			older[rel.SHA] = true
		}
	}
	for _, rel := range rels {
		if rel.CompletedAt.After(prevAt) && !rel.CompletedAt.After(newest.CompletedAt) && older[rel.SHA] && rel.SHA != prev.SHA {
			return true
		}
	}
	return false
}

// drops are the lines of before whose commits_done or items_delivered is smaller
// now, by line. A line the rollup no longer has is not compared, nor one whose
// ledger was written after since (edited, by line). Why: 2026-12-07 03:48 UTC,
// 10-cockpit fell 27→25 items_done because I38 and I49 were given more:true
// between the two snapshots, and 8-2-comm-desk 37→36 because I101 took a new
// commit: edits, not misreads.
func drops(before, now map[string]LineDone, since time.Time) (out []Drop, edited []string) {
	for line, b := range before {
		a, ok := now[line]
		if !ok {
			continue
		}
		if a.WrittenAt.After(since) {
			edited = append(edited, line)
			continue
		}
		if a.CommitsDone < b.CommitsDone || a.ItemsDelivered < b.ItemsDelivered {
			out = append(out, Drop{Line: line, Before: b, After: a})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Line < out[j].Line })
	sort.Strings(edited)
	return out, edited
}

// letter is the drop letter's text. The session that released is not in the
// release records, so the letter does not name one.
func letter(prev, snap Snapshot, ds []Drop) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Ledger done counts fell after platform PROD release %s (sha %s), with no rollback since the previous release %s (sha %s).\n",
		snap.Run, orNone(snap.SHA), prev.Run, orNone(prev.SHA))
	fmt.Fprintf(&b, "Snapshots taken at %s (before) and %s (after).\n", prev.TakenAt.UTC().Format(time.RFC3339), snap.TakenAt.UTC().Format(time.RFC3339))
	for _, d := range ds {
		fmt.Fprintf(&b, "- %s: commits_done %d→%d, items_done %d→%d, items_delivered %d→%d\n", d.Line, d.Before.CommitsDone, d.After.CommitsDone, d.Before.ItemsDone, d.After.ItemsDone, d.Before.ItemsDelivered, d.After.ItemsDelivered)
	}
	b.WriteString("commits_done and items_delivered only fall on a rollback; check whether the ledger misread commits (Gitea reads) before trusting these numbers. Snapshots: /api/v1/bus/events?type=" + SnapshotType)
	return b.String()
}

func orNone(s string) string {
	if s == "" {
		return "unknown"
	}
	return s
}

// ledgerStore keeps the snapshots in the event ledger, one per run.
type ledgerStore struct{ db eventlog.DB }

func (l ledgerStore) has(ctx context.Context, run string) (bool, error) {
	var have bool
	err := eventlog.InTx(ctx, l.db, func(tx pgx.Tx) error {
		var err error
		have, err = eventlog.Has(ctx, tx, SnapshotStream, SnapshotType, map[string]string{"run": run})
		return err
	})
	return have, err
}

func (l ledgerStore) last(ctx context.Context) (Snapshot, bool, error) {
	var row eventlog.Row
	var found bool
	err := eventlog.InTx(ctx, l.db, func(tx pgx.Tx) error {
		var err error
		row, found, err = eventlog.Last(ctx, tx, SnapshotStream)
		return err
	})
	if err != nil || !found {
		return Snapshot{}, false, err
	}
	return snapshotOf(row.Body), true, nil
}

// keep appends s under the stream's lock unless its run has one already:
// true when it wrote.
func (l ledgerStore) keep(ctx context.Context, s Snapshot) (bool, error) {
	lines := map[string]any{}
	for line, c := range s.Lines {
		lines[line] = map[string]any{"commits_done": c.CommitsDone, "items_done": c.ItemsDone, "items_delivered": c.ItemsDelivered}
	}
	body := map[string]any{"subject": s.Run, "ref": "/api/v1/bus/events?type=" + SnapshotType, "change": "recorded",
		"run": s.Run, "sha": s.SHA, "taken_at": s.TakenAt.UTC().Format(time.RFC3339), "lines": lines}
	wrote := false
	err := eventlog.InTx(ctx, l.db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, writer, false); err != nil {
			return err
		}
		if err := eventlog.LockStream(ctx, tx, SnapshotStream); err != nil {
			return err
		}
		dup, err := eventlog.Has(ctx, tx, SnapshotStream, SnapshotType, map[string]string{"run": s.Run})
		if err != nil || dup {
			return err
		}
		_, err = eventlog.Append(ctx, tx, eventlog.Event{Stream: SnapshotStream, Type: SnapshotType, Actor: writer.Actor, Body: body})
		wrote = err == nil
		return err
	})
	return wrote, err
}

// snapshotOf reads a kept body back.
func snapshotOf(b map[string]any) Snapshot {
	s := Snapshot{Lines: map[string]LineDone{}}
	s.Run, _ = b["run"].(string)
	s.SHA, _ = b["sha"].(string)
	if at, ok := b["taken_at"].(string); ok {
		s.TakenAt, _ = time.Parse(time.RFC3339, at)
	}
	lines, _ := b["lines"].(map[string]any)
	for line, v := range lines {
		c, _ := v.(map[string]any)
		s.Lines[line] = LineDone{CommitsDone: intOf(c["commits_done"]), ItemsDone: intOf(c["items_done"]), ItemsDelivered: intOf(c["items_delivered"])}
	}
	return s
}

func intOf(v any) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	case int64:
		return int(n)
	}
	return 0
}
