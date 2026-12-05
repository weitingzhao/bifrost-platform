package catalog

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Origin: 2026-12-04, the Console's Crew page waited 26.9 s on
// GET /catalog/workforce: past the one-minute answer the request rebuilt it
// while holding the cache, and each seat's doing read the whole ledger one
// seat after another. An answer past its minute is served at once while one
// rebuild runs behind it; only the first answer ever is waited for.
// Control: the first request does wait for the first build.
func TestWorkforceServesTheOldAnswerWhileItRebuilds(t *testing.T) {
	var mu sync.Mutex
	now := time.Date(2026, 12, 4, 1, 0, 0, 0, time.UTC)
	clock := func() time.Time { mu.Lock(); defer mu.Unlock(); return now }
	s := &Scanner{Kept: memKept{}, Now: clock}
	var builds atomic.Int32
	release := make(chan struct{}, 4)
	in := WorkforceInputs{Edges: func(context.Context) (json.RawMessage, time.Time, error) {
		if builds.Add(1) > 1 {
			<-release
		}
		return nil, time.Time{}, nil
	}}
	rt := NewWorkforceRoute(s, in)
	get := func() Workforce {
		w := httptest.NewRecorder()
		rt.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/workforce", nil))
		var got Workforce
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatalf("%d %s", w.Code, w.Body.String())
		}
		return got
	}
	first := get()
	if builds.Load() != 1 || !first.ReadAt.Equal(now) {
		t.Fatalf("control: the first request waits for the first build: builds=%d read_at=%v", builds.Load(), first.ReadAt)
	}
	mu.Lock()
	now = now.Add(2 * time.Minute)
	mu.Unlock()
	done := make(chan Workforce, 3)
	for i := 0; i < 3; i++ {
		go func() { done <- get() }()
	}
	for i := 0; i < 3; i++ {
		select {
		case got := <-done:
			if !got.ReadAt.Equal(first.ReadAt) {
				t.Errorf("a stale request is answered with the old read, got read_at %v", got.ReadAt)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("a stale request waited for the rebuild")
		}
	}
	release <- struct{}{}
	deadline := time.Now().Add(5 * time.Second)
	for {
		if got := get(); got.ReadAt.After(first.ReadAt) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the rebuild never replaced the old read")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if n := builds.Load(); n != 2 {
		t.Errorf("three stale requests start one rebuild, builds=%d", n)
	}
}

// Origin: 2026-12-04, same incident: each seat's doing read the whole
// ledger, one seat after another. The live seats' doing is asked once, in
// one batch, ended seats left out; a failed read leaves doing null with a
// note. Control: a seat the batch maps reads its doing.
func TestWorkforceAsksTheLedgersOnceForAllSeats(t *testing.T) {
	now := time.Date(2026, 12, 4, 1, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	tree := Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
		return []byte(`seats:
  - {id: a, name: map, title: "Foundation / 地图", charter: a.md, domain_id: foundation, kind: owner, harness: claude, session: local_a}
  - {id: b, charter: b.md, domain_id: foundation, kind: owner, harness: claude, session: local_b}
temporary:
  - {id: gone, domain_id: foundation, kind: temporary, harness: codex, started: 2026-12-01, ended: 2026-12-01}
  - {id: job, domain_id: foundation, kind: temporary, harness: codex, session: c9, invited_by: a, started: 2026-12-04}
`), true, nil
	}}
	s.keepSeats("infra", tree)
	var calls atomic.Int32
	var asked []string
	got := s.Workforce(context.Background(), WorkforceInputs{Doing: func(_ context.Context, lines []string) (map[string]*Doing, error) {
		calls.Add(1)
		asked = lines
		return map[string]*Doing{"a": {ID: "I1"}, "b": nil}, nil
	}, Sessions: func(context.Context) (map[string][]SessionRef, error) {
		return map[string][]SessionRef{"local_a": {{Vendor: "claude", Thread: "e4f9"}}}, nil
	}, Titles: func(context.Context) (map[string]string, error) {
		return map[string]string{"local_a": "1 Foundation", "c9": "codex job"}, nil
	}})
	if calls.Load() != 1 || len(asked) != 3 || asked[0] != "a" || asked[1] != "b" || asked[2] != "job" {
		t.Fatalf("one batch of the live seats: calls=%d asked=%v", calls.Load(), asked)
	}
	byseat := map[string]Member{}
	for _, d := range got.Domains {
		for _, m := range d.Members {
			byseat[m.Seat] = m
		}
	}
	if byseat["a"].Doing == nil || byseat["a"].Doing.ID != "I1" || byseat["b"].Doing != nil {
		t.Errorf("doing a=%+v b=%+v", byseat["a"].Doing, byseat["b"].Doing)
	}
	// Origin: 2026-12-04, UI line's letter: a seat carries its thread's
	// heartbeat title; one whose thread reported none has none.
	if byseat["a"].ThreadTitle != "1 Foundation" || byseat["b"].ThreadTitle != "" {
		t.Errorf("thread_title a=%q b=%q", byseat["a"].ThreadTitle, byseat["b"].ThreadTitle)
	}
	// Origin: 2026-12-04, UI line's letter: a member names its harness
	// sessions, so a page joins it with the thread list without titles.
	if ss := byseat["a"].Sessions; len(ss) != 1 || ss[0].Thread != "e4f9" || byseat["b"].Sessions != nil {
		t.Errorf("sessions a=%+v b=%+v", ss, byseat["b"].Sessions)
	}
	// Origin: 2026-12-04, UI line's letter: a page names a member by the
	// roster's display name first, the thread's title next, then the roster's
	// name and the seat id, and tells a standing seat from a task. Control:
	// b, with no title anywhere, reads its seat id.
	for _, c := range []struct{ seat, name, from, standing string }{
		{"a", "Foundation / 地图", "roster", "department"}, {"b", "b", "seat", "department"}, {"job", "codex job", "thread", "task"}} {
		m := byseat[c.seat]
		if m.DisplayName != c.name || m.DisplayFrom != c.from || m.Standing != c.standing {
			t.Errorf("%s: display %q from %q standing %q", c.seat, m.DisplayName, m.DisplayFrom, m.Standing)
		}
	}
	failed := s.Workforce(context.Background(), WorkforceInputs{Doing: func(context.Context, []string) (map[string]*Doing, error) {
		return nil, context.DeadlineExceeded
	}})
	noted := false
	for _, n := range failed.Notes {
		noted = noted || strings.HasPrefix(n, "the ledgers were not read")
	}
	if !noted {
		t.Errorf("a failed ledger read is noted: %v", failed.Notes)
	}
}

