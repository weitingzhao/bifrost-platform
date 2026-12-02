package catalog

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"
)

// Origin: 2026-12-01, the Console asked the status route to say itself whether
// it is stale, so its domain card stops carrying its own copy of the
// three-round threshold. The kept status is read at a later time than it was
// computed; the route must judge its age at read time, not at compute time.
func TestStatusRouteSaysWhetherItIsStale(t *testing.T) {
	at := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	now := at
	m := memKept{}
	s := &Scanner{Kept: m, Now: func() time.Time { return now }}
	raw, _ := json.Marshal(Status{Version: Version, At: at, FreshWithinSeconds: FreshWithinSeconds,
		Domains: []DomainStatus{{ID: "plan"}, {ID: "ui"}}})
	_ = m.Write(keptStatus, raw)

	read := func() Status {
		rec := httptest.NewRecorder()
		StatusRoute{Scanner: s}.ServeHTTP(rec, httptest.NewRequest("GET", "/catalog/status", nil))
		var st Status
		if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil {
			t.Fatal(err)
		}
		return st
	}

	now = at.Add(FreshWithin)
	if st := read(); st.Stale || st.Domains[0].Stale || st.FreshWithinSeconds != 1800 {
		t.Fatalf("at the threshold the status is fresh: %+v", st)
	}
	now = at.Add(FreshWithin + time.Second)
	st := read()
	if !st.Stale || !st.Domains[0].Stale || !st.Domains[1].Stale {
		t.Fatalf("past the threshold every domain is stale: %+v", st)
	}

	// Positive control for the fallback: a status kept before the field existed
	// still gets the three-round threshold.
	raw, _ = json.Marshal(Status{Version: Version, At: at, Domains: []DomainStatus{{ID: "plan"}}})
	_ = m.Write(keptStatus, raw)
	now = at.Add(time.Minute)
	if st := read(); st.Stale || st.FreshWithinSeconds != FreshWithinSeconds {
		t.Fatalf("an old kept status falls back to the threshold: %+v", st)
	}
}

// Origin: 2026-12-02, PROD's day: /catalog/status answered about 5000 reads
// of a 160 KB document whose readers mostly want the lights (6.8 KB);
// ?parts= answers the head and the fields named, and an unknown name is
// refused so a typo does not read as an empty status.
func TestStatusRouteAnswersOnlyThePartsNamed(t *testing.T) {
	at := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	m := memKept{}
	s := &Scanner{Kept: m, Now: func() time.Time { return at.Add(time.Minute) }}
	raw, _ := json.Marshal(Status{Version: Version, At: at, Commit: "c1", FreshWithinSeconds: FreshWithinSeconds,
		Domains: []DomainStatus{{ID: "plan", Overall: Good}}, Inventory: []RepoCount{{Repo: "r"}}, Note: "n"})
	_ = m.Write(keptStatus, raw)
	get := func(q string) (int, map[string]json.RawMessage) {
		rec := httptest.NewRecorder()
		StatusRoute{Scanner: s}.ServeHTTP(rec, httptest.NewRequest("GET", "/catalog/status"+q, nil))
		var doc map[string]json.RawMessage
		_ = json.Unmarshal(rec.Body.Bytes(), &doc)
		return rec.Code, doc
	}
	code, doc := get("?parts=domains")
	if code != 200 || doc["domains"] == nil || doc["inventory"] != nil || doc["commit"] == nil || doc["stale"] == nil || doc["note"] == nil {
		t.Fatalf("parts=domains: %d %v", code, doc)
	}
	var st Status
	b, _ := json.Marshal(doc)
	_ = json.Unmarshal(b, &st)
	if st.Domains[0].Overall != Good || st.Domains[0].Stale || st.Stale {
		t.Fatalf("the domains pass through with stale set: %+v", st)
	}
	// Positive control: no parts is every field, as before.
	if _, all := get(""); all["inventory"] == nil || all["domains"] == nil {
		t.Fatalf("no parts answers every field: %v", all)
	}
	if code, _ := get("?parts=domains,walz"); code != 400 {
		t.Fatalf("an unknown part is refused: %d", code)
	}
}

// Origin: 2026-12-02, PROD's day: /catalog/domain averaged 153 ms over about
// 5900 reads, each decoding the kept table, three owner tables and the whole
// status. A page is answered from memory for KeptTTL, as its reads are.
func TestDomainPagesAreAnsweredFromMemoryForKeptTTL(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	reads := 0
	k := countKept{memKept{}, &reads}
	s := &Scanner{Kept: k, Now: func() time.Time { return now }}
	s.DomainOf("plan")
	first := reads
	if first == 0 {
		t.Fatal("the first page reads the store")
	}
	now = now.Add(KeptTTL - time.Second)
	s.DomainOf("plan")
	if reads != first {
		t.Fatalf("within KeptTTL the page is not assembled again: %d reads, then %d", first, reads)
	}
	now = now.Add(2 * time.Second)
	s.DomainOf("plan")
	if reads == first {
		t.Fatal("past KeptTTL the page is assembled again")
	}
}

type countKept struct {
	memKept
	n *int
}

func (c countKept) Read(name string) ([]byte, error) { *c.n++; return c.memKept.Read(name) }

// Origin: 2026-12-02, Prometheus held no reading of the map's scan: how long
// a round took and which repository failed were read back from the kept
// files. The status carries the round it was computed after.
func TestStatusCarriesTheRoundItFollows(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	if st := s.ComputeStatus(context.Background(), StatusInputs{}); st.Round != nil {
		t.Fatalf("no round, none carried: %+v", st.Round)
	}
	s.round = &Round{Seconds: 42.5, Repos: map[string]float64{"r": 40}, Failed: []string{"x"}}
	if st := s.ComputeStatus(context.Background(), StatusInputs{}); st.Round == nil || st.Round.Seconds != 42.5 || st.Round.Failed[0] != "x" {
		t.Fatalf("the round is carried: %+v", st.Round)
	}
}
