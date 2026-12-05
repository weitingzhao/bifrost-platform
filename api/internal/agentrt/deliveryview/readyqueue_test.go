package deliveryview

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

// 决定 2026-12-01：系统看得见合入和发布这条路. The Change-Id is read as the
// landing reads it (change_id of pipeline-land.yaml): a line of the last
// paragraph, a paragraph of trailers only; the same words in the body, or a
// trailer block split from the Change-Id by a blank line, are not it.
func TestChangeIDReadsTheTrailerBlockOnly(t *testing.T) {
	for _, c := range []struct{ msg, want string }{
		{"title\n\nbody\n\nClaude-Session: x\nChange-Id: Iabc\nWork: W-1\n", "Iabc"},
		{"title\n\nChange-Id: Ifirst\nChange-Id: Ilast", "Ilast"},
		{"title\n\nChange-Id: Iabc\n(cherry picked from commit 0123)", "Iabc"},
		{"title\n\nChange-Id: Iabc in the body text\n\nWork: W-1", ""},
		{"title\n\nChange-Id: Iabc\n\nCo-Authored-By: someone", ""},
		{"title\nChange-Id: Iabc", ""},
		{"title\n\nsome words\nChange-Id: Iabc", ""},
		{"", ""},
	} {
		if got := ChangeID(c.msg); got != c.want {
			t.Errorf("ChangeID(%q) = %q, want %q", c.msg, got, c.want)
		}
	}
}

func commitWithID(sha, id string) GiteaCommit {
	msg := "change " + sha
	if id != "" {
		msg += "\n\nChange-Id: " + id
	}
	return GiteaCommit{SHA: sha, Message: msg}
}

// 决定 2026-12-01：系统看得见合入和发布这条路. main has a branch's change when
// the branch has nothing main lacks, or every commit it has that main lacks
// carries a Change-Id main gained since: the rule the landing's prune of
// superseded ready/ branches applies. A commit with no Change-Id is a change
// main does not have.
func TestOnMainOfByAncestryAndChangeID(t *testing.T) {
	since := []GiteaCommit{commitWithID("m2", "I2"), commitWithID("m1", "I1"), commitWithID("m0", "")}
	cases := []struct {
		name     string
		ahead    []GiteaCommit
		on       bool
		by       string
		mainSeen []GiteaCommit
	}{
		{"ancestor", nil, true, "ancestor", nil},
		{"every id on main", []GiteaCommit{commitWithID("b2", "I2"), commitWithID("b1", "I1")}, true, "change_id", since},
		{"one id missing", []GiteaCommit{commitWithID("b2", "I2"), commitWithID("b3", "I3")}, false, "", since},
		{"a commit with no id", []GiteaCommit{commitWithID("b2", "I2"), commitWithID("b0", "")}, false, "", since},
	}
	for _, c := range cases {
		on, by := OnMainOf(c.ahead, c.mainSeen)
		if on != c.on || by != c.by {
			t.Errorf("%s: %v %q", c.name, on, by)
		}
	}
}

