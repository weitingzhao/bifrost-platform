package catalog

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"
)

// 2026-11-25, UI / Engine for Agents and the City: the engine read a
// hand-copied roster that went stale, and no read route said which thread
// sits which seat of which domain. The roster the scan keeps is served with
// the domains' names; an unquoted date in the roster reads as written. The
// control: before any scan the route answers an empty list with a note.
func TestSeatsServeTheKeptRosterWithDomainNames(t *testing.T) {
	now := time.Date(2026, 11, 25, 3, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	var empty SeatsDoc
	w := httptest.NewRecorder()
	SeatsRoute{Scanner: s}.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/seats", nil))
	if json.Unmarshal(w.Body.Bytes(), &empty) != nil || len(empty.Seats) != 0 || empty.Note == "" {
		t.Fatalf("before a scan: %s", w.Body.String())
	}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	tree := Tree{Commit: "c1", Files: []string{"c/seats.yaml", "c/a.md", "c/cards/0-2-catalog.yaml", "c/cards/bad.yaml"}, Read: func(p string) ([]byte, bool, error) {
		switch p {
		case "c/cards/0-2-catalog.yaml":
			return []byte("seat: 0-2-catalog\ntools: [get_owner]\n"), true, nil
		case "c/cards/bad.yaml":
			return []byte("seat: [\n"), true, nil
		}
		return []byte(`seats:
  - {id: 0-2-catalog, charter: a.md, domain_id: foundation, kind: owner, harness: claude, session: local_76b5, mailbox: registered, also_domain_ids: [plan]}
  - {id: 10-cockpit, charter: b.md, domain_id: null, kind: owner, harness: claude, session: local_d303, mailbox: registered}
temporary:
  - {id: visit, name: v, domain_id: foundation, kind: temporary, harness: codex, session: codex-01, invited_by: x, works_for: 10-cockpit, started: 2026-11-20, ended: null, run_key: r1}
accounts:
  - {id: claude@macpro, harness: claude}
humans:
  - {id: owner, role: lawgiver}
outside_seats:
  - {id: chief-of-staff, kind: outside, session: local_3172, domain_id: null}
`), true, nil
	}}
	s.keepSeats("infra", tree)
	doc := s.seatsDoc()
	doc.Domains = map[string]string{"foundation": "Foundation"}
	for i := range doc.Seats {
		doc.Seats[i].DomainName = doc.Domains[doc.Seats[i].Domain]
	}
	if doc.Commit != "c1" || doc.Path != "c/seats.yaml" || !doc.At.Equal(now) || len(doc.Seats) != 4 {
		t.Fatalf("%+v", doc)
	}
	a, b, v, o := doc.Seats[0], doc.Seats[1], doc.Seats[2], doc.Seats[3]
	if o.Seat != "chief-of-staff" || o.Kind != "outside" || o.Thread != "thread:local_3172" {
		t.Errorf("an outside thread %+v", o)
	}
	if len(doc.Roster) != 5 || len(doc.Roster["accounts"].([]any)) != 1 || len(doc.Roster["humans"].([]any)) != 1 || len(doc.Cards) != 1 || doc.Cards["0-2-catalog.yaml"] == nil {
		t.Errorf("as written: roster %v cards %v", doc.Roster, doc.Cards)
	}
	if c := s.seatCheck(nil); c.Registered != 3 {
		t.Errorf("outside threads are not compared with the charter pages: %+v", c)
	}
	if a.Thread != "thread:local_76b5" || a.Domain != "foundation" || a.DomainName != "Foundation" || len(a.AlsoDomains) != 1 || a.Mailbox != "registered" {
		t.Errorf("owner seat %+v", a)
	}
	if b.Domain != "" || b.Thread != "thread:local_d303" {
		t.Errorf("a seat of no domain %+v", b)
	}
	if v.Thread != "codex-01" || v.Kind != "temporary" || v.Started != "2026-11-20" || v.Ended != "" || v.RunKey != "r1" || v.InvitedBy != "x" || v.WorksFor != "10-cockpit" || a.WorksFor != "" {
		t.Errorf("a temporary visit %+v", v)
	}
}

// Origin: 2026-12-02, the communication line: the platform's mailbox resolves
// roster:<seat> on the server, and 7-payload (no session, liaison Foundation)
// had no thread in GET /catalog/seats. A seat no session sits answers its
// liaison's thread with via liaison. Control: a seated seat keeps its own
// thread even when a liaison is written.
func TestAnUnsatSeatAnswersItsLiaison(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	s.keepSeats("infra", Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
		return []byte(`seats:
  - {id: 7-payload, charter: p.md, domain_id: payload, kind: owner, session: null, liaison: local_c00f, mailbox: none}
  - {id: 0-2-catalog, charter: a.md, domain_id: foundation, kind: owner, session: local_76b5, liaison: local_zzzz}
`), true, nil
	}})
	doc := s.seatsDoc()
	if len(doc.Seats) != 2 {
		t.Fatalf("%+v", doc.Seats)
	}
	p, c := doc.Seats[0], doc.Seats[1]
	if p.Thread != "thread:local_c00f" || p.Via != "liaison" || p.Liaison != "thread:local_c00f" {
		t.Errorf("unsat seat %+v", p)
	}
	if c.Thread != "thread:local_76b5" || c.Via != "" {
		t.Errorf("a seated seat keeps its own thread %+v", c)
	}
}

