package catalog

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Which thread sits which seat of which domain. The roster is the workshop's
// (charters/seats.yaml); the scan keeps it each round for the seat check, and
// GET /catalog/seats serves that kept copy, joined with the domains' names
// from the ownership table. Read-only.

// Seat is one row of the roster as served.
type Seat struct {
	Seat string `json:"seat"`
	Name string `json:"name,omitempty"`
	// Title is the roster's display name for the seat, when it writes one.
	Title  string `json:"title,omitempty"`
	Thread string `json:"thread,omitempty"`
	// PastThreads are the threads this seat sat before Thread, read from the
	// roster's history (each sits nothing now and all its seats went to
	// Thread): a page names their old letters and notes by this seat.
	// Served by GET /catalog/seats when the history has been read.
	PastThreads []string `json:"past_threads,omitempty"`
	// Via is "liaison" when no session sits the seat and Thread is the
	// liaison's thread, which receives its mail; Liaison is that thread as
	// the roster names it.
	Via         string   `json:"via,omitempty"`
	Liaison     string   `json:"liaison,omitempty"`
	Domain      string   `json:"domain,omitempty"`
	DomainName  string   `json:"domain_name,omitempty"`
	AlsoDomains []string `json:"also_domains,omitempty"`
	Kind        string   `json:"kind"`
	Harness     string   `json:"harness,omitempty"`
	Mailbox     string   `json:"mailbox,omitempty"`
	Charter     string   `json:"charter,omitempty"`
	Started     string   `json:"started,omitempty"`
	Ended       string   `json:"ended,omitempty"`
	Account     string   `json:"account,omitempty"`
	RunKey      string   `json:"run_key,omitempty"`
	InvitedBy   string   `json:"invited_by,omitempty"`
	// WorksFor is the seat a temporary visit works for (the roster's works_for).
	WorksFor string `json:"works_for,omitempty"`
	Note     string `json:"note,omitempty"`
}

// SeatsDoc is GET /catalog/seats.
type SeatsDoc struct {
	Version int `json:"version"`
	// Repo, Commit and Path are where the roster was read; At when.
	Repo   string    `json:"repo,omitempty"`
	Commit string    `json:"commit,omitempty"`
	Path   string    `json:"path,omitempty"`
	At     time.Time `json:"at,omitempty"`
	Seats  []Seat    `json:"seats"`
	// Domains are the table's domains, id to name.
	Domains map[string]string `json:"domains"`
	// Roster is the roster's sections as written (seats, temporary,
	// outside_seats, humans, accounts, every field), and Cards each seat's
	// identity card beside it (cards/<seat>.yaml) as written, by file name.
	Roster map[string]any `json:"roster,omitempty"`
	Cards  map[string]any `json:"cards,omitempty"`
	Note   string         `json:"note,omitempty"`
}

const keptRosterRaw = "seats-as-written"

type rosterAsWritten struct {
	Roster map[string]any `json:"roster"`
	Cards  map[string]any `json:"cards"`
}

// RosterSections are the roster's sections served as written.
var RosterSections = []string{"seats", "temporary", "outside_seats", "humans", "accounts"}

// keepRosterAsWritten keeps the roster's sections and the cards beside it as
// written; a card that does not parse is left out and logged, and a card not
// read keeps nothing (the previous roster stays until the next round).
func (s *Scanner) keepRosterAsWritten(repo string, t Tree, file string, raw []byte) {
	var all map[string]any
	if err := yaml.Unmarshal(raw, &all); err != nil {
		return
	}
	k := rosterAsWritten{Roster: map[string]any{}, Cards: map[string]any{}}
	for _, sec := range RosterSections {
		if v, ok := all[sec]; ok && v != nil {
			k.Roster[sec] = v
		} else {
			k.Roster[sec] = []any{}
		}
	}
	dir := path.Join(path.Dir(file), "cards")
	var cards []string
	for _, f := range t.Files {
		if path.Dir(f) == dir && strings.HasSuffix(f, ".yaml") {
			cards = append(cards, f)
		}
	}
	sort.Strings(cards)
	for _, f := range cards {
		b, ok, err := t.Read(f)
		if err != nil {
			slog.Warn("catalog: roster not kept, a card not read", "repo", repo, "file", f, "err", err)
			return
		}
		if !ok {
			continue
		}
		var card any
		if err := yaml.Unmarshal(b, &card); err != nil {
			slog.Warn("catalog: seat card", "repo", repo, "file", f, "err", err)
			continue
		}
		k.Cards[path.Base(f)] = card
	}
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptRosterRaw, out); err != nil {
			slog.Warn("catalog: keep roster as written", "err", err)
		}
	}
}

const keptSeatsAt = "seats-at"

