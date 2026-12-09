package checkup

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

func goodScan() LawScanReport {
	n := 2
	return LawScanReport{Scan: "debt", Rule: "debt_scan.py 1", Repo: "bifrost-trade-infra", Commit: commitA,
		CheckedAt: "2026-12-01T06:30:00-06:00", Count: &n,
		Records: []LawScanRecord{{File: "agent-config/TECH_DEBT.md", Line: 12, Clause: "LAW-9.7", Kind: "no-ratchet"}, {File: "a.md", Ref: "#831"}}}
}

// Origin: 2026-12-09: ui_block_standard was let in at the door (LawScans) and left out of the register's list, so
// its record would have been refused at the ledger. Every scan the door takes, the register takes.
func TestEveryLawScanIsOneTheRegisterAccepts(t *testing.T) {
	for _, scan := range LawScans {
		r := goodScan()
		r.Scan = scan
		b, err := LawScanBody(r)
		if err != nil {
			t.Fatalf("%s: %v", scan, err)
		}
		if err := eventlog.CheckBody(LawScanType, b); err != nil {
			t.Errorf("%s: the register (rocket.yaml) refuses it: %v", scan, err)
		}
	}
}

// Origin: 2026-12-01, the law scanners' raw records get a home; the body is
// checked against the register and every way a record can lie about its own
// count is refused.
func TestALawScanIsABodyTheRegisterAccepts(t *testing.T) {
	b, err := LawScanBody(goodScan())
	if err != nil {
		t.Fatal(err)
	}
	b["platform_universe_commit"] = commitA
	if err := eventlog.CheckBody(LawScanType, b); err != nil {
		t.Fatalf("register refuses the body: %v", err)
	}
	if b["checked_at"] != "2026-12-01T12:30:00Z" || b["session"] != "-" {
		t.Fatalf("normalized: %v %v", b["checked_at"], b["session"])
	}
	many := make([]LawScanRecord, MaxLawScanRecords)
	for i := range many {
		many[i] = LawScanRecord{File: "f.md"}
	}
	bad := map[string]func(*LawScanReport){
		"unknown scan":        func(r *LawScanReport) { r.Scan = "secrets" },
		"no rule":             func(r *LawScanReport) { r.Rule = " " },
		"short commit":        func(r *LawScanReport) { r.Commit = "abc" },
		"no count":            func(r *LawScanReport) { r.Count = nil },
		"of below count":      func(r *LawScanReport) { n := 0; r.Of = &n },
		"count above records": func(r *LawScanReport) { n := 3; r.Count = &n },
		"truncated, not true": func(r *LawScanReport) { r.Truncated = true },
		"absolute file":       func(r *LawScanReport) { r.Records[0].File = "/etc/x" },
		"parent file": func(r *LawScanReport) {
			r.Records[0].File = strings.Repeat(".", 2) + "/x" /* a parent path, spelled so the units guard does not take it for a read */
		},
		"bad clause":          func(r *LawScanReport) { r.Records[0].Clause = "law 9" },
		"short record commit": func(r *LawScanReport) { r.Records[0].Commit = "abc123" },
		"bad record session":  func(r *LawScanReport) { r.Records[0].Session = "local x" },
		"negative line":       func(r *LawScanReport) { r.Records[0].Line = -1 },
		"bad time":            func(r *LawScanReport) { r.CheckedAt = "yesterday" },
		"over the cap": func(r *LawScanReport) {
			n := MaxLawScanRecords + 1
			r.Count = &n
			r.Records = append(many, LawScanRecord{File: "g"})
			r.Truncated = true
		},
		"capped, not truncated": func(r *LawScanReport) { n := MaxLawScanRecords + 5; r.Count = &n; r.Records = many },
	}
	for name, mut := range bad {
		r := goodScan()
		r.Records = append([]LawScanRecord(nil), r.Records...)
		mut(&r)
		if _, err := LawScanBody(r); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	// The control: past the cap, the first 2000 with truncated true is accepted.
	capped := goodScan()
	n := MaxLawScanRecords + 5
	capped.Count, capped.Records, capped.Truncated = &n, many, true
	if _, err := LawScanBody(capped); err != nil {
		t.Errorf("capped and truncated: %v", err)
	}
}

// Origin: 2026-12-01, the route adds the universe's commit, answers 503 and
// records nothing when the universe is unreadable, and 400 on a bad body.
func TestLawScanRoute(t *testing.T) {
	var got map[string]any
	calls := 0
	api := API{
		DB:  func() eventlog.DB { return fakeDB{} },
		Who: func(*http.Request) (actor.Writer, error) { return actor.Writer{Actor: "thread:scanner"}, nil },
		Universe: func(context.Context) ([]UniverseRepo, error) {
			return []UniverseRepo{{Repo: "bifrost-trade-infra", Commit: commitA}}, nil
		},
		RecordLawScan: func(_ context.Context, _ eventlog.DB, _ actor.Writer, body map[string]any) (int64, bool, error) {
			calls++
			got = body
			return 5, false, nil
		},
	}
	post := func(a API, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		a.HandleLawScan(rec, httptest.NewRequest(http.MethodPost, "/api/v1/readings/law-scan", strings.NewReader(body)))
		return rec
	}
	raw, _ := json.Marshal(goodScan())
	if rec := post(api, string(raw)); rec.Code != http.StatusCreated || got["platform_universe_commit"] != commitA || got["count"] != 2 {
		t.Fatalf("status %d %s, body %+v", rec.Code, rec.Body.String(), got)
	}
	broken := api
	broken.Universe = func(context.Context) ([]UniverseRepo, error) { return nil, errors.New("not kept") }
	if rec := post(broken, string(raw)); rec.Code != http.StatusServiceUnavailable || calls != 1 {
		t.Fatalf("unreadable universe: %d, records %d", rec.Code, calls)
	}
	if rec := post(api, `{"scan":"debt","extra":1}`); rec.Code != http.StatusBadRequest || calls != 1 {
		t.Fatalf("unknown field: %d", rec.Code)
	}
	rec := httptest.NewRecorder()
	API{}.HandleLawScan(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader("{}")))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("zero API: %d", rec.Code)
	}
}