// Origin: 2026-12-04, the first workforce read after the platform PROD
// release of 6d174d50 took 29 s: the ledgers' doing waited on the lineage's
// cold build through the ledger's evidence. The ledgers and the edges are
// waited for at most InputWait; a late one reads null with a note and the
// rest of the answer is not held. Control: an input that answers in time is
// kept.
func TestWorkforceDoesNotWaitForALateInput(t *testing.T) {
	s := &Scanner{Kept: memKept{}, Now: time.Now, InputWait: 50 * time.Millisecond}
	release := make(chan struct{})
	defer close(release)
	start := time.Now()
	got := s.Workforce(context.Background(), WorkforceInputs{
		Doing: func(context.Context, []string) (map[string]*Doing, error) { <-release; return nil, nil },
		Edges: func(context.Context) (json.RawMessage, time.Time, error) {
			return json.RawMessage(`{"readings":[]}`), time.Now(), nil
		},
	})
	if d := time.Since(start); d > 2*time.Second {
		t.Fatalf("the answer waited %s for a late input", d)
	}
	noted := false
	for _, n := range got.Notes {
		noted = noted || strings.HasPrefix(n, "the ledgers were not read within")
	}
	if !noted {
		t.Errorf("a late ledger read is noted: %v", got.Notes)
	}
	if got.Edges == nil || got.EdgesReadAt == nil {
		t.Errorf("control: edges in time are kept: %s", got.Edges)
	}
}

// Origin: 2026-12-04, UI line's letter: Crew's Lead view could hang members
// only by invited_by, so the coordinator showed one member; the roster now
// writes reports_to. A member reports to the roster's reports_to, else its
// works_for, else a side session's opener; the top reports to owner, the
// Owner's own word for no seat; a line naming nobody in the read,
// or on a loop, is cut with a note. Control: a member on a chain into a
// loop keeps its own line.
func TestReportsToFollowsTheRosterThenWorksForThenOpener(t *testing.T) {
	out := Workforce{Domains: []DomainWorkforce{{Members: []Member{
		{Seat: "lead"}, {Seat: "a"}, {Seat: "t", Kind: "temporary"}, {Seat: "local_s", Kind: "side", InvitedBy: "a"},
		{Seat: "x"}, {Seat: "y"}, {Seat: "c"}, {Seat: "ghost-fan"}, {Seat: "top"},
	}}}}
	extra := map[string]rosterExtra{
		"a": {ReportsTo: "lead"}, "t": {WorksFor: "a"},
		"x": {ReportsTo: "y"}, "y": {ReportsTo: "x"}, "c": {ReportsTo: "x"},
		"ghost-fan": {ReportsTo: "nobody"}, "top": {ReportsTo: "owner"},
	}
	reportsTo(&out, extra)
	got := map[string][2]string{}
	for _, m := range out.Domains[0].Members {
		got[m.Seat] = [2]string{m.ReportsTo, m.ReportsToFrom}
	}
	want := map[string][2]string{"lead": {}, "a": {"lead", "roster"}, "t": {"a", "works_for"}, "local_s": {"a", "opener"},
		"x": {}, "y": {}, "c": {"x", "roster"}, "ghost-fan": {}, "top": {"owner", "roster"}}
	for k, w := range want {
		if got[k] != w {
			t.Errorf("%s: got %v want %v", k, got[k], w)
		}
	}
	if n := len(out.Notes); n != 1 || !strings.Contains(out.Notes[0], "1 lines name no member of this read, 2 are on a loop") {
		t.Errorf("notes %v", out.Notes)
	}
}