// SeatsRoute is GET /catalog/seats: the roster last kept. Past, when set,
// gives for the roster as it stands the threads a sitting thread's seats moved
// away from (the roster's history, sorted); a seat a liaison answers for gets
// none.
type SeatsRoute struct {
	Scanner *Scanner
	Past    func(SeatsDoc) func(thread string) []string
}

func (rt SeatsRoute) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	doc := rt.Scanner.seatsDoc()
	if rt.Past != nil {
		past := rt.Past(doc)
		for i, st := range doc.Seats {
			if st.Thread != "" && st.Via != "liaison" && st.Ended == "" {
				doc.Seats[i].PastThreads = past(st.Thread)
			}
		}
	}
	writeJSON(w, http.StatusOK, doc)
}

// SittingNow is the roster as it stands, for the seats' successions: each
// seat to the thread that sits it (a liaison's seat left out), and every
// thread that sits, liaises or is listed outside a seat now.
func (d SeatsDoc) SittingNow() (map[string]string, map[string]bool) {
	now, sitting := map[string]string{}, map[string]bool{}
	for _, st := range d.Seats {
		if st.Ended == "" && st.Thread != "" {
			sitting[st.Thread] = true
			if st.Via != "liaison" {
				now[st.Seat] = st.Thread
			}
		}
	}
	return now, sitting
}

// Seats is the roster last kept, as GET /catalog/seats serves it: for a
// reading in the same process that names the seat a thread sits as.
func (s *Scanner) Seats() SeatsDoc { return s.seatsDoc() }

func (s *Scanner) seatsDoc() SeatsDoc {
	doc := SeatsDoc{Version: Version, Seats: []Seat{}, Domains: map[string]string{}}
	var domains []contractDomain
	if k, ok := s.keptSections(); ok {
		_ = json.Unmarshal(k.Domains, &domains)
	}
	for _, d := range domains {
		doc.Domains[d.ID] = d.Name
	}
	raw, err := s.kept().Read(keptSeats)
	if err != nil || raw == nil {
		doc.Note = "no scan has kept the seat roster yet"
		return doc
	}
	var k keptSeatRoster
	if json.Unmarshal(raw, &k) != nil {
		doc.Note = "the kept seat roster does not read"
		return doc
	}
	doc.Repo, doc.Commit, doc.Path = k.Repo, k.Commit, k.Path
	if at, err := s.kept().Read(keptSeatsAt); err == nil && at != nil {
		_ = json.Unmarshal(at, &doc.At)
	}
	if raw, err := s.kept().Read(keptRosterRaw); err == nil && raw != nil {
		var w rosterAsWritten
		if json.Unmarshal(raw, &w) == nil {
			doc.Roster, doc.Cards = w.Roster, w.Cards
		}
	}
	for _, r := range append(append([]seatRow{}, k.Rows...), k.Outside...) {
		x := Seat{Seat: r.ID, Name: r.Name, Title: r.Title, Thread: thread(r.Session), Liaison: thread(r.Liaison), AlsoDomains: r.AlsoDomainIDs, Kind: r.Kind,
			Harness: r.Harness, Mailbox: r.Mailbox, Charter: r.Charter, Started: r.Started, Ended: r.Ended,
			Account: r.Account, RunKey: r.RunKey, InvitedBy: r.InvitedBy, WorksFor: r.WorksFor, Note: r.Note}
		if r.DomainID != nil {
			x.Domain, x.DomainName = *r.DomainID, doc.Domains[*r.DomainID]
		}
		if x.Thread == "" && x.Liaison != "" {
			x.Thread, x.Via = x.Liaison, "liaison"
		}
		doc.Seats = append(doc.Seats, x)
	}
	return doc
}

// thread is a roster session as the mailbox names threads: a Claude sidebar
// id ("local_…") or a Codex session id (a lowercase UUID) gets "thread:", as
// the thread names itself when it writes; any other session is left as
// written.
func thread(session string) string {
	if strings.HasPrefix(session, "local_") || uuidRe.MatchString(session) {
		return "thread:" + session
	}
	return session
}

// uuidRe is a Codex session id: a lowercase UUID.
var uuidRe = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// RosterThreads reads one version of the roster (seats.yaml as written at
// some commit): each row's id to the thread that sat it then, for the rows
// of seats, temporary and outside_seats with a session and no end. The
// mailbox reads the roster's history with it to follow a seat from one
// session to the next (coord.Succession).
func RosterThreads(raw []byte) (map[string]string, error) {
	var doc struct {
		SeatRows  []seatRow `yaml:"seats"`
		Temporary []seatRow `yaml:"temporary"`
		Outside   []seatRow `yaml:"outside_seats"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	out := map[string]string{}
	for _, r := range append(append(append([]seatRow{}, doc.SeatRows...), doc.Temporary...), doc.Outside...) {
		if r.ID != "" && r.Session != "" && r.Session != "null" && r.Ended == "" {
			out[r.ID] = thread(r.Session)
		}
	}
	return out, nil
}