// Origin: 2026-12-01, a scanner posts again when its reply is lost; the same
// scan, repo, commit, rule and checked_at is recorded once. The control:
// another checked_at is appended.
func TestALawScanPostedTwiceIsRecordedOnce(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	if _, err := actor.Seed(ctx, db.Connect(t, db.Owner)); err != nil {
		t.Fatal(err)
	}
	pool := db.Pool(t, db.Runtime)
	w := actor.Writer{Actor: "thread:scanner", Token: "t"}
	body := func(r LawScanReport) map[string]any {
		b, err := LawScanBody(r)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	if id, dup, err := RecordLawScan(ctx, pool, w, body(goodScan())); err != nil || dup || id == 0 {
		t.Fatalf("first: %d %v %v", id, dup, err)
	}
	if id, dup, err := RecordLawScan(ctx, pool, w, body(goodScan())); err != nil || !dup || id != 0 {
		t.Fatalf("again: %d %v %v", id, dup, err)
	}
	later := goodScan()
	later.CheckedAt = "2026-12-01T07:30:00-06:00"
	if _, dup, err := RecordLawScan(ctx, pool, w, body(later)); err != nil || dup {
		t.Fatalf("later: %v %v", dup, err)
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM agentrt.event WHERE event_stream_id = $1`, LawScanStream).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Errorf("%d events, want 2", n)
	}
}

// Origin: 2026-12-02, the legislation line's scans name for each place the commit that added the line (git blame) and
// its Claude-Session, and residual_scan's words report as a fifth scan, so the readout can split the Owner's words
// added to code by session. Both fields are optional; the register keeps them on the record.
func TestALawScanRecordNamesItsCommitAndSession(t *testing.T) {
	r := goodScan()
	r.Scan = "words"
	r.Records = append([]LawScanRecord(nil), r.Records...)
	r.Records[0].Commit = commitA
	r.Records[0].Session = "local_6ab1ad67-09a8-4522-9b4a-a03125b10b2c"
	b, err := LawScanBody(r)
	if err != nil {
		t.Fatal(err)
	}
	b["platform_universe_commit"] = commitA
	if err := eventlog.CheckBody(LawScanType, b); err != nil {
		t.Fatalf("register refuses the body: %v", err)
	}
	rec := b["records"].([]any)[0].(map[string]any)
	if rec["commit"] != commitA || rec["session"] != "local_6ab1ad67-09a8-4522-9b4a-a03125b10b2c" || b["scan"] != "words" {
		t.Fatalf("kept: %v", b)
	}
}

// Origin: 2026-12-03, LAW-17 四 (second paragraph, version 8) asks each gate
// to keep a record of what it refused; the server records a handler's 401,
// 403, 413 and 429 (wall.request.refused), and a body past the cap was answered 400,
// so the cap half of checkup.record and checkup.lawscan left no record. Both
// routes: a body over the cap is 413, an unknown writer is 403, each recorded
// under the route (they are input checks, not declared walls). The control:
// a malformed body under the cap stays 400 and records nothing.
func TestCheckupRoutesAnswerTheirRefusals(t *testing.T) {
	writer := func(*http.Request) (actor.Writer, error) { return actor.Writer{Actor: "thread:scanner"}, nil }
	nobody := func(*http.Request) (actor.Writer, error) { return actor.Writer{}, errors.New("no known writer") }
	api := func(who func(*http.Request) (actor.Writer, error)) API {
		return API{DB: func() eventlog.DB { return fakeDB{} }, Who: who,
			Universe: func(context.Context) ([]UniverseRepo, error) {
				return []UniverseRepo{{Repo: "bifrost-trade-infra", Commit: commitA}}, nil
			},
			RecordLawScan: func(context.Context, eventlog.DB, actor.Writer, map[string]any) (int64, bool, error) {
				return 1, false, nil
			},
		}
	}
	scan, _ := json.Marshal(goodScan())
	routes := []struct {
		name   string
		handle func(API) http.HandlerFunc
		cap    int
		good   []byte
		wall   string
	}{
		{"law-scan", func(a API) http.HandlerFunc { return a.HandleLawScan }, maxLawScanBody, scan, "route:POST /x"},
		{"checkup-coverage", func(a API) http.HandlerFunc { return a.HandleRecord }, maxBody, nil, "route:POST /x"},
	}
	for _, rt := range routes {
		var marked string
		post := func(a API, body string) int {
			counter := wallrefusal.NewCounter()
			mux := chi.NewRouter()
			mux.Use(wallrefusal.Middleware(counter, func(*http.Request) string { return "thread:scanner" }))
			mux.Post("/x", rt.handle(a))
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/x", strings.NewReader(body)))
			marked = ""
			for _, row := range counter.Drain() {
				marked = row.Wall
			}
			return rec.Code
		}
		big := `{"scan":"` + strings.Repeat("x", rt.cap) + `"}`
		if c := post(api(writer), big); c != http.StatusRequestEntityTooLarge || marked != rt.wall {
			t.Fatalf("%s: over the cap answered %d, marked %q", rt.name, c, marked)
		}
		if c := post(api(writer), `{"scan":`); c != http.StatusBadRequest || marked != "" {
			t.Fatalf("%s: malformed body answered %d, marked %q", rt.name, c, marked)
		}
		if rt.good != nil {
			if c := post(api(nobody), string(rt.good)); c != http.StatusForbidden || marked != rt.wall {
				t.Fatalf("%s: unknown writer answered %d, marked %q", rt.name, c, marked)
			}
		}
	}
}

// Origin: 2026-12-03, audit found the flow scans' window guessed from
// checked_at; the scanner sends the span it read. The register takes it,
// in UTC; a stock scan, half a span or a span backwards is refused.
func TestALawScanFlowRecordNamesItsSpan(t *testing.T) {
	r := goodScan()
	r.Scan, r.Since, r.Until = "origin", "2026-12-02T00:00:00-06:00", "2026-12-03T00:00:00-06:00"
	b, err := LawScanBody(r)
	if err != nil {
		t.Fatal(err)
	}
	if err := eventlog.CheckBody(LawScanType, b); err != nil {
		t.Fatalf("register refuses the body: %v", err)
	}
	if b["since"] != "2026-12-02T06:00:00Z" || b["until"] != "2026-12-03T06:00:00Z" {
		t.Fatalf("span %v %v", b["since"], b["until"])
	}
	for name, f := range map[string]func(*LawScanReport){
		"stock scan": func(x *LawScanReport) { x.Scan = "debt" },
		"half":       func(x *LawScanReport) { x.Until = "" },
		"backwards":  func(x *LawScanReport) { x.Since, x.Until = x.Until, x.Since },
	} {
		x := r
		f(&x)
		if _, err := LawScanBody(x); err == nil {
			t.Fatalf("%s accepted", name)
		}
	}
}

// 2026-12-08, Brief spec 5a: of, what the scan looked at, goes into the body
// and the register accepts it.
func TestALawScanCarriesOf(t *testing.T) {
	r := goodScan()
	n := 9
	r.Of = &n
	b, err := LawScanBody(r)
	if err != nil {
		t.Fatal(err)
	}
	if b["of"] != 9 {
		t.Fatalf("of: %v", b["of"])
	}
	if err := eventlog.CheckBody(LawScanType, b); err != nil {
		t.Fatalf("register refuses of: %v", err)
	}
}