// 决定 2026-12-01：系统看得见合入和发布这条路. Each state of a ready/ branch,
// and which one wins when several hold: main has it, a landing under way, a
// refused landing (with its refusal id and text), CI under way, CI red, CI
// green, a recorded landing, nothing. What was not read is said, not
// guessed.
func TestFoldReadyBranchStatesInOrder(t *testing.T) {
	head := "h"
	t0 := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	branch := GiteaBranch{Name: "ready/x", Head: GiteaCommit{SHA: head, Message: "fix it\n\nChange-Id: Ix", Committed: t0.Add(-time.Hour)}}
	landLive := LiveRun{Name: "land-1", Pipeline: LandPipeline, Running: true, Params: map[string]string{"branch": "refs/heads/ready/x", "revision": head}, Created: t0.Add(2 * time.Minute)}
	ciLive := LiveRun{Name: "ci-1", Pipeline: "bifrost-ci-p", Running: true, Params: map[string]string{"revision": head}, Created: t0.Add(time.Minute)}
	refused := Run{Run: "land-0", Pipeline: LandPipeline, Revision: head, Outcome: "refused", RefusalID: "no-change-id", Refusal: "refused: no Change-Id", CreatedAt: t0, CompletedAt: t0.Add(5 * time.Minute)}
	ciRed := Run{Run: "ci-0", Kind: "ci", Revision: head, Result: "Failed", CreatedAt: t0, CompletedAt: t0.Add(4 * time.Minute)}
	ciGreen := Run{Run: "ci-2", Kind: "ci", Revision: head, Result: "Succeeded", CreatedAt: t0, CompletedAt: t0.Add(6 * time.Minute)}
	landed := Run{Run: "land-2", Pipeline: LandPipeline, Revision: head, Outcome: "landed", LandedCommit: head, Result: "Succeeded", CreatedAt: t0, CompletedAt: t0.Add(7 * time.Minute)}
	base := func() ReadyIn {
		return ReadyIn{Branch: branch, Ahead: []GiteaCommit{branch.Head}, AheadRead: true, RunsRead: true, LiveRead: true, CIPipeline: "bifrost-ci-p"}
	}
	cases := []struct {
		name  string
		edit  func(*ReadyIn)
		state string
		run   string
	}{
		{"on main by change id", func(in *ReadyIn) {
			in.MainSince = []GiteaCommit{commitWithID("m", "Ix")}
			in.Live = []LiveRun{landLive}
		}, ReadyOnMain, ""},
		{"landing under way beats a refusal", func(in *ReadyIn) { in.Live, in.Runs = []LiveRun{landLive, ciLive}, []Run{refused} }, ReadyLanding, "land-1"},
		{"landing named by branch only", func(in *ReadyIn) {
			l := landLive
			l.Params = map[string]string{"branch": "refs/heads/ready/x", "revision": "other"}
			in.Live = []LiveRun{l}
		}, ReadyLanding, "land-1"},
		{"refused beats CI under way", func(in *ReadyIn) { in.Live, in.Runs = []LiveRun{ciLive}, []Run{refused, ciGreen} }, ReadyRefused, "land-0"},
		{"CI under way", func(in *ReadyIn) { in.Live, in.Runs = []LiveRun{ciLive}, []Run{ciRed} }, ReadyCIRunning, "ci-1"},
		{"CI of another pipeline is not this repository's", func(in *ReadyIn) {
			c := ciLive
			c.Pipeline = "bifrost-ci-other"
			in.Live = []LiveRun{c}
		}, ReadyNoRun, ""},
		{"newest CI red", func(in *ReadyIn) {
			g := ciGreen
			g.CompletedAt = t0.Add(time.Minute)
			in.Runs = []Run{g, ciRed}
		}, ReadyCIRed, "ci-0"},
		{"newest CI green", func(in *ReadyIn) { in.Runs = []Run{ciRed, ciGreen} }, ReadyCIGreen, "ci-2"},
		{"landed, main not read", func(in *ReadyIn) {
			in.AheadRead, in.MainReason = false, "gitea down"
			in.Runs = []Run{ciGreen, landed}
		}, ReadyLanded, "land-2"},
		{"a run of another commit is not this head's", func(in *ReadyIn) {
			r := ciGreen
			r.Revision = "other"
			in.Runs = []Run{r}
		}, ReadyNoRun, ""},
		{"nothing", func(*ReadyIn) {}, ReadyNoRun, ""},
	}
	for _, c := range cases {
		in := base()
		c.edit(&in)
		got := FoldReadyBranch(in)
		if got.State != c.state || got.Run != c.run {
			t.Errorf("%s: state %q run %q", c.name, got.State, got.Run)
		}
	}

	in := base()
	in.Live, in.Runs = []LiveRun{ciLive}, []Run{refused}
	got := FoldReadyBranch(in)
	if got.RefusalID != "no-change-id" || got.Refusal != "refused: no Change-Id" || got.ChangeID != "Ix" || got.Title != "fix it" ||
		got.Ahead != 1 || !got.MainRead || got.OnMain || got.Reason != "" || !got.CommittedAt.Equal(t0.Add(-time.Hour)) {
		t.Errorf("refused fields %+v", got)
	}
	// The push is the first run of the head: the recorded one when it is
	// older than the runs under way.
	if !got.PushedAt.Equal(t0) || got.PushedAtSource != "pipeline_seen" {
		t.Errorf("pushed %v %s", got.PushedAt, got.PushedAtSource)
	}
	in.Runs = nil
	if got = FoldReadyBranch(in); !got.PushedAt.Equal(t0.Add(time.Minute)) || got.PushedAtSource != "cluster" {
		t.Errorf("pushed from the cluster %v %s", got.PushedAt, got.PushedAtSource)
	}

	in = base()
	in.AheadRead, in.MainReason, in.RunsRead, in.RunsReason, in.LiveRead, in.LiveReason = false, "m", false, "r", false, "l"
	got = FoldReadyBranch(in)
	if got.State != ReadyNoRun || got.MainRead || !strings.Contains(got.Reason, "main has the change was not read: m") ||
		!strings.Contains(got.Reason, "finished runs were not read: r") || !strings.Contains(got.Reason, "under way were not read: l") {
		t.Errorf("unread %+v", got)
	}
}

