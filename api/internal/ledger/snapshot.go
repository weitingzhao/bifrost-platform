package ledger

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A snapshot is every outside read one computation of all the lines' pages
// made, with what that computation gave each item, so another build of this
// package can compute the same pages from the same reads and say which items
// would change (5-approvals/I38; 10-cockpit's task m_01M973X9MC6SENRM8H48MRD2VD,
// the Owner's direction of 2026-12-06: on that evening five changes to how
// delivery is computed, 5f24e753, 5b1d2afb, 1b02e0b0, e849caf9 and 0db68bd2,
// each showed what was wrong only once on PROD). GET /ledger/snapshot takes
// one; Replay computes it again (cmd/ledgerdiff).
//
// It holds the ledger's own rows (as written, so a build that reads them
// differently reads them its way), the commits before and after the gitops
// reach (and the reach's caches, so a build applies its own rules to the
// same reads), every release step, audit conclusion, request state and
// reading the pages asked for, and the recorded deliveries. It holds no
// secret: entries, commit subjects and release facts only.

// SnapshotFormat is the snapshot's layout version; Replay refuses another.
const SnapshotFormat = 1

// Answer is one outside read as it was answered: V when ok, Err the error.
type Answer[T any] struct {
	V   T      `json:"v"`
	OK  bool   `json:"ok,omitempty"`
	Err string `json:"err,omitempty"`
}

// Snapshot is what GET /ledger/snapshot returns.
type Snapshot struct {
	Format  int       `json:"format"`
	TakenAt time.Time `json:"taken_at"`
	// Rows are the ledger's events, oldest first.
	Rows []eventlog.Row `json:"rows"`
	// Commits is Evidence.Commits as the pages read it (after the reach).
	Commits Answer[[]Commit] `json:"commits"`
	// Raw is the commits before the reach and the apply runs, and Reach the
	// reach's caches; absent where the evidence has no reach.
	Raw   *RawCommits `json:"raw,omitempty"`
	Reach *ReachState `json:"reach,omitempty"`
	// Steps by repo@sha, Audits by item, Requests by kind:ref, Readings by
	// the reading's JSON.
	Steps    map[string]Answer[string]       `json:"steps"`
	Audits   map[string]Answer[Verdict]      `json:"audits"`
	Requests map[string]Answer[RequestState] `json:"requests"`
	Readings map[string]Answer[float64]      `json:"readings"`
	// Recorded is agentrt.ledger_delivery as the pages read it (nil: not
	// read, no table).
	Recorded   map[string]RecordedDelivery `json:"recorded,omitempty"`
	Window     string                      `json:"window"`
	WindowDays int                         `json:"window_days"`
	// Items is what the computation gave each item of every line.
	Items map[string]ItemOut `json:"items"`
}

// RawCommits are the commits before the gitops reach and the apply runs the
// reach reads (rule 4).
type RawCommits struct {
	Commits []Commit        `json:"commits"`
	Applies []ManifestApply `json:"applies"`
	Err     string          `json:"err,omitempty"`
}

// RecordedDelivery is a row of agentrt.ledger_delivery.
type RecordedDelivery struct {
	Delivery  Delivery  `json:"delivery"`
	VersionAt time.Time `json:"version_at"`
}

// ItemOut is what a computation gave an item.
type ItemOut struct {
	Line        string     `json:"line"`
	Status      string     `json:"status"`
	Reason      string     `json:"reason,omitempty"`
	Unread      bool       `json:"unread,omitempty"`
	Delivered   bool       `json:"delivered"`
	DeliveredAt *time.Time `json:"delivered_at,omitempty"`
	Why         string     `json:"why,omitempty"`
}

// recorder keeps the answers of the evidence it wraps.
type recorder struct {
	mu       sync.Mutex
	steps    map[string]Answer[string]
	audits   map[string]Answer[Verdict]
	requests map[string]Answer[RequestState]
	readings map[string]Answer[float64]
}