// Origin: 2026-12-04, after an STG start the Crew page read "whether 19
// people are awake could not be read" for up to a minute: the first build ran
// while the lineage built cold and the mailbox was not connected, and that
// answer was kept for the full minute. An answer with a source not read is
// rebuilt by the next request past workforcePartialTTL.
// Control: an answer with every source read is kept for the full minute.
func TestWorkforceRebuildsAPartialAnswerSooner(t *testing.T) {
	for _, tc := range []struct {
		name    string
		read    bool
		rebuild bool
	}{{"partial", false, true}, {"control: every source read", true, false}} {
		t.Run(tc.name, func(t *testing.T) {
			var mu sync.Mutex
			now := time.Date(2026, 12, 4, 1, 0, 0, 0, time.UTC)
			clock := func() time.Time { mu.Lock(); defer mu.Unlock(); return now }
			s := &Scanner{Kept: memKept{}, Now: clock}
			ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
			_ = s.kept().Write(keptIndex, ix)
			s.keepSeats("infra", Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
				return []byte("seats:\n  - {id: a, charter: a.md, domain_id: foundation, kind: owner, harness: claude, session: local_a}\n"), true, nil
			}})
			var builds atomic.Int32
			in := WorkforceInputs{Signs: func(_ context.Context, threads []string) (map[string]ThreadSigns, error) {
				builds.Add(1)
				out := map[string]ThreadSigns{}
				for _, th := range threads {
					out[th] = ThreadSigns{BeatsRead: tc.read, MailRead: tc.read, CommitsRead: tc.read}
				}
				return out, nil
			}}
			rt := NewWorkforceRoute(s, in)
			get := func() {
				w := httptest.NewRecorder()
				rt.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/workforce", nil))
			}
			get()
			if builds.Load() != 1 {
				t.Fatalf("the first request builds once, builds=%d", builds.Load())
			}
			mu.Lock()
			now = now.Add(workforcePartialTTL + time.Second)
			mu.Unlock()
			get()
			deadline := time.Now().Add(2 * time.Second)
			for tc.rebuild && builds.Load() < 2 && time.Now().Before(deadline) {
				time.Sleep(5 * time.Millisecond)
			}
			if !tc.rebuild {
				time.Sleep(50 * time.Millisecond)
			}
			if got := builds.Load() == 2; got != tc.rebuild {
				t.Errorf("rebuilt=%v, want %v", got, tc.rebuild)
			}
		})
	}
}

// Origin: 2026-12-04, measured on STG after 210bc5649: the partial answer
// healed only at the page's next poll (a minute), since only a request
// rebuilt it. A partial answer now schedules its own rebuilds, a bounded
// number of them. Control: a full answer schedules none.
func TestWorkforcePartialAnswerRebuildsOnItsOwn(t *testing.T) {
	for _, tc := range []struct {
		name string
		read bool
		want int32
	}{{"partial", false, 1 + workforcePartialRetries}, {"control: every source read", true, 1}} {
		t.Run(tc.name, func(t *testing.T) {
			s := &Scanner{Kept: memKept{}, Now: time.Now}
			ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
			_ = s.kept().Write(keptIndex, ix)
			s.keepSeats("infra", Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
				return []byte("seats:\n  - {id: a, charter: a.md, domain_id: foundation, kind: owner, harness: claude, session: local_a}\n"), true, nil
			}})
			var builds atomic.Int32
			in := WorkforceInputs{Signs: func(_ context.Context, threads []string) (map[string]ThreadSigns, error) {
				builds.Add(1)
				out := map[string]ThreadSigns{}
				for _, th := range threads {
					out[th] = ThreadSigns{BeatsRead: tc.read, MailRead: tc.read, CommitsRead: tc.read}
				}
				return out, nil
			}}
			rt := NewWorkforceRoute(s, in)
			rt.cache.retry = 5 * time.Millisecond
			rt.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/catalog/workforce", nil))
			deadline := time.Now().Add(2 * time.Second)
			for builds.Load() < tc.want && time.Now().Before(deadline) {
				time.Sleep(5 * time.Millisecond)
			}
			time.Sleep(60 * time.Millisecond)
			if got := builds.Load(); got != tc.want {
				t.Errorf("builds=%d, want %d", got, tc.want)
			}
		})
	}
}