// fakeGitea answers pages from a map of path to body and counts the reads.
type fakeGitea struct {
	bodies map[string]string
	reads  map[string]int
}

func (f *fakeGitea) get(_ context.Context, path string, _ int64) ([]byte, error) {
	if f.reads == nil {
		f.reads = map[string]int{}
	}
	f.reads[path]++
	b, ok := f.bodies[path]
	if !ok {
		return nil, errors.New("no such path " + path)
	}
	return []byte(b), nil
}

func branchPage(from, n int, prefix string) string {
	var rows []string
	for i := from; i < from+n; i++ {
		rows = append(rows, fmt.Sprintf(`{"name":"%s%d","commit":{"id":"c%d","message":"m%d","timestamp":"2026-12-01T10:00:00-06:00"}}`, prefix, i, i, i))
	}
	return "[" + strings.Join(rows, ",") + "]"
}

// 决定 2026-12-01：系统看得见合入和发布这条路. Gitea 1.21 answers 50 a page:
// the reads page until a short page, keep the prefix, and say when they
// stopped at the bound instead.
func TestReadBranchesAndCommitsPage(t *testing.T) {
	f := &fakeGitea{bodies: map[string]string{
		"r/branches?limit=50&page=1": branchPage(0, 50, "ready/a"),
		"r/branches?limit=50&page=2": branchPage(50, 3, "feature/"),
	}}
	got, complete, err := ReadBranches(context.Background(), f.get, "r", "ready/", 5)
	if err != nil || !complete || len(got) != 50 || got[0].Name != "ready/a0" || got[0].Head.SHA != "c0" || got[0].Head.Committed.Hour() != 16 {
		t.Fatalf("%v %v %+v", complete, err, got[:1])
	}
	if _, complete, _ = ReadBranches(context.Background(), f.get, "r", "ready/", 1); complete {
		t.Error("a full last page read as complete")
	}

	page := func(n int) string {
		var rows []string
		for i := 0; i < n; i++ {
			rows = append(rows, fmt.Sprintf(`{"sha":"s%d","commit":{"message":"t%d\n\nbody","committer":{"date":"2026-12-01T10:00:00Z"}},"parents":[{"sha":"p%d"}]}`, i, i, i))
		}
		return "[" + strings.Join(rows, ",") + "]"
	}
	q := "r/commits?files=false&limit=50&not=old&page=%d&sha=new&stat=false&verification=false"
	f.bodies[fmt.Sprintf(q, 1)] = page(50)
	f.bodies[fmt.Sprintf(q, 2)] = page(2)
	cs, complete, err := CommitsNotIn(context.Background(), f.get, "r", "new", "old", 3)
	if err != nil || !complete || len(cs) != 52 || cs[0].Title() != "t0" || cs[0].Parents[0] != "p0" {
		t.Fatalf("%v %v %d", complete, err, len(cs))
	}
	if _, complete, _ = CommitsNotIn(context.Background(), f.get, "r", "new", "old", 1); complete {
		t.Error("a full last page of commits read as complete")
	}
	if cs, complete, err = CommitsNotIn(context.Background(), f.get, "r", "same", "same", 1); err != nil || !complete || len(cs) != 0 {
		t.Error("a commit against itself was read")
	}
	f.bodies["r/branches/main"] = `{"name":"main","commit":{"id":"mainhead"}}`
	if h, err := ReadBranchHead(context.Background(), f.get, "r", "main"); err != nil || h != "mainhead" {
		t.Errorf("main %q %v", h, err)
	}
	f.bodies["r/branches/empty"] = `{"name":"empty","commit":{}}`
	if _, err := ReadBranchHead(context.Background(), f.get, "r", "empty"); err == nil {
		t.Error("a branch with no commit read")
	}
}

