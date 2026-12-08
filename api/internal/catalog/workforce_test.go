package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// Origin: 2026-12-03, the workshop's workforce contract (11-station I41): no
// read said who works in which domain, on which workstation, and whether the
// thread is awake; the page was to aggregate nothing. Every table domain is
// listed, an empty one too, in the table's order; a temporary seat with no
// domain works in the domain of the seat it works for; a bare codex session is
// addressed as thread:<session>; awake is the newest sign within 30 minutes,
// unknown when none is recorded, and an input not lent reads null with a note,
// never 0. Control: a seat whose newest sign is an hour old reads asleep.
func TestWorkforceGroupsTheRosterByDomainAndWorkstation(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	sec, _ := json.Marshal(map[string]any{"domains": []map[string]any{
		{"id": "foundation", "name": "Foundation", "tier": 0}, {"id": "plan", "name": "Plan", "tier": 1}, {"id": "audit", "name": "Audit", "tier": 2}}})
	_ = s.kept().Write(keptWorkloads, sec)
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	tree := Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
		return []byte(`seats:
  - {id: 0-2-catalog, name: catalog, charter: a.md, domain_id: foundation, kind: owner, harness: claude, account: claude@macpro, session: local_a}
  - {id: 1-plan, charter: b.md, domain_id: plan, kind: owner, harness: codex, account: codex@win2, session: 01a23a6d}
temporary:
  - {id: visit, domain_id: null, kind: temporary, harness: codex, account: codex@win2, session: 02b, invited_by: 1-plan, works_for: 1-plan, job: "do one thing", started: 2026-12-03, ended: null}
  - {id: gone, domain_id: plan, kind: temporary, harness: codex, invited_by: 1-plan, started: 2026-12-01, ended: 2026-12-01}
accounts:
  - {id: claude@macpro, host: macpro, harness: claude}
  - {id: codex@win2, host: win2, harness: codex}
  - {id: idle@box, host: box, harness: opencode}
`), true, nil
	}}
	s.keepSeats("infra", tree)

	recent, old := now.Add(-5*time.Minute), now.Add(-time.Hour)
	one := 1
	in := WorkforceInputs{Signs: func(_ context.Context, threads []string) (map[string]ThreadSigns, error) {
		if len(threads) != 3 {
			return nil, errors.New("the ended visit is not asked")
		}
		return map[string]ThreadSigns{"thread:local_a": {LastRead: &old, LastCommit: &recent, Unread: &one}, "thread:01a23a6d": {LastRead: &old},
			"thread:02b": {BeatsRead: true, MailRead: true, CommitsRead: true}}, nil
	}}
	doc := NewWorkforceRoute(s, in)
	w := httptest.NewRecorder()
	doc.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/workforce", nil))
	var got Workforce
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Domains) != 3 || got.Domains[0].Domain != "foundation" || got.Domains[1].Domain != "plan" || got.Domains[2].Domain != "audit" {
		t.Fatalf("domains in the table's order, the empty one too: %+v", got.Domains)
	}
	f, p, a := got.Domains[0], got.Domains[1], got.Domains[2]
	if len(a.Members) != 0 || a.Order != 2 || a.Tier != 2 {
		t.Errorf("an empty domain %+v", a)
	}
	if len(f.Members) != 1 || f.Members[0].Awake.Value != "awake" || f.AwakeCount != 1 || *f.Members[0].Awake.Unread != 1 || f.Members[0].Doing != nil {
		t.Errorf("foundation %+v", f)
	}
	if m := f.Members[0]; len(m.Addresses) != 4 || m.Addresses[0] != "thread:local_a" || m.Addresses[1] != "roster:0-2-catalog" {
		t.Errorf("addresses %v", m.Addresses)
	}
	if len(p.Members) != 2 || p.Headcount["codex"] != 2 || p.UnknownCount != 1 {
		t.Fatalf("plan: its owner and the visit working for it, not the ended one: %+v", p)
	}
	owner, visit := p.Members[0], p.Members[1]
	if owner.Thread != "thread:01a23a6d" || owner.Awake.Value != "asleep" {
		t.Errorf("the control: an hour-old sign reads asleep, a bare session gets thread: %+v", owner)
	}
	if visit.Seat != "visit" || visit.Job != "do one thing" || visit.InvitedBy != "1-plan" || visit.Awake.Value != "unknown" {
		t.Errorf("visit %+v", visit)
	}
	if visit.Since == nil || *visit.Since != "2026-12-03" || owner.Since != nil {
		t.Errorf("since is the roster's started, null without one: %v %v", visit.Since, owner.Since)
	}
	if visit.Awake.Reason == nil || *visit.Awake.Reason != "no_signal" || len(visit.Awake.SourcesFailed) != 0 || owner.Awake.Reason != nil {
		t.Errorf("every source read and empty is no_signal; asleep has no reason: %+v %+v", visit.Awake, owner.Awake)
	}
	for _, key := range []string{`"capacity":null`, `"taken_7d":null`, `"delivered_7d":null`, `"waits_owner":null`} {
		if !strings.Contains(w.Body.String(), key) {
			t.Errorf("%s: a key not measured is there, null", key)
		}
	}
	if len(got.Workstations) != 3 || len(got.Workstations[1].Occupants) != 2 || got.Workstations[1].Awake != "asleep" || got.Workstations[2].Awake != "unknown" || len(got.Workstations[2].Occupants) != 0 {
		t.Errorf("workstations %+v", got.Workstations)
	}
	if got.Workstations[1].Occupants[1].Domain != "plan" {
		t.Errorf("an occupant's domain is the one it works in: %+v", got.Workstations[1].Occupants)
	}
	if (got.Edges != nil && string(got.Edges) != "null") || got.EdgesReadAt != nil || len(got.Notes) < 2 || got.Rule.AwakeWithinMinutes != 30 {
		t.Errorf("inputs not lent are null with a note: %s", w.Body.String())
	}
}

