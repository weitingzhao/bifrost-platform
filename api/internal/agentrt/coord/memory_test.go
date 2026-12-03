package coord_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: LAW-18 (#812, 2026-11-30) 一、六 and s4, s6, s7: the memory store
// the law has the coordination line build; nothing is refused for a write
// into another domain at this stage, it is recorded and counted.

var memoryRoster = coord.Roster{Known: true,
	Domains: map[string]bool{"coordination": true, "plan": true, "audit": true},
	Seats:   map[string][]string{"thread:local_comm": {"coordination"}, "thread:local_plan": {"plan", "audit"}}}

func TestMemoryVersionsAndSourcePG(t *testing.T) {
	t.Parallel()
	_, pool, _ := conclusionDB(t)
	comm := actor.Writer{Actor: "thread:local_comm", Token: "comm"}
	m := coord.Memory{Domain: "coordination", Layer: coord.MemoryLayerDomain, Title: "doorbell", Text: "start it in the background", Source: "claude:doorbell.md"}
	w, err := coord.WriteMemories(ctx, pool, comm, memoryRoster, []coord.Memory{m})
	ok2(t, err)
	if len(w) != 1 || !w[0].Recorded || w[0].Version != 1 || w[0].CrossDomain {
		t.Fatalf("first write: %+v", w)
	}
	id := w[0].ID
	// The same content again records nothing; the source finds the entry.
	again, err := coord.WriteMemories(ctx, pool, comm, memoryRoster, []coord.Memory{m})
	ok2(t, err)
	if again[0].ID != id || again[0].Recorded || again[0].Version != 1 {
		t.Fatalf("same again: %+v", again)
	}
	m.Text = "start it with run_in_background, never with &"
	changed, err := coord.WriteMemories(ctx, pool, comm, memoryRoster, []coord.Memory{m})
	ok2(t, err)
	if changed[0].ID != id || !changed[0].Recorded || changed[0].Version != 2 {
		t.Fatalf("changed: %+v", changed)
	}
	m.ID = "mem_01ARZ3NDEKTSV4RRFFQ69G5FAV"
	if _, err := coord.WriteMemories(ctx, pool, comm, memoryRoster, []coord.Memory{m}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("an unknown id: %v, want not found", err)
	}
	got, err := coord.ReadMemories(ctx, pool, comm, memoryRoster, coord.MemoryFilter{ID: id})
	ok2(t, err)
	if len(got) != 1 || got[0].Text != m.Text || got[0].Version != 2 || got[0].WriterDomain != "coordination" {
		t.Fatalf("read: %+v", got)
	}
}

func TestMemoryRefusesWhatHasNoLayerOrDomain(t *testing.T) {
	t.Parallel()
	for _, m := range []coord.Memory{
		{Domain: "coordination", Layer: "team", Title: "t", Text: "x"},
		{Domain: "", Layer: coord.MemoryLayerDomain, Title: "t", Text: "x"},
		{Domain: "plan", Layer: coord.MemoryLayerAll, Title: "t", Text: "x", Clause: "law-20.4"},
		{Domain: "plan", Layer: coord.MemoryLayerAll, Title: "t", Text: "x", Kind: coord.MemoryKindPrecedent},
		{Domain: "plan", Layer: coord.MemoryLayerAll, Title: "t", Text: "x", Clause: "LAW-20.4", Kind: "example"},
		{Domain: "coordination", Layer: coord.MemoryLayerDomain, Title: "two\nlines", Text: "x"},
		{Domain: "coordination", Layer: coord.MemoryLayerDomain, Title: "t", Text: ""},
	} {
		if _, err := coord.WriteMemories(ctx, nil, actor.Writer{}, memoryRoster, []coord.Memory{m}); !errors.Is(err, eventlog.ErrInvalid) {
			t.Errorf("%+v: %v, want invalid", m, err)
		}
	}
}

func TestMemoryCrossDomainReadsAndReadingsPG(t *testing.T) {
	t.Parallel()
	_, pool, _ := conclusionDB(t)
	comm := actor.Writer{Actor: "thread:local_comm", Token: "comm"}
	plan := actor.Writer{Actor: "thread:local_plan", Token: "plan"}
	stray := actor.Writer{Actor: "thread:local_stray", Token: "stray"}
	w, err := coord.WriteMemories(ctx, pool, comm, memoryRoster, []coord.Memory{
		{Domain: "coordination", Layer: coord.MemoryLayerBetween, Title: "letters carry a summary", Text: "one line, 140 characters"},
		{Domain: "plan", Layer: coord.MemoryLayerDomain, Title: "written into plan", Text: "by the coordination line"},
	})
	ok2(t, err)
	if w[0].CrossDomain || !w[1].CrossDomain {
		t.Fatalf("cross: %+v", w)
	}
	_, err = coord.WriteMemories(ctx, pool, stray, memoryRoster, []coord.Memory{{Domain: "nowhere", Layer: coord.MemoryLayerDomain, Title: "no home", Text: "x"}})
	ok2(t, err)

	// An index reads no text and records no read.
	idx, err := coord.ReadMemories(ctx, pool, plan, memoryRoster, coord.MemoryFilter{})
	ok2(t, err)
	if len(idx) != 3 || idx[0].Text != "" {
		t.Fatalf("index: %+v", idx)
	}
	// plan reads coordination's twice in a day: one read; plan reading its
	// own domain records none; an unseated reader is counted apart.
	for i := 0; i < 2; i++ {
		_, err = coord.ReadMemories(ctx, pool, plan, memoryRoster, coord.MemoryFilter{Domain: "coordination"})
		ok2(t, err)
	}
	_, err = coord.ReadMemories(ctx, pool, plan, memoryRoster, coord.MemoryFilter{Domain: "plan"})
	ok2(t, err)
	_, err = coord.ReadMemories(ctx, pool, stray, memoryRoster, coord.MemoryFilter{Domain: "coordination"})
	ok2(t, err)

	r, err := coord.ReadMemoryReadings(ctx, pool, memoryRoster)
	ok2(t, err)
	if r.Entries != 3 || r.Writes != 3 || r.CrossDomainWrites != 1 || r.UnseatedWrites != 1 {
		t.Fatalf("writes: %+v", r)
	}
	if len(r.NoHome) != 1 || !r.TableKnown {
		t.Fatalf("no home: %+v", r)
	}
	if r.ReadByOtherDomain != 1 || r.AsContract != 0 || r.UnseatedReads != 1 || r.ContractShare == nil || *r.ContractShare != 0 {
		t.Fatalf("reads: %+v", r)
	}
	// Written as a contract on the map, the share is whole.
	_, err = coord.WriteMemories(ctx, pool, comm, memoryRoster, []coord.Memory{{ID: w[0].ID, Domain: "coordination", Layer: coord.MemoryLayerBetween,
		Title: "letters carry a summary", Text: "one line, 140 characters", Contract: "bus:message_posted.summary"}})
	ok2(t, err)
	r, err = coord.ReadMemoryReadings(ctx, pool, memoryRoster)
	ok2(t, err)
	if r.AsContract != 1 || *r.ContractShare != 1 {
		t.Fatalf("contract: %+v", r)
	}
}

// LAW-18 s4: each machine's latest count per harness is in the readings, and
// a count that says more files without an entry than files is refused.
func TestMemoryLocalCountsPG(t *testing.T) {
	t.Parallel()
	_, pool, _ := conclusionDB(t)
	station := actor.Writer{Actor: "thread:local_station", Token: "station"}
	_, err := coord.RecordLocalCounts(ctx, pool, station, []coord.LocalCount{{Host: "mac-pro", Harness: "claude", Files: 10, WithoutEntry: 11}})
	if !errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("without_entry above files: %v, want invalid", err)
	}
	for _, n := range []int{7, 4} {
		_, err = coord.RecordLocalCounts(ctx, pool, station, []coord.LocalCount{
			{Host: "mac-pro", Harness: "claude", Files: 10, WithoutEntry: n},
			{Host: "mini-01", Harness: "codex", Files: 3, WithoutEntry: 3}})
		ok2(t, err)
	}
	r, err := coord.ReadMemoryReadings(ctx, pool, memoryRoster)
	ok2(t, err)
	if len(r.ByHost) != 2 || r.ByHost[0].Host != "mac-pro" || r.ByHost[0].WithoutEntry != 4 || r.WithoutEntry != 7 {
		t.Fatalf("by host: %+v, without entry %d", r.ByHost, r.WithoutEntry)
	}
}

