package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-01, the audit line's definition of the line readings
// (spec-line-scorecard-readings-2026-12-01.md). Landing runs of two sessions
// (one seated in a domain, one not in the roster) and one whose commit names
// no session; asks to the Owner by letter and by card, one answered by him,
// one decided by its own requester (not his answer), one card created before
// the window.
func TestLineReadings(t *testing.T) {
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	day := ClosedWindow(time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC), 1)
	h := func(n float64) time.Time { return day.From.Add(time.Duration(n * float64(time.Hour))) }
	const seated, stranger = "local_aaaa", "local_bbbb"
	land := func(commit, outcome string, at time.Time) eventlog.Row {
		return row("pipeline_seen", at, map[string]any{"pipeline": "bifrost-land", "repo": "bifrost-platform",
			"revision": commit, "outcome": outcome, "completed_at": ts(at)})
	}
	runs := []eventlog.Row{
		land("c1", "landed", h(1)), land("c2", "refused", h(2)), land("c3", "landed", h(3)),
		land("c4", "landed", h(4)), land("c5", "landed", h(5)),
		land("c1", "landed", day.From.Add(-time.Hour)), // before the window
	}
	msgs := map[string]string{"c1": seated, "c2": seated, "c3": stranger, "c4": ""}
	read := func(_ context.Context, _, sha string) (string, bool, error) {
		s, ok := msgs[sha]
		if !ok {
			return "", false, nil
		}
		if s == "" {
			return "fix: x", true, nil
		}
		return "fix: x\n\nClaude-Session: " + s + "\n", true, nil
	}
	domainOf := func(s string) string {
		if s == seated {
			return "coordination"
		}
		return ""
	}
	card := func(n int, created time.Time, requester, decidedBy string, decided time.Time) eventlog.Row {
		b := map[string]any{"approval": float64(n), "created_at": ts(created), "requester": requester, "decided_by": decidedBy, "decided_at": ts(decided)}
		return row("approval_seen", created, b)
	}
	replied := h(2)
	src := ledgerSource{
		ctx: context.Background(), read: read, domainOf: domainOf,
		ownerAsks: func(from, to time.Time) ([]ownerAsk, error) {
			return []ownerAsk{{From: "thread:" + seated, At: h(1), Replied: &replied}, {From: "thread:" + stranger, At: h(3)}}, nil
		},
		ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			return []eventlog.Row{
				row(typ, h(1), map[string]any{"kind": "created", "number": float64(1)}),
				row(typ, h(2), map[string]any{"kind": "created", "number": float64(2)}),
				row(typ, h(2), map[string]any{"kind": "reminder_waiting", "number": float64(3)}),
				row(typ, h(2), map[string]any{"kind": "created", "number": float64(4)}),
			}, nil
		},
		latestByKey: func(string, string, time.Time) ([]eventlog.Row, error) {
			return []eventlog.Row{
				card(1, h(1), seated, "owner", h(4)),                     // 3 hours
				card(2, h(2), seated, seated, h(2.5)),                    // withdrawn: no answer
				card(3, h(2), seated, "owner", h(3)),                     // never pushed as created
				card(4, day.From.Add(-time.Hour), seated, "owner", h(1)), // created before the window
			}, nil
		},
	}
	ci := src.lineCIReadings(context.Background(), runs, day)
	// Two and three runs are under RatioMinSamples: too_few, the counts stay in the note (TD-609).
	if len(ci) != 2 || ci[0].Labels["domain"] != "coordination" || ci[0].Status != StatusTooFew || ci[0].Samples != 2 || ci[0].Note != "landed 1 of 2" {
		t.Fatalf("seated line: %+v", ci)
	}
	if ci[1].Labels["domain"] != lineUnknown || ci[1].Status != StatusTooFew || ci[1].Samples != 3 || ci[1].Note != "landed 3 of 3" {
		t.Fatalf("unknown line (not in roster, no trailer, unreadable): %+v", ci[1])
	}
	rs, err := src.lineOwnerReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	if len(rs) != 4 {
		t.Fatalf("%+v", rs)
	}
	if r := rs[0]; r.Name != "line_owner_asks" || r.Labels["domain"] != "coordination" || *r.Value != 3 || r.Note != "letters 1, cards 2" {
		t.Fatalf("coordination asks: %+v", r)
	}
	if r := rs[1]; r.Labels["domain"] != lineUnknown || *r.Value != 1 {
		t.Fatalf("unknown asks: %+v", r)
	}
	// Two answers (1 hour by letter, 3 hours by card): under the floor of 3.
	if r := rs[2]; r.Name != "line_owner_wait_p50_seconds" || r.Status != StatusTooFew || r.Samples != 2 {
		t.Fatalf("wait: %+v", r)
	}
	if lineRollbackReading(day).Status != StatusUnmeasured {
		t.Fatal("rollbacks have no record")
	}
	if rs, _ := (ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}).lineOwnerReadings(day); rs[0].Status != StatusUnmeasured {
		t.Fatalf("no reader must be unmeasured: %+v", rs[0])
	}
}

