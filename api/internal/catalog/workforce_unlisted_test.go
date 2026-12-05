package catalog

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 2026-12-05 (10-cockpit's note): sessions stamping commits were missing from
// the workforce read, so the plan page showed a raw id and "awake not
// measured". Each committer no member names is listed in unlisted with why:
// a seat's past thread, an ended seat, a side session that reaches no seat,
// or nothing known; awake from its own signs. Controls: a committing seat
// thread and a placed side session are members and not listed again.
func TestCommittersNoMemberNamesAreUnlistedWithWhy(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	sec, _ := json.Marshal(map[string]any{"domains": []map[string]any{{"id": "ui", "name": "UI", "tier": 1}}})
	_ = s.kept().Write(keptWorkloads, sec)
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	tree := Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
		return []byte(`seats:
  - {id: 10-cockpit, charter: a.md, domain_id: ui, kind: owner, harness: claude, account: claude@macpro, session: local_lead}
  - {id: 9-old, charter: b.md, domain_id: ui, kind: owner, harness: claude, account: claude@macpro, session: local_gone, ended: "2026-12-01"}
accounts:
  - {id: claude@macpro, host: macpro, harness: claude}
`), true, nil
	}}
	s.keepSeats("infra", tree)
	recent := now.Add(-time.Minute)
	in := WorkforceInputs{
		Sides: func(context.Context) ([]SideSession, error) {
			return []SideSession{
				{Thread: "local_kid", OpenedBy: "local_lead"},
				{Thread: "local_stray", OpenedBy: "local_nobody"},
				{Thread: "local_orphan", OpenedBy: "local_before"},
			}, nil
		},
		Committers: func(context.Context) (map[string]time.Time, error) {
			return map[string]time.Time{
				"local_lead": recent, "local_kid": recent, // members
				"local_before": recent, "local_gone": recent, "local_stray": recent,
				"01a24438-4bb5": now.Add(-2 * time.Hour), "local_orphan": recent,
			}, nil
		},
		Past: func(SeatsDoc) func(string) []string {
			return func(th string) []string {
				if strings.TrimPrefix(th, "thread:") == "local_lead" {
					return []string{"local_before"}
				}
				return nil
			}
		},
		Signs: func(_ context.Context, threads []string) (map[string]ThreadSigns, error) {
			out := map[string]ThreadSigns{}
			for _, th := range threads {
				out[th] = ThreadSigns{BeatsRead: true, MailRead: true, CommitsRead: true, LastCommit: &recent}
			}
			old := now.Add(-2 * time.Hour)
			out["thread:01a24438-4bb5"] = ThreadSigns{BeatsRead: true, MailRead: true, CommitsRead: true, LastCommit: &old}
			return out, nil
		},
	}
	got := s.Workforce(context.Background(), in)
	by := map[string]UnlistedSession{}
	for _, u := range got.Unlisted {
		by[u.Session] = u
	}
	if len(got.Unlisted) != 5 {
		t.Fatalf("unlisted %+v", got.Unlisted)
	}
	if u := by["local_before"]; u.Reason != UnlistedPastThread || u.Seat != "10-cockpit" || u.Awake.Value != "awake" {
		t.Errorf("past %+v", u)
	}
	if u := by["local_gone"]; u.Reason != UnlistedEndedSeat || u.Seat != "9-old" {
		t.Errorf("ended %+v", u)
	}
	// PROD 12-05: four side sessions opened by 10-cockpit's past thread read
	// side_unplaced with no seat; the seat is named now. Control: local_stray's
	// opener is nobody's, so no seat.
	if u := by["local_orphan"]; u.Reason != UnlistedSideUnplaced || u.Seat != "10-cockpit" {
		t.Errorf("orphan %+v", u)
	}
	if u := by["local_stray"]; u.Reason != UnlistedSideUnplaced || u.OpenedBy != "local_nobody" || u.Seat != "" {
		t.Errorf("stray %+v", u)
	}
	if u := by["01a24438-4bb5"]; u.Reason != UnlistedNotOnRoster || u.Thread != "thread:01a24438-4bb5" || u.Awake.Value != "asleep" {
		t.Errorf("codex %+v", u)
	}
	if got.partial {
		t.Errorf("partial; notes %v", got.Notes)
	}
	// Control: not lent, unlisted is empty and not null.
	in.Committers = nil
	if g := s.Workforce(context.Background(), in); g.Unlisted == nil || len(g.Unlisted) != 0 {
		t.Errorf("not lent %+v", g.Unlisted)
	}
}
