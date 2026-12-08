package coord

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// lands: LAW-18.1 kind: do
// lands: LAW-18.1 kind: measure
// lands: LAW-18.3 kind: do
// lands: LAW-18.6 kind: do
// The platform's memory store (LAW-18 一、六): what an agent learned and
// judged is written here, in the system, so that any agent of any harness
// on any machine reads and writes the same entry; a machine's own memory
// file is a cache. Every entry belongs to one domain (an id of
// config/domain-ownership.json) and one layer: all (what every agent keeps:
// a candidate for the register of laws or the facts), between (what domains
// share: a candidate for a contract on the map) or domain (a domain's own
// judgement and lessons). The agents of a domain write its entries; another
// domain reads them when it needs to and does not write them. At this stage
// nothing is refused for that: a write into another domain is recorded as
// such (cross_domain) and counted, so is a writer the roster does not seat.
//
// Each entry is the stream memory:<id>; each change is its next
// memory_written version, and an entry posted as it stands records nothing.
// A read of an entry's text by an agent of another domain is a memory_read
// on the entry's stream, once a day per reader, so the readings can say
// which entries other domains use and how many of those became contracts.

// Memory layers (LAW-18 六 1, 2, 3).
const (
	MemoryLayerAll     = "all"
	MemoryLayerBetween = "between"
	MemoryLayerDomain  = "domain"
)

// Memory is one entry as written.
type Memory struct {
	// ID is mem_<ULID>; empty on an entry's first write (or found by Source).
	ID     string `json:"id,omitempty"`
	Domain string `json:"domain"`
	Layer  string `json:"layer"`
	Title  string `json:"title"`
	Text   string `json:"text"`
	// Source is where a machine keeps a copy, <harness>:<path> (for
	// example claude:feedback_x.md): an entry written again from the same
	// source is the same entry, and a machine counts its files that have no
	// entry (LAW-18 s4).
	Source string `json:"source,omitempty"`
	// Contract is the map's entry this memory was written into once another
	// domain used it (LAW-18 s7).
	Contract string `json:"contract,omitempty"`
	// Status is active or retired; empty is active.
	Status string `json:"status,omitempty"`
	// Clause is the clause of the register of laws this entry is about,
	// LAW-<n> or LAW-<n>.<k> (LAW-20 四: a clause's interpretations and
	// precedents are entries of the store, found by clause).
	Clause string `json:"clause,omitempty"`
	// Kind is what the entry is to its clause: interpretation or precedent.
	// It needs Clause.
	Kind string `json:"kind,omitempty"`
}

// Kinds of entry about a clause.
const (
	MemoryKindInterpretation = "interpretation"
	MemoryKindPrecedent      = "precedent"
)

// MemoryEntry is an entry as read.
type MemoryEntry struct {
	Memory
	Version int       `json:"version"`
	By      string    `json:"by"`
	At      time.Time `json:"at"`
	// WriterDomain is the domain the roster seats the last writer in (the
	// entry's own domain when it seats it there); empty: not seated.
	WriterDomain string `json:"writer_domain,omitempty"`
	CrossDomain  bool   `json:"cross_domain,omitempty"`
}

// MemoryWrite is what one write did.
type MemoryWrite struct {
	ID          string `json:"id"`
	Version     int    `json:"version"`
	Recorded    bool   `json:"recorded"`
	CrossDomain bool   `json:"cross_domain,omitempty"`
}