// Origin: the audit's spec 2026-12-02 (law brief before and after) needs the Owner's daily cards by line and day;
// approval_seen carries to_owner (approvals.ToOwner) from the approvals line's 71977161 on. Facts written before it
// cannot be classified: none classified is unmeasured, some is counted with the rest named in the note.
func TestLineOwnerDailyCards(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC), 1)
	h := func(n float64) string { return ts(day.From.Add(time.Duration(n * float64(time.Hour)))) }
	card := func(n int, requester string, toOwner any) eventlog.Row {
		b := map[string]any{"approval": float64(n), "created_at": h(float64(n)), "requester": requester}
		if toOwner != nil {
			b["to_owner"] = toOwner
		}
		return row("approval_seen", day.From.Add(time.Hour), b)
	}
	src := func(rows ...eventlog.Row) ledgerSource {
		return ledgerSource{
			latestByKey: func(string, string, time.Time) ([]eventlog.Row, error) { return rows, nil },
			domainOf: func(s string) string {
				if s == "local_plan" {
					return "plan"
				}
				return ""
			},
		}
	}
	rs, err := src(card(1, "thread:local_plan", "daily"), card(2, "thread:local_plan", "daily"), card(3, "thread:local_plan", "law"),
		card(4, "thread:local_x", "daily"), card(5, "thread:local_plan", nil)).lineOwnerDailyCardReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]Reading{}
	for _, r := range rs {
		got[r.Labels["domain"]] = r
	}
	if r := got["plan"]; r.Value == nil || *r.Value != 2 || !strings.Contains(r.Note, "1 cards of the window were written before") {
		t.Fatalf("plan: %+v", r)
	}
	if r := got[lineUnknown]; r.Value == nil || *r.Value != 1 {
		t.Fatalf("unknown: %+v", r)
	}
	// Control: only facts without to_owner is unmeasured, not 0.
	rs, _ = src(card(5, "thread:local_plan", nil)).lineOwnerDailyCardReadings(day)
	if len(rs) != 1 || rs[0].Status != StatusUnmeasured {
		t.Fatalf("unclassified only: %+v", rs)
	}
}

// Origin: ISSUE-118 (2026-12-02): each line writes a self-review ledger item every 7 days, titled starting 自评; the
// ledger binds a standard to review_age_days. A line with entries but no self-review is unmeasured, not 0; an item
// titled otherwise and an entry after the window's end do not count.
func TestReviewAgeDays(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC), 1)
	entry := func(line, kind, title string, at time.Time) eventlog.Row {
		return row("ledger_entry_written", at, map[string]any{"line": line, "kind": kind, "title": title})
	}
	src := ledgerSource{ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
		return []eventlog.Row{
			entry("8-2-comm-desk", "item", "自评 2026-12-02：沟通模块", day.To.Add(-7*24*time.Hour)),
			entry("8-2-comm-desk", "item", "Bus 页提速", day.To.Add(-time.Hour)),
			entry("8-2-comm-desk", "item", "自评 2026-12-10", day.To.Add(time.Hour)),
			entry("8-3-metrics", "goal", "自评 is not a goal", day.To.Add(-2*time.Hour)),
		}, nil
	}}
	rs, err := src.reviewAgeReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]Reading{}
	for _, r := range rs {
		got[r.Labels["line"]] = r
	}
	if r := got["8-2-comm-desk"]; r.Value == nil || *r.Value != 7 {
		t.Fatalf("comm desk: %+v", r)
	}
	if r := got["8-3-metrics"]; r.Status != StatusUnmeasured || r.Value != nil {
		t.Fatalf("no self-review yet: %+v", r)
	}
}

