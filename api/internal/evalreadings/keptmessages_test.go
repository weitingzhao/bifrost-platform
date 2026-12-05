package evalreadings

import (
	"context"
	"errors"
	"reflect"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// TD-619, STG 2026-12-05 13:34 CT: each fresh process read the same commits
// alone from Gitea again (1546 in a workers pod's first four minutes). A
// commit's kept trailers read back as the readout read them from its message.
func TestKeptTrailersReadBackAsTheMessageGaveThem(t *testing.T) {
	msgs := []string{
		"subject\n\nbody\n\nClaude-Session: local_abc-1\nChange-Id: I" + sha40("1") + "\nWork: TD-619, W-3\nFixes: I" + sha40("2") + "\nFixes: I" + sha40("3") + "\n",
		"subject only",
		"s\n\nWork: unassigned\n",
	}
	for _, m := range msgs {
		want := parseTrailers(m)
		got := parseTrailers(trailersMessage(bodyTrailers(trailersBody("bifrost-platform", sha40("a"), want))))
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("kept trailers of %q read back as %+v, want %+v", m, got, want)
		}
	}
}

func sha40(c string) string {
	s := ""
	for len(s) < 40 {
		s += c
	}
	return s
}

func keptSeed(ctx context.Context, owner *pgx.Conn) error {
	seeded, err := actor.Seed(ctx, owner)
	if err == nil && !seeded {
		err = errors.New("seed did nothing on an empty database")
	}
	return err
}

// The same TD-619 reading: a second process asks Gitea for none of the
// commits the first one read, and a commit Gitea does not hold is not kept.
func TestACommitReadAloneIsReadFromGiteaOncePerEnvironmentPG(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	tdb := agentrttest.MigratedWith(t, "seeded", keptSeed)
	pool := tdb.Pool(t, tdb.Runtime)
	db := func() eventlog.DB { return pool }
	msg := "fix\n\nClaude-Session: local_kept-1\nChange-Id: I" + sha40("4") + "\nWork: TD-619\n"
	var reads atomic.Int32
	gitea := func(_ context.Context, repo, sha string) (string, bool, error) {
		reads.Add(1)
		if sha == sha40("b") {
			return msg, true, nil
		}
		return "", false, nil
	}
	first := KeptMessages(gitea, db)
	got, ok, err := first(ctx, "bifrost-platform", sha40("b"))
	if err != nil || !ok || got != msg {
		t.Fatalf("first process: %q %v %v", got, ok, err)
	}
	if _, ok, _ := first(ctx, "bifrost-platform", sha40("c")); ok {
		t.Fatal("a commit Gitea does not hold was answered")
	}
	if n := reads.Load(); n != 2 {
		t.Fatalf("first process read Gitea %d times, want 2", n)
	}
	second := KeptMessages(gitea, db)
	got, ok, err = second(ctx, "bifrost-platform", sha40("b"))
	if err != nil || !ok {
		t.Fatalf("second process: %v %v", ok, err)
	}
	if n := reads.Load(); n != 2 {
		t.Fatalf("second process read Gitea again (%d reads)", n)
	}
	if a, b := parseTrailers(got), parseTrailers(msg); !reflect.DeepEqual(a, b) {
		t.Fatalf("kept trailers %+v, the message's %+v", a, b)
	}
	if _, ok, _ := second(ctx, "bifrost-platform", sha40("c")); ok || reads.Load() != 3 {
		t.Fatalf("a commit not held: ok %v after %d reads, want read again", ok, reads.Load())
	}
}