// Roster says which domains the seats sit in, as the map last read the
// roster and the ownership table. Known is false while the map has read
// neither: then no writer is seated and no domain id is judged.
type Roster struct {
	Known bool
	// Domains are the ownership table's domain ids.
	Domains map[string]bool
	// Seats are each seated actor's domains (its own first), by actor id
	// (thread:<session>).
	Seats map[string][]string
	// Addresses are the threads mail to roster:<seat id or name> goes to
	// (a seat no one sits goes to its liaison's thread, as the map gives it).
	Addresses map[string]string
	// ReportsTo is each seat's superior seat id (owner at the top), by seat
	// id, as the map's workforce computes it; mail to team:<seat> and up
	// follows it (Recipients).
	ReportsTo map[string]string
	// SeatIDs names each seat id for its id and its name.
	SeatIDs map[string]string
	// SeatTitles are the roster's display names, by seat id (ReadMailboxes).
	SeatTitles map[string]string
	// ThreadSeats are the seat ids each thread sits, by actor id.
	ThreadSeats map[string][]string
	// Successors are the threads seats moved away from, each to the thread
	// that sits its seats now (Succession): mail to one goes on, and the
	// present thread reads its unread mail and answers for its tasks.
	Successors Successors
	// LineMates are the lines each thread sits for (its seats, and the seat
	// a temporary visit works for), by actor id: a task's sender's word may
	// come from any thread of its line (TasksOf).
	LineMates LineMates
	// DeskOwners are the script mailboxes (a roster row with harness script,
	// such as the work desk) each to the thread of the seat it works for: a
	// script takes orders and answers no ask, so an ask to it goes there.
	DeskOwners map[string]string
}

func (r Roster) domainsOf(actorID string) []string { return r.Seats[actorID] }

func (r Roster) sits(actorID, domain string) bool {
	for _, d := range r.domainsOf(actorID) {
		if d == domain {
			return true
		}
	}
	return false
}

// MemoryStream is an entry's stream.
func MemoryStream(id string) string { return "memory:" + id }

// Bounds of an entry.
const (
	MaxMemoryTitle = 200
	MaxMemoryText  = 8000
	MaxMemoryBatch = 200
)

var (
	memoryID       = regexp.MustCompile(`^mem_[0-9A-HJKMNP-TV-Z]{26}$`)
	memoryDomainRE = regexp.MustCompile(`^[a-z][a-z0-9-]{1,39}$`)
	memorySourceRE = regexp.MustCompile(`^[a-z][a-z0-9-]{0,19}:[^\s][^\n\r]{0,299}$`)
	memoryLayers   = map[string]bool{MemoryLayerAll: true, MemoryLayerBetween: true, MemoryLayerDomain: true}
	memoryClauseRE = regexp.MustCompile(`^LAW-[1-9][0-9]{0,3}(\.[1-9][0-9]{0,3})?$`)
	memoryKinds    = map[string]bool{MemoryKindInterpretation: true, MemoryKindPrecedent: true}
)

func checkMemory(m Memory) error {
	bad := func(msg string) error { return eventlog.Invalid("memory %s: %s", m.Title, msg) }
	fits := func(s string, most int) bool { return s != "" && utf8.ValidString(s) && len(s) <= most }
	switch {
	case m.ID != "" && !memoryID.MatchString(m.ID):
		return eventlog.Invalid("id is mem_<ULID>")
	case !memoryDomainRE.MatchString(m.Domain):
		return bad("domain is a domain id of config/domain-ownership.json")
	case !memoryLayers[m.Layer]:
		return bad("layer is all, between or domain")
	case !fits(m.Title, MaxMemoryTitle) || strings.ContainsAny(m.Title, "\n\r"):
		return eventlog.Invalid("a memory's title is one line of 1 to %d bytes", MaxMemoryTitle)
	case !fits(m.Text, MaxMemoryText):
		return bad(fmt.Sprintf("text is 1 to %d bytes", MaxMemoryText))
	case m.Source != "" && !memorySourceRE.MatchString(m.Source):
		return bad("source is <harness>:<path>, one line")
	case m.Contract != "" && (!fits(m.Contract, 300) || strings.ContainsAny(m.Contract, "\n\r")):
		return bad("contract is one line of at most 300 bytes")
	case m.Status != "" && m.Status != "active" && m.Status != "retired":
		return bad("status is active or retired")
	case m.Clause != "" && !memoryClauseRE.MatchString(m.Clause):
		return bad("clause is LAW-<n> or LAW-<n>.<k>")
	case m.Kind != "" && (m.Clause == "" || !memoryKinds[m.Kind]):
		return bad("kind is interpretation or precedent, and needs clause")
	}
	return nil
}