// Origin: 2026-12-03, the seat-by-system project (station, standard S4) asks
// how many messages and platform write actions the system can tie to a seat;
// line_unknown_share covered commits and CI only. Audit counted 3637 of 4080
// platform actions done under machine identities. One window holds: messages
// from a rostered thread, an unrostered thread, the controller and the Owner;
// actions by a rostered session, operator twice and head-release. The control:
// a message before the window is not counted.
func TestLineActorShares(t *testing.T) {
	day := Window{From: time.Date(2026, 12, 2, 6, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 3, 6, 0, 0, 0, time.UTC)}
	at := day.From.Add(time.Hour)
	rows := map[string][]eventlog.Row{
		"message_posted": {
			{Actor: "thread:local_a", At: at}, {Actor: "thread:local_z", At: at}, {Actor: "controller", At: at}, {Actor: "owner", At: at},
			{Actor: "controller", At: day.From.Add(-time.Hour)},
		},
		"audit.action.recorded": {
			{At: at, Body: map[string]any{"seat": "local_a"}}, {At: at, Body: map[string]any{"seat": "operator"}},
			{At: at, Body: map[string]any{"seat": "operator"}}, {At: at, Body: map[string]any{"seat": "head-release"}},
		},
	}
	src := ledgerSource{
		ofType:   func(typ string, _, _ time.Time) ([]eventlog.Row, error) { return rows[typ], nil },
		domainOf: func(s string) string { return map[string]string{"local_a": "coordination"}[s] },
	}
	rs, err := src.lineActorShares(day)
	if err != nil || len(rs) != 2 {
		t.Fatalf("%v %+v", err, rs)
	}
	m, a := rs[0], rs[1]
	if m.Labels["reading"] != "messages" || *m.Value != 0.5 || m.Samples != 4 || m.Note != "unknown 2 of 4: machine identities 1, sessions the roster does not hold 1; largest machine identities: controller 1" {
		t.Fatalf("messages %+v %v", m, *m.Value)
	}
	if a.Labels["reading"] != "actions" || *a.Value != 0.75 || a.Note != "unknown 3 of 4: machine identities 3, sessions the roster does not hold 0; largest machine identities: operator 2, head-release 1" {
		t.Fatalf("actions %+v %v", a, *a.Value)
	}
}

// Origin: 2026-12-04, STG series=day ran out of time on the owner asks read
// (a subquery per ask over an unindexed table); the reply is now paired in
// Go: the first letter from the Owner to the asker after the ask.
func TestPairOwnerReplies(t *testing.T) {
	t0 := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	asks := []ownerAsk{{From: "thread:a", At: t0}, {From: "thread:a", At: t0.Add(2 * time.Hour)}, {From: "thread:b", At: t0}}
	pairOwnerReplies(asks, map[string][]time.Time{
		"thread:a": {t0.Add(3 * time.Hour), t0.Add(-time.Hour), t0.Add(time.Hour)},
	})
	if asks[0].Replied == nil || !asks[0].Replied.Equal(t0.Add(time.Hour)) {
		t.Fatalf("first ask: %+v", asks[0])
	}
	if asks[1].Replied == nil || !asks[1].Replied.Equal(t0.Add(3*time.Hour)) {
		t.Fatalf("second ask: %+v", asks[1])
	}
	if asks[2].Replied != nil {
		t.Fatalf("no letter back: %+v", asks[2])
	}
}
