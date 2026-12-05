package coord

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"
)

// Origin: task m_01M92N7S937BYQA8BFS4WAXH5P, 2026-12-05 (as
// TestSuccessionFollowsASeatToItsPresentThread): the successions come from
// the roster's versions on Gitea, oldest first, each version read once.
func TestSuccessionReaderReadsTheRostersHistory(t *testing.T) {
	versions := map[string]string{"c1": "station=thread:local_a", "c2": "station=thread:local_b"}
	raws := 0
	r := &SuccessionReader{
		Get: func(_ context.Context, path string, _ int64) ([]byte, error) {
			switch {
			case strings.HasPrefix(path, "infra/commits?sha=c2&path=agent-config%2Fseats.yaml&limit=50&page=1&"):
				return []byte(`[{"sha":"c2"},{"sha":"c1"}]`), nil
			case strings.HasPrefix(path, "infra/raw/agent-config/seats.yaml?ref="):
				raws++
				return []byte(versions[strings.TrimPrefix(path, "infra/raw/agent-config/seats.yaml?ref=")]), nil
			}
			return nil, fmt.Errorf("unexpected path %s", path)
		},
		Parse: func(raw []byte) (RosterAt, error) {
			seat, thread, _ := strings.Cut(string(raw), "=")
			return RosterAt{seat: thread}, nil
		},
	}
	ref := RosterRef{Repo: "infra", Commit: "c2", Path: "agent-config/seats.yaml",
		Now: RosterAt{"station": "thread:local_b"}, Sitting: map[string]bool{"thread:local_b": true}}
	if got := r.Successors(ref); got != nil {
		t.Fatalf("before the first read: %v", got)
	}
	deadline := time.Now().Add(5 * time.Second)
	for r.Successors(ref)["thread:local_a"] != "thread:local_b" {
		if time.Now().After(deadline) {
			t.Fatalf("not read: %v", r.Successors(ref))
		}
		time.Sleep(10 * time.Millisecond)
	}
	if raws != 2 {
		t.Fatalf("read %d versions, want 2", raws)
	}
}