func memoryBody(m Memory, writerDomain string, cross bool) map[string]any {
	b := map[string]any{"id": m.ID, "domain": m.Domain, "layer": m.Layer, "title": m.Title, "text": m.Text, "status": m.Status}
	if b["status"] == "" {
		b["status"] = "active"
	}
	for k, v := range map[string]string{"source": m.Source, "contract": m.Contract, "clause": m.Clause, "kind": m.Kind, "writer_domain": writerDomain} {
		if v != "" {
			b[k] = v
		}
	}
	if cross {
		b["cross_domain"] = true
	}
	return b
}

// sameMemory says whether a recorded body holds the content of b; who wrote
// it and its version aside.
func sameMemory(recorded, b map[string]any) bool {
	content := func(m map[string]any) string {
		c := map[string]any{}
		for _, k := range []string{"domain", "layer", "title", "text", "status", "source", "contract", "clause", "kind"} {
			if v, ok := m[k]; ok {
				c[k] = v
			}
		}
		raw, _ := json.Marshal(c)
		return string(raw)
	}
	return content(recorded) == content(b)
}

// WriteMemories records each entry whose content changed as its next version,
// in one transaction. An entry without an id is the entry its source already
// names, or a new one. A thread writing for the first time is registered, as
// on every write route.
func WriteMemories(ctx context.Context, db eventlog.DB, w actor.Writer, ro Roster, ms []Memory) ([]MemoryWrite, error) {
	if len(ms) == 0 || len(ms) > MaxMemoryBatch {
		return nil, eventlog.Invalid("1 to %d memories a call", MaxMemoryBatch)
	}
	for _, m := range ms {
		if err := checkMemory(m); err != nil {
			return nil, err
		}
	}
	var out []MemoryWrite
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		out = out[:0]
		if err := actor.Ensure(ctx, tx, w, true); err != nil {
			return err
		}
		seen := map[string]bool{}
		for _, m := range ms {
			var last eventlog.Row
			var have bool
			var err error
			key, value := "id", m.ID
			if m.ID == "" {
				key, value = "source", m.Source
			}
			if value != "" {
				last, have, err = eventlog.LatestWithField(ctx, tx, "memory_written", key, value, time.Time{})
				if err != nil {
					return err
				}
			}
			switch {
			case m.ID != "" && !have:
				return fmt.Errorf("no memory %s: %w", m.ID, pgx.ErrNoRows)
			case m.ID == "" && have:
				m.ID, _ = last.Body["id"].(string)
			case m.ID == "":
				m.ID = "mem_" + eventlog.NewULID(time.Now())
			}
			if seen[m.ID] {
				return eventlog.Invalid("memory %s is written twice in one call", m.ID)
			}
			seen[m.ID] = true
			writerDomain, cross := "", false
			if ro.Known {
				if mine := ro.domainsOf(w.Actor); len(mine) > 0 {
					writerDomain = mine[0]
					if ro.sits(w.Actor, m.Domain) {
						writerDomain = m.Domain
					}
					prior, _ := last.Body["domain"].(string)
					cross = !ro.sits(w.Actor, m.Domain) || (have && prior != m.Domain && !ro.sits(w.Actor, prior))
				}
			}
			body := memoryBody(m, writerDomain, cross)
			version := 1
			if have {
				if sameMemory(last.Body, body) {
					v, _ := strconv.Atoi(fmt.Sprint(last.Body["version"]))
					out = append(out, MemoryWrite{ID: m.ID, Version: v})
					continue
				}
				v, _ := strconv.Atoi(fmt.Sprint(last.Body["version"]))
				version = v + 1
			}
			body["version"] = version
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: MemoryStream(m.ID), Type: "memory_written", Actor: w.Actor, Body: body}); err != nil {
				return err
			}
			out = append(out, MemoryWrite{ID: m.ID, Version: version, Recorded: true, CrossDomain: cross})
		}
		return nil
	})
	return out, err
}