// Origin: 2026-12-03, the workshop (workforce contract v1.1, from the Console
// line's comparison with PROD): unknown did not say whether the thread left
// no sign or a source could not be read. Control: the no_signal case in
// TestWorkforceGroupsTheRosterByDomainAndWorkstation.
func TestAwakeUnknownNamesTheSourcesNotRead(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	a := awakeOf(ThreadSigns{MailRead: true}, now)
	if a.Value != "unknown" || a.Reason == nil || *a.Reason != "source_unreadable" || strings.Join(a.SourcesFailed, ",") != "heartbeat,commits" {
		t.Errorf("%+v", a)
	}
}

// 2026-12-03, PROD read: get_workforce answered 400 KB, 300 KB of it the
// edges, each of 243 readings repeating its window, definition and note.
// They are said once at the top. The controls: a reading whose window or
// note differs keeps its own; edges that do not read come back unchanged.
func TestEdgesSayTheirRepeatsOnce(t *testing.T) {
	win := `{"from":"a","to":"b","days":7}`
	def := `{"version":"2","rule":"r"}`
	raw := json.RawMessage(`{"window":` + win + `,"readings":[` +
		`{"name":"domain_edge_letters","labels":{"from":"x"},"value":1,"window":` + win + `,"definition":` + def + `,"note":"n","provenance":"system"},` +
		`{"name":"domain_edge_letters","labels":{"from":"y"},"value":2,"window":` + win + `,"definition":` + def + `,"note":"other","provenance":"system"},` +
		`{"name":"domain_edge_open_asks","labels":{},"value":3,"window":{"from":"c"},"definition":{"version":"1"},"provenance":"system"}]}`)
	var got struct {
		Window      json.RawMessage              `json:"window"`
		Definitions map[string]json.RawMessage   `json:"definitions"`
		Notes       map[string]string            `json:"notes"`
		Provenance  string                       `json:"provenance"`
		Readings    []map[string]json.RawMessage `json:"readings"`
	}
	if err := json.Unmarshal(compactEdges(raw), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Readings) != 3 || len(got.Definitions) != 2 || got.Notes["domain_edge_letters"] != "n" || got.Provenance != "system" {
		t.Fatalf("got %+v", got)
	}
	r0, r1, r2 := got.Readings[0], got.Readings[1], got.Readings[2]
	if r0["window"] != nil || r0["definition"] != nil || r0["note"] != nil || r0["provenance"] != nil || string(r0["value"]) != "1" {
		t.Errorf("r0 %v", r0)
	}
	if string(r1["note"]) != `"other"` {
		t.Errorf("r1 keeps its own note: %v", r1)
	}
	if r2["window"] == nil || r2["definition"] != nil {
		t.Errorf("r2 keeps its own window: %v", r2)
	}
	bad := json.RawMessage(`[1,2]`)
	if string(compactEdges(bad)) != "[1,2]" {
		t.Errorf("unreadable edges changed")
	}
}

