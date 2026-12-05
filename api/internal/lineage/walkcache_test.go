package lineage

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"
)

// Origin: STG 2026-12-05 14:28 CT, a fresh process sent Gitea about 1,500
// commit-page reads in ten minutes (489 of them page 1 of bifrost-ui's
// branches): every build of every window walked every branch and main again.
// These pin that a walk already held costs no request and that a joined walk
// equals a walk read whole.

// linearHistory is one linear history, newest first: shas[0] is main's head.
// A listing from sha=<a sha of it> starts there; sha=main starts at the head.
type linearHistory struct {
	mu    sync.Mutex
	shas  []string
	at    map[string]time.Time
	reads int
}

func newLinearHistory(n int, now time.Time) *linearHistory {
	h := &linearHistory{at: map[string]time.Time{}}
	for i := 0; i < n; i++ {
		h.add(now.Add(-time.Duration(n-i)*time.Hour), false)
	}
	return h
}

// add puts a new commit at t; on top makes it main's head.
func (h *linearHistory) add(t time.Time, _ bool) string {
	h.mu.Lock()
	defer h.mu.Unlock()
	sha := fmt.Sprintf("%040x", len(h.at)+1)
	h.at[sha] = t
	h.shas = append([]string{sha}, h.shas...)
	return sha
}

func (h *linearHistory) server(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.reads++
		q := r.URL.Query()
		page, _ := strconv.Atoi(q.Get("page"))
		from := 0
		if ref := q.Get("sha"); ref != "main" {
			from = slices.Index(h.shas, ref)
			if from < 0 {
				http.Error(w, "no such ref", http.StatusNotFound)
				return
			}
		}
		var raw []map[string]any
		for i := from + (page-1)*pageLimit; i < from+page*pageLimit && i < len(h.shas); i++ {
			raw = append(raw, map[string]any{
				"sha":    h.shas[i],
				"commit": map[string]any{"message": "m", "committer": map[string]any{"date": h.at[h.shas[i]]}},
			})
		}
		_ = json.NewEncoder(w).Encode(raw)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func (h *linearHistory) readsSince(n int) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.reads - n
}

func shasOf(cs []giteaCommit) []string {
	out := make([]string, len(cs))
	for i, c := range cs {
		out[i] = c.SHA
	}
	return out
}