func memoryFromRow(r eventlog.Row) MemoryEntry {
	s := func(k string) string { v, _ := r.Body[k].(string); return v }
	v, _ := strconv.Atoi(fmt.Sprint(r.Body["version"]))
	cross, _ := r.Body["cross_domain"].(bool)
	return MemoryEntry{
		Memory: Memory{ID: s("id"), Domain: s("domain"), Layer: s("layer"), Title: s("title"), Text: s("text"),
			Source: s("source"), Contract: s("contract"), Status: s("status"), Clause: s("clause"), Kind: s("kind")},
		Version: v, By: r.Actor, At: r.At, WriterDomain: s("writer_domain"), CrossDomain: cross,
	}
}

// MemoryFilter narrows a read. With Domain, ID or Clause the entries come with their
// text, and a reader of another domain is recorded; without either they come
// as an index (no text, no read recorded): another domain's memory is not
// pushed, it is read when needed (LAW-18 六 3). TitlesOnly asks for the
// index even then, so a session can list its whole domain cheaply at start
// and read the entries it needs by id. Q keeps the entries whose title or
// text holds it, case ignored.
type MemoryFilter struct {
	ID         string
	Domain     string
	Layer      string
	Source     string
	Clause     string
	Kind       string
	Q          string
	TitlesOnly bool
	Retired    bool
}

// MemoryTitle is an entry as a titles-only read lists it.
type MemoryTitle struct {
	ID    string `json:"id"`
	Layer string `json:"layer"`
	Title string `json:"title"`
}

// MemoryTitles keeps of each entry what a titles-only read lists.
func MemoryTitles(es []MemoryEntry) []MemoryTitle {
	out := make([]MemoryTitle, 0, len(es))
	for _, e := range es {
		out = append(out, MemoryTitle{ID: e.ID, Layer: e.Layer, Title: e.Title})
	}
	return out
}

// MaxMemoryQuery bounds a read's search text.
const MaxMemoryQuery = 200

// WithText says whether the read returns the entries' text.
//
// lands: LAW-20.4 kind: answer
func (f MemoryFilter) WithText() bool {
	return !f.TitlesOnly && (f.ID != "" || f.Domain != "" || f.Clause != "")
}

func allMemories(ctx context.Context, tx pgx.Tx) ([]MemoryEntry, error) {
	rows, err := eventlog.LatestOfStreams(ctx, tx, "memory_written", "memory:", time.Time{})
	if err != nil {
		return nil, err
	}
	out := make([]MemoryEntry, 0, len(rows))
	for _, r := range rows {
		out = append(out, memoryFromRow(r))
	}
	return out, nil
}

// ReadMemories answers the entries the filter names, newest first, and
// records a read of each by a reader the roster does not seat in the
// entry's domain (once a UTC day per reader and entry).
func ReadMemories(ctx context.Context, db eventlog.DB, reader actor.Writer, ro Roster, f MemoryFilter) ([]MemoryEntry, error) {
	if err := f.check(); err != nil {
		return nil, err
	}
	var out []MemoryEntry
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		all, err := allMemories(ctx, tx)
		if err != nil {
			return err
		}
		out = out[:0]
		for _, e := range all {
			if f.match(e) {
				out = append(out, e)
			}
		}
		if !f.WithText() {
			for i := range out {
				out[i].Text = ""
			}
			return nil
		}
		if len(out) == 0 && f.ID != "" {
			return fmt.Errorf("no memory %s: %w", f.ID, pgx.ErrNoRows)
		}
		return recordMemoryReads(ctx, tx, reader, ro, out, time.Now().UTC().Format("2006-01-02"))
	})
	if err != nil {
		return nil, err
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At.After(out[j].At) })
	return out, nil
}