// LAW-20 四 (#832, 2026-12-01): a clause's interpretations and precedents are
// entries of the store, read by clause with their text and narrowed by kind;
// an entry without a clause is not among them.
func TestMemoryByClausePG(t *testing.T) {
	t.Parallel()
	_, pool, _ := conclusionDB(t)
	plan := actor.Writer{Actor: "thread:local_plan", Token: "plan"}
	_, err := coord.WriteMemories(ctx, pool, plan, memoryRoster, []coord.Memory{
		{Domain: "plan", Layer: coord.MemoryLayerAll, Title: "what 6.5 means", Text: "a card names one decision", Clause: "LAW-6.5", Kind: coord.MemoryKindInterpretation},
		{Domain: "plan", Layer: coord.MemoryLayerAll, Title: "card 820", Text: "withdrawn: the rule covered it", Clause: "LAW-6.5", Kind: coord.MemoryKindPrecedent},
		{Domain: "plan", Layer: coord.MemoryLayerAll, Title: "no clause", Text: "x"},
	})
	ok2(t, err)
	got, err := coord.ReadMemories(ctx, pool, plan, memoryRoster, coord.MemoryFilter{Clause: "LAW-6.5"})
	ok2(t, err)
	if len(got) != 2 || got[0].Text == "" || got[1].Text == "" {
		t.Fatalf("by clause: %+v", got)
	}
	got, err = coord.ReadMemories(ctx, pool, plan, memoryRoster, coord.MemoryFilter{Clause: "LAW-6.5", Kind: coord.MemoryKindPrecedent})
	ok2(t, err)
	if len(got) != 1 || got[0].Title != "card 820" || got[0].Kind != coord.MemoryKindPrecedent {
		t.Fatalf("by clause and kind: %+v", got)
	}
	if _, err := coord.ReadMemories(ctx, pool, plan, memoryRoster, coord.MemoryFilter{Clause: "6.5"}); !errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("a malformed clause: %v", err)
	}
	// The readings count a clause's entries by kind (LAW-20 s-living).
	rd, err := coord.ReadMemoryReadings(ctx, pool, memoryRoster)
	ok2(t, err)
	if c := rd.ByClause["LAW-6.5"]; c[coord.MemoryKindInterpretation] < 1 || c[coord.MemoryKindPrecedent] < 1 {
		t.Fatalf("by clause: %+v", rd.ByClause)
	}
}