func TestWalkCacheMainReadsOnlyWhatMoved(t *testing.T) {
	now := time.Date(2026, 12, 5, 20, 0, 0, 0, time.UTC)
	h := newLinearHistory(300, now)
	srv := h.server(t)
	g := &gitea{acc: Access{Base: srv.URL, Org: "o"}, client: srv.Client()}
	c := newWalkCache()
	since := now.Add(-200 * time.Hour)

	first, err := c.main(context.Background(), g, "r", "main", since, mainMaxPages, now)
	if err != nil || len(first) != 200 {
		t.Fatalf("first walk: %d commits, %v", len(first), err)
	}
	// main moves three commits; the next walk reads one page and answers
	// what a walk read whole answers.
	for i := 0; i < 3; i++ {
		h.add(now.Add(time.Duration(i+1)*time.Minute), true)
	}
	later := now.Add(10 * time.Minute)
	before := h.readsSince(0)
	got, err := c.main(context.Background(), g, "r", "main", since, mainMaxPages, later)
	if err != nil {
		t.Fatal(err)
	}
	if n := h.readsSince(before); n != 1 {
		t.Fatalf("a main three commits ahead read %d pages, want 1", n)
	}
	whole, err := g.commits(context.Background(), "r", "main", since, mainMaxPages, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(shasOf(got), shasOf(whole)) {
		t.Fatalf("joined walk %d commits differs from the whole walk's %d", len(got), len(whole))
	}
}

func TestWalkCacheNarrowerWindowReadsOnlyTheHead(t *testing.T) {
	now := time.Date(2026, 12, 5, 20, 0, 0, 0, time.UTC)
	h := newLinearHistory(300, now)
	srv := h.server(t)
	g := &gitea{acc: Access{Base: srv.URL, Org: "o"}, client: srv.Client()}
	c := newWalkCache()
	if _, err := c.main(context.Background(), g, "r", "main", now.Add(-250*time.Hour), mainMaxPages, now); err != nil {
		t.Fatal(err)
	}
	before := h.readsSince(0)
	narrow, err := c.main(context.Background(), g, "r", "main", now.Add(-48*time.Hour), mainMaxPages, now)
	if err != nil {
		t.Fatal(err)
	}
	// main did not move: the walk from its head meets the held head at once.
	if n := h.readsSince(before); n != 1 {
		t.Fatalf("the 2-day window after the 250-hour one read %d pages, want 1 (the head's)", n)
	}
	if len(narrow) != 48 {
		t.Fatalf("2-day window: %d commits, want 48", len(narrow))
	}
	// Positive control: a wider window than the one held is read whole.
	before = h.readsSince(0)
	wide, err := c.main(context.Background(), g, "r", "main", now.Add(-290*time.Hour), mainMaxPages, now)
	if err != nil || len(wide) != 290 {
		t.Fatalf("wider window: %d commits, %v", len(wide), err)
	}
	if n := h.readsSince(before); n < 6 {
		t.Fatalf("a wider window read %d pages; it must read the history again", n)
	}
}

func TestWalkCacheBranchUnmovedCostsNoRequest(t *testing.T) {
	now := time.Date(2026, 12, 5, 20, 0, 0, 0, time.UTC)
	h := newLinearHistory(80, now)
	srv := h.server(t)
	g := &gitea{acc: Access{Base: srv.URL, Org: "o"}, client: srv.Client()}
	c := newWalkCache()
	// The branch's head is the 5th newest commit; main holds from the 8th on.
	head := h.shas[4]
	onMain := map[string]bool{}
	for _, s := range h.shas[7:] {
		onMain[s] = true
	}
	stop := func(sha string) bool { return onMain[sha] }
	since := now.Add(-100 * time.Hour)
	first, err := c.branch(context.Background(), g, "r", "agent/t/a1", head, since, branchMaxPages, stop, now)
	if err != nil || len(first) != 3 {
		t.Fatalf("first branch walk: %v, %v", shasOf(first), err)
	}
	before := h.readsSince(0)
	again, err := c.branch(context.Background(), g, "r", "agent/t/a1", head, since, branchMaxPages, stop, now)
	if err != nil {
		t.Fatal(err)
	}
	if n := h.readsSince(before); n != 0 {
		t.Fatalf("an unmoved branch read %d pages, want 0", n)
	}
	if !slices.Equal(shasOf(again), shasOf(first)) {
		t.Fatalf("held walk %v differs from the first %v", shasOf(again), shasOf(first))
	}
	// main grew over one of the branch's commits: the held walk is cut there.
	onMain[h.shas[6]] = true
	cut, _ := c.branch(context.Background(), g, "r", "agent/t/a1", head, since, branchMaxPages, stop, now)
	if len(cut) != 2 {
		t.Fatalf("after main took a branch commit: %v, want 2 commits", shasOf(cut))
	}
	// Positive control: a head that is not a full sha is read by name each time.
	before = h.readsSince(0)
	_, _ = c.branch(context.Background(), g, "r", "main", "main", since, branchMaxPages, stop, now)
	_, _ = c.branch(context.Background(), g, "r", "main", "main", since, branchMaxPages, stop, now)
	if n := h.readsSince(before); n != 2 {
		t.Fatalf("by-name walks read %d pages, want 2", n)
	}
}

func TestWalkCachePrunesUnused(t *testing.T) {
	c := newWalkCache()
	t0 := time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)
	c.put("a", &walkEntry{}, t0)
	c.put("b", &walkEntry{}, t0.Add(3*time.Hour))
	c.prune(t0.Add(time.Hour))
	if c.get("a", t0) != nil || c.get("b", t0) == nil {
		t.Fatal("prune must drop only the entries unused since before")
	}
}