// check says why a filter cannot be read.
func (f MemoryFilter) check() error {
	switch {
	case f.ID != "" && !memoryID.MatchString(f.ID):
		return eventlog.Invalid("id is mem_<ULID>")
	case f.Layer != "" && !memoryLayers[f.Layer]:
		return eventlog.Invalid("layer is all, between or domain")
	case f.Clause != "" && !memoryClauseRE.MatchString(f.Clause):
		return eventlog.Invalid("clause is LAW-<n> or LAW-<n>.<k>")
	case f.Kind != "" && !memoryKinds[f.Kind]:
		return eventlog.Invalid("kind is interpretation or precedent")
	case len(f.Q) > MaxMemoryQuery:
		return eventlog.Invalid("q is at most %d bytes", MaxMemoryQuery)
	}
	return nil
}

// match is whether an entry passes the filter; a retired one only when
// asked for, or named by id.
func (f MemoryFilter) match(e MemoryEntry) bool {
	switch {
	case f.ID != "" && e.ID != f.ID,
		f.Domain != "" && e.Domain != f.Domain,
		f.Layer != "" && e.Layer != f.Layer,
		f.Source != "" && e.Source != f.Source,
		f.Clause != "" && e.Clause != f.Clause,
		f.Kind != "" && e.Kind != f.Kind,
		!f.Retired && f.ID == "" && e.Status == "retired":
		return false
	}
	if f.Q == "" {
		return true
	}
	q := strings.ToLower(f.Q)
	return strings.Contains(strings.ToLower(e.Title), q) || strings.Contains(strings.ToLower(e.Text), q)
}

// recordMemoryReads writes one memory_read per entry, reader and day, for
// the entries of a domain the reader does not sit in.
func recordMemoryReads(ctx context.Context, tx pgx.Tx, reader actor.Writer, ro Roster, out []MemoryEntry, day string) error {
	readerDomain := ""
	if ro.Known {
		if mine := ro.domainsOf(reader.Actor); len(mine) > 0 {
			readerDomain = mine[0]
		}
	}
	registered := false
	for _, e := range out {
		if ro.Known && ro.sits(reader.Actor, e.Domain) {
			continue
		}
		key := map[string]string{"reader": reader.Actor, "day": day}
		done, err := eventlog.Has(ctx, tx, MemoryStream(e.ID), "memory_read", key)
		if err != nil {
			return err
		}
		if done {
			continue
		}
		if !registered {
			if err := actor.Ensure(ctx, tx, reader, true); err != nil {
				return err
			}
			registered = true
		}
		body := map[string]any{"id": e.ID, "domain": e.Domain, "reader": reader.Actor, "day": day}
		if readerDomain != "" {
			body["reader_domain"] = readerDomain
		}
		if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: MemoryStream(e.ID), Type: "memory_read", Actor: reader.Actor, Body: body}); err != nil {
			return err
		}
	}
	return nil
}

