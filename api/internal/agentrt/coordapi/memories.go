package coordapi

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"net/http"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
)

// The memory store's routes (LAW-18 一、六; coord/memory.go): POST
// /memories writes entries, GET /memories reads them, GET
// /memories/readings answers the store's readings (s4's ids, s6, s7).

func (rt Routes) roster() coord.Roster {
	if rt.Roster == nil {
		return coord.Roster{}
	}
	return rt.Roster()
}

type memoriesBody struct {
	Memories []coord.Memory `json:"memories"`
}

// HandleWriteMemories is POST /memories {memories}: each entry whose content
// changed is recorded as its next version; an entry posted as it stands
// records nothing. Answers {written: [{id, version, recorded, cross_domain}]}.
func (rt Routes) HandleWriteMemories(w http.ResponseWriter, r *http.Request) {
	var b memoriesBody
	if !rt.Host.Decode(w, r, &b) {
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	out, err := coord.WriteMemories(r.Context(), rt.Host.DB(), who, rt.roster(), b.Memories)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"written": out})
}

// HandleReadMemories is GET
// /memories[?id=][&domain=][&layer=][&source=][&q=][&titles_only=1][&retired=1]:
// with id or domain, the entries with their text, and a read by an agent of
// another domain is recorded; without either, or with titles_only, an index
// without text; titles_only answers only each entry's id, layer and title.
// q keeps the entries whose title or text holds it.
func (rt Routes) HandleReadMemories(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := coord.MemoryFilter{ID: q.Get("id"), Domain: q.Get("domain"), Layer: q.Get("layer"), Source: q.Get("source"), Clause: q.Get("clause"), Kind: q.Get("kind"), Q: q.Get("q"), TitlesOnly: q.Get("titles_only") == "1", Retired: q.Get("retired") == "1"}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	out, err := coord.ReadMemories(r.Context(), rt.Host.DB(), who, rt.roster(), f)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	if f.TitlesOnly {
		rt.Host.JSON(w, http.StatusOK, map[string]any{"memories": coord.MemoryTitles(out), "with_text": false})
		return
	}
	if out == nil {
		out = []coord.MemoryEntry{}
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"memories": out, "with_text": f.WithText()})
}

type localCountsBody struct {
	Counts []coord.LocalCount `json:"counts"`
}

// HandleLocalCounts is POST /memories/local-counts {counts}: each machine
// reports, per harness, how many of its own memory files name no entry of the
// store (LAW-18 s4). Answers {recorded}.
func (rt Routes) HandleLocalCounts(w http.ResponseWriter, r *http.Request) {
	var b localCountsBody
	if !rt.Host.Decode(w, r, &b) {
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	n, err := coord.RecordLocalCounts(r.Context(), rt.Host.DB(), who, b.Counts)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"recorded": n})
}

type notedCountsBody struct {
	Counts []coord.NotedCount `json:"counts"`
}

// HandleNotedCounts is POST /memories/noted-counts {counts}: a session's
// hook reports, per turn, how often the reply said it noted something and how
// many of those the turn wrote into no home (LAW-18 s2). A turn is kept once.
// Answers {recorded} (the new ones).
//
// Recorded as the controller, like /owner-said: the hook is the platform's
// collector posting with a reporter's token and no X-Bifrost-Session, not a
// thread speaking; the session is in each count. Writing as the thread would
// bind the thread to the reporter token (TD-370). Until 12-04 this took the
// thread writer and refused every hook post with 422 (TD-608).
func (rt Routes) HandleNotedCounts(w http.ResponseWriter, r *http.Request) {
	var b notedCountsBody
	if !rt.Host.Decode(w, r, &b) {
		return
	}
	n, err := coord.RecordNotedCounts(r.Context(), rt.Host.DB(), actor.Writer{Actor: "controller"}, b.Counts)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"recorded": n})
}

// HandleMemoryReadings is GET /memories/readings: computed from the ledger
// now (not archived).
func (rt Routes) HandleMemoryReadings(w http.ResponseWriter, r *http.Request) {
	out, err := coord.ReadMemoryReadings(r.Context(), rt.Host.DB(), rt.roster())
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, out)
}
