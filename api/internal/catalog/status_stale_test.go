package catalog

import (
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
