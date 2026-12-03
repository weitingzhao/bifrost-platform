package gitread

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// Origin: 2026-12-03, PROD GET /units/scope averaged 3.1 s (p95 9.2 s) at
// about 30 calls an hour (communication line's reading): each call listed the
// commit, its base and their pinned repositories from Gitea again, 18 pages
// for platform, though the base and pins were those of the call before. A
// listing by commit id is read from Gitea once; a branch name is read every
// time, since what it names moves.
func TestACommitsListingIsReadFromGiteaOnce(t *testing.T) {
	t.Parallel()
	const commit = "0123456789abcdef0123456789abcdef01234567"
	var pages atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.URL.Path, "/git/trees/") {
			http.Error(w, "no", http.StatusNotFound)
			return
		}
		pages.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{"sha": commit, "page": 1, "total_count": 1, "truncated": false,
			"tree": []map[string]string{{"path": "a.go", "mode": "100644", "type": "blob", "sha": commit}}})
	}))
	defer srv.Close()
	g := &Trees{Access: func(context.Context) (Access, error) { return Access{Base: srv.URL, Org: "bifrost"}, nil }, Client: srv.Client()}
	for i := 0; i < 3; i++ {
		l, err := g.Listing(context.Background(), "r", commit)
		if err != nil || len(l) != 1 {
			t.Fatalf("%v %v", l, err)
		}
	}
	if pages.Load() != 1 {
		t.Fatalf("a commit's listing read %d times, want 1", pages.Load())
	}
	// Control: a branch name is not kept.
	for i := 0; i < 2; i++ {
		if _, err := g.Listing(context.Background(), "r", "main"); err != nil {
			t.Fatal(err)
		}
	}
	if pages.Load() != 3 {
		t.Fatalf("a branch's listing read %d times in all, want 3", pages.Load())
	}
	// Only the newest keptListings commits are kept.
	for i := 0; i <= keptListings; i++ {
		if _, err := g.Listing(context.Background(), fmt.Sprintf("r%d", i), commit); err != nil {
			t.Fatal(err)
		}
	}
	if _, ok := g.listings["r@"+commit]; ok || len(g.listings) != keptListings {
		t.Fatalf("kept %d listings, the oldest still kept: %v", len(g.listings), ok)
	}
}
