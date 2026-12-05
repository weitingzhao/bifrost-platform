package evalreadings

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"
)

// Origin: incident 2026-12-05 09:00 CT, a fresh process read thousands of
// commit messages one at a time and held Gitea near 3 cores. Messages of
// commits on main come from pages of 50; a commit the pages do not hold is
// read alone; a later miss walks from main's head only to the commit the
// last walk began at. Control: with no pages the reader is the one given.
func TestMessagesComeFromMainsPagesAndOnlyTheRestOneByOne(t *testing.T) {
	main := make([]string, 120) // newest first
	for i := range main {
		main[i] = fmt.Sprintf("%040x", 1000+i)
	}
	pages := 0
	page := func(_ context.Context, repo string, n int) ([]byte, error) {
		pages++
		if repo != "bifrost-platform" {
			return nil, errors.New("no such repo")
		}
		var out []map[string]any
		for i := (n - 1) * pagedLimit; i < n*pagedLimit && i < len(main); i++ {
			out = append(out, map[string]any{"sha": main[i], "commit": map[string]any{"message": "msg " + main[i]}})
		}
		return json.Marshal(out)
	}
	reads := 0
	read := func(_ context.Context, repo, sha string) (string, bool, error) {
		reads++
		return "alone " + sha, true, nil
	}
	p := &pagedMessages{page: page, read: read, repo: map[string]*pagedRepo{}}
	m := p.message
	ctx := context.Background()
	if msg, ok, err := m(ctx, "bifrost-platform", main[110]); err != nil || !ok || msg != "msg "+main[110] {
		t.Fatalf("an old main commit: %q %v %v", msg, ok, err)
	}
	if pages != 4 || reads != 0 {
		t.Fatalf("first walk: %d pages, %d single reads", pages, reads)
	}
	for _, sha := range main {
		if _, ok, _ := m(ctx, "bifrost-platform", sha); !ok {
			t.Fatalf("%s not answered", sha)
		}
	}
	if pages != 4 || reads != 0 {
		t.Fatalf("answered from the walk: %d pages, %d single reads", pages, reads)
	}
	// A ready/ commit not on main: read alone, no new walk within a minute.
	if msg, _, _ := m(ctx, "bifrost-platform", "ffff"); msg != "alone ffff" || reads != 1 || pages != 4 {
		t.Fatalf("off-main commit: %q, %d reads, %d pages", msg, reads, pages)
	}
	// Two commits land; a minute later a miss walks one page from the head.
	main = append([]string{fmt.Sprintf("%040x", 9001), fmt.Sprintf("%040x", 9000)}, main...)
	p.repo["bifrost-platform"].walked = time.Now().Add(-2 * pagedRewalk)
	if msg, ok, _ := m(ctx, "bifrost-platform", main[0]); !ok || msg != "msg "+main[0] || pages != 5 {
		t.Fatalf("a new commit: %q, %d pages", msg, pages)
	}
	if PagedMessages(read, nil) == nil {
		t.Fatalf("no pages: the reader given")
	}
}