// Origin: 2026-12-03, UI line's letter: a seat's side sessions were not in
// the read, so Crew showed the UI department as one person. A side session
// is listed under the seat whose thread started it, directly (invited_by the
// seat) or through another side session (invited_by that session's thread),
// in the root seat's domain and workstation, awake from its own signs; one
// that reaches no seat is counted in notes, not listed. Control: a lent
// side whose thread is a seat's is not listed twice.
func TestSideSessionsHangUnderTheSeatThatOpenedThem(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	sec, _ := json.Marshal(map[string]any{"domains": []map[string]any{{"id": "ui", "name": "UI", "tier": 1}}})
	_ = s.kept().Write(keptWorkloads, sec)
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	tree := Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
		return []byte(`seats:
  - {id: 10-cockpit, charter: a.md, domain_id: ui, kind: owner, harness: claude, account: claude@macpro, session: local_lead}
accounts:
  - {id: claude@macpro, host: macpro, harness: claude}
`), true, nil
	}}
	s.keepSeats("infra", tree)
	recent := now.Add(-time.Minute)
	in := WorkforceInputs{
		Sides: func(context.Context) ([]SideSession, error) {
			return []SideSession{
				{Thread: "local_kid", OpenedBy: "local_lead", Title: "ui-console"},
				{Thread: "local_grandkid", OpenedBy: "local_kid", Title: "ui-design"},
				{Thread: "local_stray", OpenedBy: "local_nobody"},
				{Thread: "local_lead", OpenedBy: "local_boss"},
			}, nil
		},
		Signs: func(_ context.Context, threads []string) (map[string]ThreadSigns, error) {
			if len(threads) != 3 {
				return nil, errors.New("the seat and its two side sessions are asked")
			}
			return map[string]ThreadSigns{"thread:local_kid": {LastBeat: &recent, BeatsRead: true}}, nil
		},
	}
	got := s.Workforce(context.Background(), in)
	ui := got.Domains[0]
	if ui.Domain != "ui" || len(ui.Members) != 3 || ui.Headcount["claude"] != 3 || ui.AwakeCount != 1 {
		t.Fatalf("ui %+v", ui)
	}
	by := map[string]Member{}
	for _, m := range ui.Members {
		by[m.Seat] = m
	}
	kid, gk := by["local_kid"], by["local_grandkid"]
	if kid.Kind != "side" || kid.InvitedBy != "10-cockpit" || kid.Title != "ui-console" || kid.Thread != "thread:local_kid" || kid.Account != "claude@macpro" || kid.Awake.Value != "awake" {
		t.Errorf("kid %+v", kid)
	}
	if gk.InvitedBy != "local_kid" || gk.Awake.Value != "unknown" || len(gk.Addresses) != 1 {
		t.Errorf("grandkid %+v", gk)
	}
	if n := len(got.Workstations[0].Occupants); n != 3 {
		t.Errorf("occupants %d", n)
	}
	noted := false
	for _, n := range got.Notes {
		noted = noted || strings.Contains(n, "2 listed, 1 reach no seat")
	}
	if !noted {
		t.Errorf("notes %v", got.Notes)
	}
}

// Origin: 2026-12-08, Bus interface line: the roster ended the temporary seat
// ui-pm-r6, yet workforce still listed its thread, as a side session of the
// seat that opened it, while the mailboxes counted it off the roster. A
// thread whose roster row is ended is not listed. Control: a live side
// session of the same seat still is.
func TestAnEndedSeatsThreadIsNotListedAsASideSession(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	sec, _ := json.Marshal(map[string]any{"domains": []map[string]any{{"id": "ui", "name": "UI", "tier": 1}}})
	_ = s.kept().Write(keptWorkloads, sec)
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	tree := Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
		return []byte(`seats:
  - {id: 10-cockpit, charter: a.md, domain_id: ui, kind: owner, harness: claude, account: claude@macpro, session: local_lead}
  - {id: ui-pm-r6, domain_id: ui, kind: temporary, harness: claude, account: claude@macpro, session: local_pm, invited_by: 10-cockpit, ended: "2026-12-08"}
accounts:
  - {id: claude@macpro, host: macpro, harness: claude}
`), true, nil
	}}
	s.keepSeats("infra", tree)
	in := WorkforceInputs{
		Sides: func(context.Context) ([]SideSession, error) {
			return []SideSession{
				{Thread: "local_pm", OpenedBy: "local_lead", Title: "pm"},
				{Thread: "local_kid", OpenedBy: "local_lead", Title: "ui-console"},
			}, nil
		},
	}
	got := s.Workforce(context.Background(), in)
	ui := got.Domains[0]
	seats := []string{}
	for _, m := range ui.Members {
		seats = append(seats, m.Seat)
	}
	if len(seats) != 2 || slices.Contains(seats, "local_pm") || slices.Contains(seats, "ui-pm-r6") || !slices.Contains(seats, "local_kid") {
		t.Fatalf("members %v", seats)
	}
}