// 决定 2026-12-01：系统看得见合入和发布这条路. A refreshed page reads Gitea at
// most once per path in the TTL; an error is not kept; the cache stays
// within its size.
func TestCachedGetKeepsAnswersForTheTTL(t *testing.T) {
	now := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	f := &fakeGitea{bodies: map[string]string{"a": "1", "b": "2", "c": "3"}}
	get := CachedGet(f.get, 20*time.Second, 2, func() time.Time { return now })
	for range 3 {
		if b, err := get(context.Background(), "a", 10); err != nil || string(b) != "1" {
			t.Fatal(b, err)
		}
	}
	if f.reads["a"] != 1 {
		t.Errorf("read %d times within the TTL", f.reads["a"])
	}
	now = now.Add(21 * time.Second)
	_, _ = get(context.Background(), "a", 10)
	if f.reads["a"] != 2 {
		t.Errorf("not read again after the TTL: %d", f.reads["a"])
	}
	for range 2 {
		_, _ = get(context.Background(), "missing", 10)
	}
	if f.reads["missing"] != 2 {
		t.Errorf("an error was kept: %d", f.reads["missing"])
	}
	_, _ = get(context.Background(), "b", 10)
	_, _ = get(context.Background(), "c", 10)
	_, _ = get(context.Background(), "a", 10)
	if f.reads["a"] != 3 {
		t.Errorf("the cache grew past its size: a read %d times", f.reads["a"])
	}
}

// 2026-12-05: infra ready/engine-stg-2bbbcba stayed waiting after its patch
// landed as 69458860 under another Change-Id. main has a branch's change by
// content when every path the branch changes holds the same blob at both
// heads, or is absent at both (a deleted file); one differing path is not;
// no path, or more than ContentMaxFiles, is not judged. Control: the
// differing case, judged and not on main.
func TestContentOnMainJudgesFileForFile(t *testing.T) {
	many := make([]string, ContentMaxFiles+1)
	same := map[string]string{}
	for i := range many {
		many[i] = fmt.Sprintf("f%d", i)
		same[many[i]] = "s"
	}
	cases := []struct {
		name           string
		paths          []string
		atHead, atMain map[string]string
		on, judged     bool
	}{
		{"equal blobs", []string{"k8s/a.yaml", "k8s/b.yaml"}, map[string]string{"k8s/a.yaml": "1", "k8s/b.yaml": "2"}, map[string]string{"k8s/a.yaml": "1", "k8s/b.yaml": "2", "k8s/c.yaml": "3"}, true, true},
		{"one differs", []string{"k8s/a.yaml", "k8s/b.yaml"}, map[string]string{"k8s/a.yaml": "1", "k8s/b.yaml": "2"}, map[string]string{"k8s/a.yaml": "1", "k8s/b.yaml": "9"}, false, true},
		{"deleted on both", []string{"k8s/a.yaml", "k8s/gone.yaml"}, map[string]string{"k8s/a.yaml": "1"}, map[string]string{"k8s/a.yaml": "1"}, true, true},
		{"deleted on the branch only", []string{"k8s/gone.yaml"}, map[string]string{}, map[string]string{"k8s/gone.yaml": "1"}, false, true},
		{"no paths", nil, nil, nil, false, false},
		{"over the bound", many, same, same, false, false},
	}
	for _, c := range cases {
		on, judged := ContentOnMain(c.paths, c.atHead, c.atMain)
		if on != c.on || judged != c.judged {
			t.Errorf("%s: on %v judged %v", c.name, on, judged)
		}
	}

	// The fold: a branch main lacks by Change-Id but has by content is on
	// main, by content. Control: without ContentOnMain it is not.
	in := ReadyIn{Branch: GiteaBranch{Name: "ready/x", Head: commitWithID("h", "I3c")}, AheadRead: true,
		Ahead: []GiteaCommit{commitWithID("h", "I3c")}, MainSince: []GiteaCommit{commitWithID("m", "I7c")}, ContentOnMain: true}
	if b := FoldReadyBranch(in); !b.OnMain || b.OnMainBy != "content" || b.State != ReadyOnMain {
		t.Errorf("content: %+v", b)
	}
	in.ContentOnMain = false
	if b := FoldReadyBranch(in); b.OnMain || b.OnMainBy != "" {
		t.Errorf("control: %+v", b)
	}
}