// MemoryReadings are LAW-18's readings that the memory store gives (s4's
// ids, s6, s7), as the ledger holds them now: system-computed, not archived.
type MemoryReadings struct {
	At       time.Time      `json:"at"`
	Entries  int            `json:"entries"`
	Active   int            `json:"active"`
	ByDomain map[string]int `json:"by_domain"`
	ByLayer  map[string]int `json:"by_layer"`
	// WithSource counts the entries a machine's copy names (s4: a machine
	// counts its own files against these).
	WithSource int `json:"with_source"`
	// ByClause counts the active entries about each clause by kind
	// (interpretation, precedent; an entry with a clause and no kind counts
	// under "none"), for LAW-20's count of a clause's interpretations and
	// precedents. Computed now; a series by week is the archive's.
	ByClause map[string]map[string]int `json:"by_clause"`
	// TableKnown is false while the map has not read the ownership table:
	// then NoHome is not judged.
	TableKnown bool `json:"table_known"`
	// NoHome are the entries whose domain is not a domain of the table (s6;
	// every entry has a layer, the store refuses one without).
	NoHome []string `json:"no_home"`
	// Writes counts every memory_written; CrossDomainWrites those into a
	// domain the writer does not sit; UnseatedWrites those by a writer the
	// roster did not seat (s6, 领域不明).
	Writes            int `json:"writes"`
	CrossDomainWrites int `json:"cross_domain_writes"`
	UnseatedWrites    int `json:"unseated_writes"`
	// ReadByOtherDomain counts the entries a reader of another domain read;
	// AsContract how many of those name their contract on the map (s7);
	// UnseatedReads counts reads by readers the roster did not seat.
	ReadByOtherDomain int      `json:"read_by_other_domain"`
	AsContract        int      `json:"as_contract"`
	ContractShare     *float64 `json:"contract_share,omitempty"`
	UnseatedReads     int      `json:"unseated_reads"`
	// ByHost is each machine's latest report of its own memory files per
	// harness (s4); WithoutEntry sums their without_entry. Every report is a
	// record of the ledger, so the readings of any day can be read back.
	ByHost       []LocalCount `json:"by_host"`
	WithoutEntry int          `json:"without_entry"`
	// Noted sums the turns that said they noted something and the ones
	// among them that wrote into no home (s2), by Chicago week.
	Noted NotedReadings `json:"noted"`
	Note  string        `json:"note,omitempty"`
}

// ReadMemoryReadings computes the readings from the ledger.
func ReadMemoryReadings(ctx context.Context, db eventlog.DB, ro Roster) (MemoryReadings, error) {
	out := MemoryReadings{At: time.Now().UTC(), ByDomain: map[string]int{}, ByLayer: map[string]int{}, NoHome: []string{}, ByHost: []LocalCount{}, Noted: NotedReadings{Weeks: []NotedWeek{}}, ByClause: map[string]map[string]int{}, TableKnown: ro.Known && len(ro.Domains) > 0}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		all, err := allMemories(ctx, tx)
		if err != nil {
			return err
		}
		current := map[string]MemoryEntry{}
		for _, e := range all {
			current[e.ID] = e
			out.Entries++
			if e.Status != "retired" {
				out.Active++
			}
			out.ByDomain[e.Domain]++
			out.ByLayer[e.Layer]++
			if e.Source != "" {
				out.WithSource++
			}
			if e.Clause != "" && e.Status != "retired" {
				k := e.Kind
				if k == "" {
					k = "none"
				}
				if out.ByClause[e.Clause] == nil {
					out.ByClause[e.Clause] = map[string]int{}
				}
				out.ByClause[e.Clause][k]++
			}
			if out.TableKnown && !ro.Domains[e.Domain] {
				out.NoHome = append(out.NoHome, e.ID)
			}
		}
		far := time.Now().Add(time.Hour)
		writes, err := eventlog.OfType(ctx, tx, "memory_written", time.Time{}, far)
		if err != nil {
			return err
		}
		for _, r := range writes {
			out.Writes++
			if c, _ := r.Body["cross_domain"].(bool); c {
				out.CrossDomainWrites++
			}
			if _, ok := r.Body["writer_domain"]; !ok {
				out.UnseatedWrites++
			}
		}
		reads, err := eventlog.OfType(ctx, tx, "memory_read", time.Time{}, far)
		if err != nil {
			return err
		}
		if out.ByHost, err = latestLocalCounts(ctx, tx); err != nil {
			return err
		}
		for _, c := range out.ByHost {
			out.WithoutEntry += c.WithoutEntry
		}
		noted, err := eventlog.OfType(ctx, tx, "memory_noted_counted", time.Time{}, far)
		if err != nil {
			return err
		}
		out.Noted = sumNoted(noted)
		readOther := map[string]bool{}
		for _, r := range reads {
			id, _ := r.Body["id"].(string)
			rd, seated := r.Body["reader_domain"].(string)
			if !seated {
				out.UnseatedReads++
				continue
			}
			if e, ok := current[id]; ok && rd != e.Domain {
				readOther[id] = true
			}
		}
		for id := range readOther {
			out.ReadByOtherDomain++
			if current[id].Contract != "" {
				out.AsContract++
			}
		}
		return nil
	})
	if out.ReadByOtherDomain > 0 {
		share := float64(out.AsContract) / float64(out.ReadByOtherDomain)
		out.ContractShare = &share
	}
	sort.Strings(out.NoHome)
	if !out.TableKnown {
		out.Note = "the map has not read the ownership table and roster yet: no_home is not judged and no writer is seated"
	}
	return out, err
}

