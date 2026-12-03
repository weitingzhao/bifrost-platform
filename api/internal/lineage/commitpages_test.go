package lineage

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// TD-617 (2026-12-03): a cold 90-day build spent 20.7 s of 21.4 s reading
// commit pages one by one. These tests pin that the batched walk returns what
// the page-by-page walk returned and does not read far past where it stops.

type pagedCommits struct {
	mu     sync.Mutex
	total  int
	now    time.Time
	fail   int // page answered with 500, 0 = none
	served map[int]int
}

func (p *pagedCommits) server(t *testing.T) *httptest.Server {
	t.Helper()
	p.served = map[int]int{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		p.mu.Lock()
		p.served[page]++
		p.mu.Unlock()
		if page == p.fail {
			http.Error(w, "boom", http.StatusInternalServerError)
			return
		}
		var raw []map[string]any
		for i := (page - 1) * pageLimit; i < page*pageLimit && i < p.total; i++ {
			raw = append(raw, map[string]any{
				"sha":    fmt.Sprintf("c%04d", i),
				"commit": map[string]any{"message": "m", "committer": map[string]any{"date": p.now.Add(-time.Duration(i) * time.Hour)}},
			})
		}
		_ = json.NewEncoder(w).Encode(raw)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func walk(t *testing.T, p *pagedCommits, since time.Time, maxPages int, stop func(string) bool) ([]giteaCommit, error) {
	t.Helper()
	srv := p.server(t)
	g := &gitea{acc: Access{Base: srv.URL, Org: "o"}, client: srv.Client()}
	return g.commits(context.Background(), "r", "main", since, maxPages, stop)
}

func TestCommitsBatchedWalkStopsAtSince(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	p := &pagedCommits{total: 400, now: now}
	got, err := walk(t, p, now.Add(-129*time.Hour-time.Minute), 40, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 130 {
		t.Fatalf("got %d commits, want 130", len(got))
	}
	for i, c := range got {
		if c.SHA != fmt.Sprintf("c%04d", i) {
			t.Fatalf("commit %d is %s: order lost", i, c.SHA)
		}
	}
	// pages 1–3 hold the walk; page 1 alone, then 2–5 together: 5 at most
	if len(p.served) > 5 {
		t.Fatalf("read %d pages for a 3-page walk", len(p.served))
	}
	for page, n := range p.served {
		if n != 1 {
			t.Fatalf("page %d read %d times", page, n)
		}
	}
}

func TestCommitsFirstPageAloneForShortWalks(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	p := &pagedCommits{total: 400, now: now}
	got, err := walk(t, p, now.Add(-1000*time.Hour), 4, func(sha string) bool { return sha == "c0007" })
	if err != nil || len(got) != 7 {
		t.Fatalf("got %d, %v; want 7 commits", len(got), err)
	}
	if len(p.served) != 1 {
		t.Fatalf("a walk that ends on page 1 read %d pages", len(p.served))
	}
}

func TestCommitsBatchedWalkHonoursMaxPages(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	p := &pagedCommits{total: 1000, now: now}
	got, err := walk(t, p, now.Add(-10000*time.Hour), 6, nil)
	if err != nil || len(got) != 6*pageLimit {
		t.Fatalf("got %d, %v; want %d", len(got), err, 6*pageLimit)
	}
	if _, ok := p.served[7]; ok {
		t.Fatal("read past maxPages")
	}
}

func TestCommitsBatchedWalkReportsAFailedPage(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	p := &pagedCommits{total: 400, now: now, fail: 3}
	got, err := walk(t, p, now.Add(-10000*time.Hour), 40, nil)
	if err == nil {
		t.Fatal("a failed page was not reported")
	}
	if len(got) != 2*pageLimit {
		t.Fatalf("kept %d commits before the failed page, want %d", len(got), 2*pageLimit)
	}
}

// TD-617 (2026-12-03): the batched walk did not shorten STG's cold build
// (90 days 24.1 s, 2 days 30.9 s), so the build log names the slowest repo
// scans with their request count; this pins that the count is kept.
func TestGiteaStatsCountRequests(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	p := &pagedCommits{total: 120, now: now}
	srv := p.server(t)
	st := &giteaStats{}
	g := &gitea{acc: Access{Base: srv.URL, Org: "o"}, client: srv.Client(), stats: st}
	if _, err := g.commits(context.Background(), "r", "main", now.Add(-10000*time.Hour), 40, nil); err != nil {
		t.Fatal(err)
	}
	// page 1 alone, then 2–5 together
	if got := st.n.Load(); got != 5 {
		t.Fatalf("counted %d requests, want 5", got)
	}
	if st.max.Load() <= 0 || st.total.Load() < st.max.Load() {
		t.Fatalf("times not kept: total %d max %d", st.total.Load(), st.max.Load())
	}
	s := slowestScans([]repoScan{{repo: "a", took: time.Second, stats: st}, {repo: "b", took: 2 * time.Second, stats: st}, {repo: "c"}}, 3)
	if !strings.HasPrefix(s, "b:2000ms/5req/") || !strings.Contains(s, ",a:1000ms/5req/") {
		t.Fatalf("slowest = %q", s)
	}
}