func errText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func readingKey(r ReadingRef) string {
	b, _ := json.Marshal(r)
	return string(b)
}

// wrap is e with each read kept.
func (rec *recorder) wrap(e Evidence) Evidence {
	if f := e.ReleaseStep; f != nil {
		e.ReleaseStep = func(ctx context.Context, repo, sha string) (string, error) {
			v, err := f(ctx, repo, sha)
			rec.mu.Lock()
			rec.steps[repo+"@"+sha] = Answer[string]{V: v, OK: err == nil, Err: errText(err)}
			rec.mu.Unlock()
			return v, err
		}
	}
	if f := e.Audit; f != nil {
		e.Audit = func(ctx context.Context, item string) (Verdict, bool, error) {
			v, ok, err := f(ctx, item)
			rec.mu.Lock()
			rec.audits[item] = Answer[Verdict]{V: v, OK: ok, Err: errText(err)}
			rec.mu.Unlock()
			return v, ok, err
		}
	}
	if f := e.Request; f != nil {
		e.Request = func(ctx context.Context, kind, ref string) (RequestState, bool, error) {
			v, ok, err := f(ctx, kind, ref)
			rec.mu.Lock()
			rec.requests[kind+":"+ref] = Answer[RequestState]{V: v, OK: ok, Err: errText(err)}
			rec.mu.Unlock()
			return v, ok, err
		}
	}
	if f := e.Reading; f != nil {
		e.Reading = func(ctx context.Context, r ReadingRef) (float64, bool, error) {
			v, ok, err := f(ctx, r)
			rec.mu.Lock()
			rec.readings[readingKey(r)] = Answer[float64]{V: v, OK: ok, Err: errText(err)}
			rec.mu.Unlock()
			return v, ok, err
		}
	}
	return e
}

// Snapshot computes every line's page as GET /ledger/lines does and keeps
// every outside read it made.
func (rt Routes) Snapshot(ctx context.Context) (Snapshot, error) {
	s := Snapshot{Format: SnapshotFormat, TakenAt: rt.now().UTC(), Window: rt.Evidence.Window, WindowDays: rt.Evidence.WindowDays}
	rec := &recorder{steps: map[string]Answer[string]{}, audits: map[string]Answer[Verdict]{}, requests: map[string]Answer[RequestState]{}, readings: map[string]Answer[float64]{}}
	if e := rt.Evidence; e.Raw != nil {
		c, a, err := e.Raw(ctx)
		s.Raw = &RawCommits{Commits: c, Applies: a, Err: errText(err)}
	}
	ws := rt
	ws.Evidence = rec.wrap(rt.Evidence)
	if f := rt.Evidence.Commits; f != nil {
		ws.Evidence.Commits = func(ctx context.Context) ([]Commit, error) {
			c, err := f(ctx)
			s.Commits = Answer[[]Commit]{V: c, OK: err == nil, Err: errText(err)}
			return c, err
		}
	}
	if f := rt.Evidence.Reach; f != nil {
		if g := f(); g != nil {
			st := g.Export(ctx)
			s.Reach = &st
		}
	}
	ctx = context.WithValue(ctx, readingDeadlineKey{}, time.Now().Add(readingWait))
	ctx = withPageMemo(context.WithValue(ctx, commitsUnreadKey{}, new(string)))
	err := eventlog.InTx(ctx, rt.Host.DB(), func(tx pgx.Tx) error {
		var err error
		s.Rows, err = eventlog.OfType(ctx, tx, EventType, time.Time{}, time.Now().Add(time.Hour))
		return err
	})
	if err != nil {
		return s, err
	}
	s.Items, err = ws.compute(ctx, s.Rows)
	if err != nil {
		return s, err
	}
	if rows := rt.recordedDeliveries(ctx); rows != nil {
		s.Recorded = map[string]RecordedDelivery{}
		for id, r := range rows {
			s.Recorded[id] = RecordedDelivery(r)
		}
	}
	rec.mu.Lock()
	s.Steps, s.Audits, s.Requests, s.Readings = rec.steps, rec.audits, rec.requests, rec.readings
	rec.mu.Unlock()
	return s, nil
}