// 2026-12-03: after the local memory files moved into the store, a domain's
// read returned every entry's text, more than the local index it replaced; a
// session needs the titles at start and the entries it searches for.
func TestMemoryTitlesOnlyAndSearchPG(t *testing.T) {
	t.Parallel()
	_, pool, _ := conclusionDB(t)
	plan := actor.Writer{Actor: "thread:local_plan", Token: "plan"}
	_, err := coord.WriteMemories(ctx, pool, plan, memoryRoster, []coord.Memory{
		{Domain: "plan", Layer: coord.MemoryLayerDomain, Title: "Doorbell rings once", Text: "re-arm after each ring"},
		{Domain: "plan", Layer: coord.MemoryLayerDomain, Title: "ready names", Text: "never reuse a READY name"},
	})
	ok2(t, err)
	f := coord.MemoryFilter{Domain: "plan", TitlesOnly: true}
	got, err := coord.ReadMemories(ctx, pool, plan, memoryRoster, f)
	ok2(t, err)
	if f.WithText() || len(got) != 2 || got[0].Text != "" || got[1].Text != "" || got[0].Title == "" {
		t.Fatalf("titles only: %+v", got)
	}
	if ts := coord.MemoryTitles(got); len(ts) != 2 || ts[0].ID == "" || ts[0].Title == "" || ts[0].Layer != coord.MemoryLayerDomain {
		t.Fatalf("titles: %+v", ts)
	}
	// q matches the title or the text, case ignored; with domain the text comes.
	got, err = coord.ReadMemories(ctx, pool, plan, memoryRoster, coord.MemoryFilter{Domain: "plan", Q: "doorbell"})
	ok2(t, err)
	if len(got) != 1 || got[0].Title != "Doorbell rings once" || got[0].Text == "" {
		t.Fatalf("q on title: %+v", got)
	}
	got, err = coord.ReadMemories(ctx, pool, plan, memoryRoster, coord.MemoryFilter{Q: "ready name"})
	ok2(t, err)
	if len(got) != 1 || got[0].Title != "ready names" || got[0].Text != "" {
		t.Fatalf("q on text, as an index: %+v", got)
	}
	if _, err := coord.ReadMemories(ctx, pool, plan, memoryRoster, coord.MemoryFilter{Q: strings.Repeat("x", coord.MaxMemoryQuery+1)}); !errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("a long q: %v", err)
	}
}
