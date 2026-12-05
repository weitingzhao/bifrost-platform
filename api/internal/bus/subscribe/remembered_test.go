package subscribe

import (
	"context"
	"errors"
	"testing"
)

// Origin: TD-619, 2026-12-05: a fresh STG process read the same commit from
// Gitea 2 to 7 times, once per commit.session row and event. A found message
// is read once; a commit not found and an error are asked again (controls).
func TestACommitMessageIsReadOnceForEveryRowAndEvent(t *testing.T) {
	reads := map[string]int{}
	fail := true
	read := func(_ context.Context, repo, sha string) (string, bool, error) {
		reads[repo+"@"+sha]++
		switch sha {
		case "missing":
			return "", false, nil
		case "flaky":
			if fail {
				return "", false, errors.New("gitea down")
			}
		}
		return "msg " + sha, true, nil
	}
	r := Remembered(read)
	ctx := context.Background()
	for range 3 {
		if msg, ok, err := r(ctx, "p", "a"); msg != "msg a" || !ok || err != nil {
			t.Fatalf("a: %q %v %v", msg, ok, err)
		}
		r(ctx, "p", "missing")
	}
	if _, _, err := r(ctx, "p", "flaky"); err == nil {
		t.Fatal("the error was not passed on")
	}
	fail = false
	r(ctx, "p", "flaky")
	r(ctx, "p", "flaky")
	r(ctx, "q", "a")
	if reads["p@a"] != 1 || reads["p@missing"] != 3 || reads["p@flaky"] != 2 || reads["q@a"] != 1 {
		t.Fatalf("reads: %v", reads)
	}
	if Remembered(nil) != nil {
		t.Fatal("no reader is no reader")
	}
}