// compute is every line's page from the ledger's rows and rt's evidence, as
// each item came out; ctx is a page read's.
func (rt Routes) compute(ctx context.Context, rows []eventlog.Row) (map[string]ItemOut, error) {
	latest, all := fold(rows)
	pageVersions(ctx, all)
	var commits []Commit
	if rt.Evidence.Commits != nil {
		var err error
		if commits, err = rt.Evidence.Commits(ctx); err != nil {
			if why, ok := ctx.Value(commitsUnreadKey{}).(*string); ok {
				*why = err.Error()
			}
		}
	}
	names := lines(latest)
	out := map[string]ItemOut{}
	for i, d := range rt.details(ctx, names, latest, all, commits) {
		for _, set := range [][]ItemView{d.Items, d.Done.every, d.Decided, d.HandedOut} {
			for _, iv := range set {
				if iv.Kind != KindItem || iv.Line != "" {
					continue
				}
				o := ItemOut{Line: names[i], Status: iv.Status, Reason: iv.Reason, Unread: iv.Unread}
				if iv.Delivery != nil {
					o.Delivered, o.DeliveredAt, o.Why = iv.Delivery.Delivered, iv.Delivery.DeliveredAt, iv.Delivery.Why
				}
				out[iv.ID] = o
			}
		}
	}
	return out, nil
}

// ReplayOptions say how Replay reads the snapshot.
type ReplayOptions struct {
	// Cold reads the pages as a process just started does: the commits not
	// read yet, no release step read, nothing in the reach's caches; the
	// recorded deliveries as the snapshot has them.
	Cold bool
	// ServedCommits reads the commits as the snapshot's platform served them,
	// after its own reach, instead of applying this build's reach to the raw
	// commits.
	ServedCommits bool
}

// errNotInSnapshot answers a read the snapshot's computation did not make.
var errNotInSnapshot = errors.New("not in the snapshot")

// Replay computes every item again from a snapshot with this build's code.
func Replay(ctx context.Context, s Snapshot, o ReplayOptions) (map[string]ItemOut, error) {
	rt, err := ReplayRoutes(s, o, nil)
	if err != nil {
		return nil, err
	}
	ctx = context.WithValue(ctx, readingDeadlineKey{}, time.Now().Add(readingWait))
	ctx = withPageMemo(context.WithValue(ctx, commitsUnreadKey{}, new(string)))
	return rt.compute(ctx, s.Rows)
}

