package evalreadings

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"
)

type fakeMain struct {
	shas  []string // newest first
	pages []int
	fail  int // a page number that fails once
}

func (f *fakeMain) page(_ context.Context, repo string, n int) ([]byte, error) {
	f.pages = append(f.pages, n)
	if n == f.fail {
		f.fail = 0
		return nil, fmt.Errorf("gitea: timeout")
	}
	out := []map[string]any{}
	for i := (n - 1) * pagedLimit; i < n*pagedLimit && i < len(f.shas); i++ {
		out = append(out, map[string]any{"sha": f.shas[i], "commit": map[string]any{"message": "msg " + f.shas[i]}})
	}
	return json.Marshal(out)
}

func mainOf(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("%040x", 1000+i)
	}
	return out
}

// Origin: incident 2026-12-05 09:00 CT, a fresh process read thousands of
// commit messages one at a time and held Gitea near 3 cores; then at 10:35
// CT walks cut off by a readout's budget began again from page 1 every
// minute. Messages of commits on main come from pages of 50 read in batches
// that resume where they stopped; while the history is being read a miss is
// not read alone; after it, a commit off main is; a later miss reads from
// main's head only to a commit read before.
func TestMessagesComeFromMainsPagesInBatchesThatResume(t *testing.T) {
	f := &fakeMain{shas: mainOf(1200), fail: 7} // 24 pages
	reads := 0
	read := func(_ context.Context, repo, sha string) (string, bool, error) {
		reads++
		return "alone " + sha, true, nil
	}
	p := &pagedMessages{page: f.page, read: read, repo: map[string]*pagedRepo{}}
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // a walk does not end with the asker's request
	old := f.shas[1100]
	if _, _, err := p.message(ctx, "bifrost-platform", old); err != errHistoryFilling {
		t.Fatalf("first miss during the fill: %v", err)
	}
	if len(f.pages) != 7 || reads != 0 {
		t.Fatalf("first batch stops at the failed page 7: %v, %d single reads", f.pages, reads)
	}
	for i := 0; i < 5; i++ {
		p.repo["bifrost-platform"].walked = time.Now().Add(-pagedFillEvery)
		_, _, _ = p.message(context.Background(), "bifrost-platform", old)
	}
	r := p.repo["bifrost-platform"]
	if r.deep != 0 || len(r.msgs) != 1200 {
		t.Fatalf("backfill: deep %d, %d messages", r.deep, len(r.msgs))
	}
	if msg, ok, err := p.message(context.Background(), "bifrost-platform", old); !ok || err != nil || msg != "msg "+old {
		t.Fatalf("old commit after the fill: %q %v %v", msg, ok, err)
	}
	if reads != 0 {
		t.Fatalf("single reads during the fill: %d", reads)
	}
	// Off main: read alone, no walk within a minute.
	n := len(f.pages)
	if msg, _, _ := p.message(context.Background(), "bifrost-platform", "ffff"); msg != "alone ffff" || reads != 1 || len(f.pages) != n {
		t.Fatalf("off-main commit: %q, %d reads, pages %v", msg, reads, f.pages[n:])
	}
	// Two land; a minute later a miss reads one page from the head.
	f.shas = append([]string{fmt.Sprintf("%040x", 9001), fmt.Sprintf("%040x", 9000)}, f.shas...)
	r.walked = time.Now().Add(-2 * pagedRewalk)
	if msg, ok, _ := p.message(context.Background(), "bifrost-platform", f.shas[0]); !ok || msg != "msg "+f.shas[0] || len(f.pages) != n+1 {
		t.Fatalf("a new commit: %q, pages %v", msg, f.pages[n:])
	}
	if PagedMessages(read, nil) == nil {
		t.Fatalf("no pages: the reader given")
	}
}
