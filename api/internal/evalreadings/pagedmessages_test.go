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
	if PagedMessages(read, nil, nil) == nil {
		t.Fatalf("no pages: the reader given")
	}
}

// Origin: 2026-12-05 11:15 CT, after the pages a fresh process still read
// 1577 commits alone, 1093 of them a ready/ branch's commit before its
// rebase whose landing run names one Change-Id. Such a commit is answered by
// its copy on main; one whose landing names none, several, or a Change-Id not
// on main is read alone.
func TestALandedReadyCommitIsAnsweredByItsCopyOnMain(t *testing.T) {
	id := func(n int) string { return fmt.Sprintf("I%040x", n) }
	page := func(_ context.Context, repo string, n int) ([]byte, error) {
		if n > 1 {
			return []byte("[]"), nil
		}
		return json.Marshal([]map[string]any{
			{"sha": "main1", "commit": map[string]any{"message": "a\n\nChange-Id: " + id(1) + "\nClaude-Session: local_a"}},
			{"sha": "main2", "commit": map[string]any{"message": "b\n\nChange-Id: " + id(9) + "\nChange-Id: " + id(2)}},
		})
	}
	reads := []string{}
	read := func(_ context.Context, repo, sha string) (string, bool, error) {
		reads = append(reads, sha)
		return "alone", true, nil
	}
	landed := func(_ context.Context, repo, sha string) string {
		return map[string]string{"ready1": id(1), "ready2": id(2), "ready3": id(3)}[sha]
	}
	m := PagedMessages(read, page, landed)
	ctx := context.Background()
	_, _, _ = m(ctx, "r", "main1") // fills the history
	if msg, ok, _ := m(ctx, "r", "ready1"); !ok || parseTrailers(msg).Session != "local_a" {
		t.Fatalf("landed ready commit: %q", msg)
	}
	if msg, _, _ := m(ctx, "r", "ready2"); parseTrailers(msg).ChangeID != id(2) {
		t.Fatalf("a message's last Change-Id names it: %q", msg)
	}
	for _, sha := range []string{"ready3", "ready4"} {
		if msg, _, _ := m(ctx, "r", sha); msg != "alone" {
			t.Fatalf("%s: %q", sha, msg)
		}
	}
	if fmt.Sprint(reads) != "[ready3 ready4]" {
		t.Fatalf("read alone: %v", reads)
	}
}

// A commit's landing runs name its Change-Id only when they name one and agree.
func TestLandedIDIsOneAgreedChangeID(t *testing.T) {
	a, b := fmt.Sprintf("I%040x", 1), fmt.Sprintf("I%040x", 2)
	k := [2]string{"r", "s"}
	for _, c := range []struct {
		seen map[[2]string]string
		ids  string
		want string
	}{
		{map[[2]string]string{}, a, a},
		{map[[2]string]string{}, a + "," + b, ""},
		{map[[2]string]string{}, a + ", " + a, a},
		{map[[2]string]string{}, "", ""},
		{map[[2]string]string{}, "Ixyz", ""},
		{map[[2]string]string{k: a}, a, a},
		{map[[2]string]string{k: b}, a, ""},
		{map[[2]string]string{k: ""}, a, ""},
	} {
		if got := landedID(c.seen, k, c.ids); got != c.want {
			t.Fatalf("%v %q: %q, want %q", c.seen, c.ids, got, c.want)
		}
	}
}

// Origin: 2026-12-05 12:00 CT, after e4a2a77c a fresh STG process still read
// 237 landed commits alone: the ledger keeps a landing run's snapshot while it
// runs (no change_ids) beside its finished one, and the empty one made the
// commit read as naming none. Positive control: two finished runs that name
// different Change-Ids still name none.
func TestARunningSnapshotDoesNotHideALandedChangeID(t *testing.T) {
	a, b := fmt.Sprintf("I%040x", 1), fmt.Sprintf("I%040x", 2)
	got := landingIDs([][]string{
		{"r", "s1", ""}, {"r", "s1", a}, {"r", "s1", " "},
		{"r", "s2", a}, {"r", "s2", b},
		{"", "s3", a}, {"r", "", a},
	})
	if got[[2]string{"r", "s1"}] != a || got[[2]string{"r", "s2"}] != "" || len(got) != 2 {
		t.Fatalf("landingIDs = %v", got)
	}
}