// Origin: 2026-12-04, read on PROD after dedaa27fa: the vacant seat
// 2-lineage (no session) read source_unreadable on all three sources and
// kept every answer partial, so the answer never lived past ten seconds.
// A seat with no thread has nothing to read: no_signal, and the answer stays
// whole. Control: a seat with a thread whose signs were not read still makes
// the answer partial.
func TestWorkforceSeatWithNoThreadIsNoSignalNotPartial(t *testing.T) {
	for _, tc := range []struct {
		name    string
		seatB   string
		reason  string
		partial bool
	}{
		{"vacant seat", "  - {id: b, charter: b.md, domain_id: foundation, kind: owner, harness: claude}\n", "no_signal", false},
		{"control: thread not read", "  - {id: b, charter: b.md, domain_id: foundation, kind: owner, harness: claude, session: local_b}\n", "source_unreadable", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := &Scanner{Kept: memKept{}, Now: time.Now}
			ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
			_ = s.kept().Write(keptIndex, ix)
			s.keepSeats("infra", Tree{Commit: "c1", Files: []string{"c/seats.yaml"}, Read: func(string) ([]byte, bool, error) {
				return []byte("seats:\n  - {id: a, charter: a.md, domain_id: foundation, kind: owner, harness: claude, session: local_a}\n" + tc.seatB), true, nil
			}})
			in := WorkforceInputs{Signs: func(_ context.Context, threads []string) (map[string]ThreadSigns, error) {
				// Only local_a is read; any other thread is missing from the answer.
				return map[string]ThreadSigns{"thread:local_a": {BeatsRead: true, MailRead: true, CommitsRead: true}}, nil
			}}
			out := s.Workforce(context.Background(), in)
			var b *Member
			for _, d := range out.Domains {
				for i := range d.Members {
					if d.Members[i].Seat == "b" {
						b = &d.Members[i]
					}
				}
			}
			if b == nil {
				t.Fatal("seat b not listed")
			}
			if b.Awake.Value != "unknown" || b.Awake.Reason == nil || *b.Awake.Reason != tc.reason {
				t.Errorf("awake=%+v, want unknown/%s", b.Awake, tc.reason)
			}
			if out.partial != tc.partial {
				t.Errorf("partial=%v, want %v", out.partial, tc.partial)
			}
		})
	}
}

// Origin: 2026-12-05, a line's plan page opened after a PROD rollout waited
// 4.98 s on GET /catalog/workforce: the first request after a start built
// the cold answer itself and waited inputWait for the ledgers. Warm builds it
// in the background, so the first page finds it in memory.
// Control: a route already built by a request is not built again by Warm.
func TestWorkforceWarmBuildsBeforeTheFirstRequest(t *testing.T) {
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC) }}
	var builds atomic.Int32
	in := WorkforceInputs{Edges: func(context.Context) (json.RawMessage, time.Time, error) {
		builds.Add(1)
		return nil, time.Time{}, nil
	}}
	rt := NewWorkforceRoute(s, in)
	rt.Warm(time.Millisecond)
	deadline := time.Now().Add(5 * time.Second)
	for {
		rt.cache.mu.Lock()
		have := rt.cache.have
		rt.cache.mu.Unlock()
		if have {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("Warm never built the answer")
		}
		time.Sleep(5 * time.Millisecond)
	}
	w := httptest.NewRecorder()
	rt.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/workforce", nil))
	if w.Code != 200 || builds.Load() != 1 {
		t.Fatalf("the first request is served from the warm build: code=%d builds=%d", w.Code, builds.Load())
	}

	ctl := NewWorkforceRoute(s, in)
	ctl.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/catalog/workforce", nil))
	ctl.Warm(time.Millisecond)
	time.Sleep(50 * time.Millisecond)
	if n := builds.Load(); n != 2 {
		t.Errorf("control: Warm after a request's build builds nothing, builds=%d", n)
	}
}