// Origin: 2026-12-03, the communication line: 11-station-tools (Codex,
// session 01a23a6d-…) had a bare thread in GET /catalog/seats, so the server
// could not send to roster:11-station-tools and the seat's own ledger and
// memory writes (as thread:01a23a6d-…) did not match it. Control: a session
// of no known shape (codex-01) is left as written.
func TestThreadPrefixesClaudeAndCodexSessions(t *testing.T) {
	for in, want := range map[string]string{
		"local_76b5":                           "thread:local_76b5",
		"01a23a6d-35b3-7d13-a19c-6bda729fdfba": "thread:01a23a6d-35b3-7d13-a19c-6bda729fdfba",
		"codex-01":                             "codex-01",
		"01A23A6D-35B3-7D13-A19C-6BDA729FDFBA": "01A23A6D-35B3-7D13-A19C-6BDA729FDFBA",
		"":                                     "",
	} {
		if got := thread(in); got != want {
			t.Errorf("thread(%q) = %q, want %q", in, got, want)
		}
	}
}

// Task m_01M92NBR70 (2026-12-05): after a change of account a seat's old
// letters and notes showed the old local_ thread, which the page could not tie
// to the seat. GET /catalog/seats names the threads a sitting thread's seats
// moved away from (Past, the roster's history), and none for a liaison's seat.
// The control: without Past the field is absent.
func TestSeatsRouteNamesTheThreadsASeatMovedFrom(t *testing.T) {
	s := &Scanner{Kept: memKept{}, Now: time.Now}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	tree := Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
		return []byte(`seats:
  - {id: 10-cockpit, domain_id: null, kind: owner, harness: claude, session: local_new, mailbox: registered}
  - {id: 3-ci, domain_id: null, kind: owner, harness: claude, session: null, liaison: local_new, mailbox: registered}
`), true, nil
	}}
	s.keepSeats("infra", tree)
	read := func(rt SeatsRoute) map[string][]string {
		w := httptest.NewRecorder()
		rt.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/seats", nil))
		var doc SeatsDoc
		if err := json.Unmarshal(w.Body.Bytes(), &doc); err != nil {
			t.Fatal(err)
		}
		out := map[string][]string{}
		for _, st := range doc.Seats {
			out[st.Seat] = st.PastThreads
		}
		return out
	}
	if got := read(SeatsRoute{Scanner: s}); got["10-cockpit"] != nil {
		t.Fatalf("without Past: %v", got)
	}
	past := func(SeatsDoc) func(string) []string {
		return func(thread string) []string {
			if thread == "thread:local_new" {
				return []string{"thread:local_old"}
			}
			return nil
		}
	}
	got := read(SeatsRoute{Scanner: s, Past: past})
	if len(got["10-cockpit"]) != 1 || got["10-cockpit"][0] != "thread:local_old" {
		t.Errorf("the seat's past threads: %v", got)
	}
	if got["3-ci"] != nil {
		t.Errorf("a liaison's seat names no past thread: %v", got)
	}
}