// LocalCount is one machine's report of its own memory files of one harness
// and how many of them name no entry of the store by source (LAW-18 s4). Each
// report is a memory_local_counted record on memory-local:<host>:<harness>;
// the readings show each machine's latest.
type LocalCount struct {
	Host         string    `json:"host"`
	Harness      string    `json:"harness"`
	Files        int       `json:"files"`
	WithoutEntry int       `json:"without_entry"`
	At           time.Time `json:"at"`
	// By is who reported it (as read).
	By string `json:"by,omitempty"`
}

var (
	memoryHostRE    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$`)
	memoryHarnessRE = regexp.MustCompile(`^[a-z][a-z0-9-]{0,19}$`)
)

// LocalCountStream is a machine's stream for one harness.
func LocalCountStream(host, harness string) string { return "memory-local:" + host + ":" + harness }

// RecordLocalCounts records each report (1 to 50 a call); At defaults to now
// and is at most five minutes ahead.
func RecordLocalCounts(ctx context.Context, db eventlog.DB, w actor.Writer, counts []LocalCount) (int, error) {
	if len(counts) == 0 || len(counts) > 50 {
		return 0, eventlog.Invalid("1 to 50 counts a call")
	}
	now := time.Now().UTC()
	for i, c := range counts {
		switch {
		case !memoryHostRE.MatchString(c.Host):
			return 0, eventlog.Invalid("host is a host name (letters, digits, . _ -)")
		case !memoryHarnessRE.MatchString(c.Harness):
			return 0, eventlog.Invalid("harness is a harness name, such as claude or codex")
		case c.Files < 0 || c.WithoutEntry < 0 || c.WithoutEntry > c.Files:
			return 0, eventlog.Invalid("%s/%s: files is at least 0 and without_entry is 0 to files", c.Host, c.Harness)
		case c.At.After(now.Add(5 * time.Minute)):
			return 0, eventlog.Invalid("%s/%s: at is not in the future", c.Host, c.Harness)
		}
		if c.At.IsZero() {
			counts[i].At = now
		}
	}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, true); err != nil {
			return err
		}
		for _, c := range counts {
			body := map[string]any{"host": c.Host, "harness": c.Harness, "files": c.Files, "without_entry": c.WithoutEntry,
				"at": c.At.UTC().Format(time.RFC3339)}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: LocalCountStream(c.Host, c.Harness), Type: "memory_local_counted", Actor: w.Actor, Body: body}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return len(counts), nil
}

func latestLocalCounts(ctx context.Context, tx pgx.Tx) ([]LocalCount, error) {
	rows, err := eventlog.LatestOfStreams(ctx, tx, "memory_local_counted", "memory-local:", time.Time{})
	if err != nil {
		return nil, err
	}
	out := make([]LocalCount, 0, len(rows))
	for _, r := range rows {
		s := func(k string) string { v, _ := r.Body[k].(string); return v }
		n := func(k string) int { v, _ := strconv.Atoi(fmt.Sprint(r.Body[k])); return v }
		at, _ := time.Parse(time.RFC3339, s("at"))
		out = append(out, LocalCount{Host: s("host"), Harness: s("harness"), Files: n("files"), WithoutEntry: n("without_entry"), At: at, By: r.Actor})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Host != out[j].Host {
			return out[i].Host < out[j].Host
		}
		return out[i].Harness < out[j].Harness
	})
	return out, nil
}