// ReplayRoutes are the ledger's routes answering from a snapshot with this
// build's code: GET /ledger/lines and /ledger/lines/{line} read the
// snapshot's rows and reads, at its time; host answers the requests (nil
// for Replay alone). Nothing is written.
func ReplayRoutes(s Snapshot, o ReplayOptions, host Host) (Routes, error) {
	if s.Format != SnapshotFormat {
		return Routes{}, fmt.Errorf("snapshot format %d, this build reads %d", s.Format, SnapshotFormat)
	}
	at := s.TakenAt
	rt := Routes{Host: host, rows: s.Rows, Evidence: Evidence{Window: s.Window, WindowDays: s.WindowDays, Now: func() time.Time { return at }}}
	if rt.rows == nil {
		rt.rows = []eventlog.Row{}
	}
	rt.recorded = map[string]recordedRow{}
	for id, r := range s.Recorded {
		rt.recorded[id] = recordedRow(r)
	}
	switch {
	case o.Cold:
		rt.Evidence.Commits = func(context.Context) ([]Commit, error) { return nil, errLineageBuildingReplay }
	case o.ServedCommits || s.Raw == nil:
		rt.Evidence.Commits = answerOf(s.Commits)
	default:
		raw, reach := *s.Raw, ReachFrom(s.Reach)
		rt.Evidence.Commits = func(ctx context.Context) ([]Commit, error) {
			if raw.Err != "" {
				return nil, errors.New(raw.Err)
			}
			c := append([]Commit(nil), raw.Commits...)
			reach.ApplyWith(ctx, c, raw.Applies)
			return c, nil
		}
	}
	rt.Evidence.ReleaseStep = func(_ context.Context, repo, sha string) (string, error) {
		a, ok := s.Steps[repo+"@"+sha]
		if o.Cold || !ok {
			return "", errNotInSnapshot
		}
		if a.Err != "" {
			return "", errors.New(a.Err)
		}
		return a.V, nil
	}
	rt.Evidence.Audit = func(_ context.Context, item string) (Verdict, bool, error) {
		a, ok := s.Audits[item]
		if !ok {
			return Verdict{}, false, nil
		}
		return a.V, a.OK, errOf(a.Err)
	}
	rt.Evidence.Request = func(_ context.Context, kind, ref string) (RequestState, bool, error) {
		a, ok := s.Requests[kind+":"+ref]
		if !ok {
			return RequestState{}, false, errNotInSnapshot
		}
		return a.V, a.OK, errOf(a.Err)
	}
	rt.Evidence.Reading = func(_ context.Context, r ReadingRef) (float64, bool, error) {
		a, ok := s.Readings[readingKey(r)]
		if !ok {
			return 0, false, errNotInSnapshot
		}
		return a.V, a.OK, errOf(a.Err)
	}
	return rt, nil
}

// errLineageBuildingReplay is a cold process's commits.
var errLineageBuildingReplay = errors.New("commit lineage is still being built")

func errOf(s string) error {
	if s == "" {
		return nil
	}
	return errors.New(s)
}

func answerOf(a Answer[[]Commit]) func(context.Context) ([]Commit, error) {
	return func(context.Context) ([]Commit, error) {
		if a.Err != "" {
			return nil, errors.New(a.Err)
		}
		return append([]Commit(nil), a.V...), nil
	}
}

// Change is an item whose computation differs between two outcomes.
type Change struct {
	ID     string   `json:"id"`
	Line   string   `json:"line"`
	Before *ItemOut `json:"before"`
	After  *ItemOut `json:"after"`
	// What names what changed: delivered, delivered_at, status, unread,
	// added, removed.
	What []string `json:"what"`
}

// Diff lists the items whose delivery, delivered_at, status or unread
// differ, in id order.
func Diff(before, after map[string]ItemOut) []Change {
	ids := map[string]bool{}
	for id := range before {
		ids[id] = true
	}
	for id := range after {
		ids[id] = true
	}
	var out []Change
	for id := range ids {
		b, okB := before[id]
		a, okA := after[id]
		c := Change{ID: id}
		switch {
		case !okB:
			c.Line, c.After, c.What = a.Line, &a, []string{"added"}
		case !okA:
			c.Line, c.Before, c.What = b.Line, &b, []string{"removed"}
		default:
			c.Line, c.Before, c.After = a.Line, &b, &a
			if b.Delivered != a.Delivered {
				c.What = append(c.What, "delivered")
			} else if !sameTime(b.DeliveredAt, a.DeliveredAt) {
				c.What = append(c.What, "delivered_at")
			}
			if b.Status != a.Status {
				c.What = append(c.What, "status")
			}
			if b.Unread != a.Unread {
				c.What = append(c.What, "unread")
			}
		}
		if len(c.What) > 0 {
			out = append(out, c)
		}
	}
	sort.Slice(out, func(i, j int) bool { return idLess(out[i].ID, out[j].ID) })
	return out
}

// HandleSnapshot is GET /ledger/snapshot.
func (rt Routes) HandleSnapshot(w http.ResponseWriter, r *http.Request) {
	s, err := rt.Snapshot(r.Context())
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, s)
}
