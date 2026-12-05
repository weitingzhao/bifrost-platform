package subscribe

import (
	"context"
	"log/slog"
	"sync"
	"time"
)

// rememberedMax bounds the messages kept: a CI run's events (started,
// finished, verdict) and their rows reach the same few hundred commits a day.
const rememberedMax = 4096

// Remembered is read keeping, for the process, every message it found: a
// commit's message never changes, and each commit.session row an event
// matches asks again for the same commit (TD-619: 2026-12-05 a fresh STG
// process read 768 commits 917 times from Gitea, the same commit 2 to 7
// times). A commit not found, or an error, is asked again next time. Past
// rememberedMax the kept messages are dropped and kept again as asked.
func Remembered(read CommitMessage) CommitMessage {
	if read == nil {
		return nil
	}
	var mu sync.Mutex
	kept := map[string]string{}
	// read, logged at most once a minute, is how many messages this process
	// read from Gitea: the Gitea log cannot tell its callers apart (TD-619).
	var reads int
	var said time.Time
	return func(ctx context.Context, repo, sha string) (string, bool, error) {
		key := repo + "@" + sha
		mu.Lock()
		msg, ok := kept[key]
		mu.Unlock()
		if ok {
			return msg, true, nil
		}
		msg, ok, err := read(ctx, repo, sha)
		mu.Lock()
		reads++
		if time.Since(said) >= time.Minute {
			slog.Info("bus: commit messages read from Gitea", "reads", reads)
			reads, said = 0, time.Now()
		}
		mu.Unlock()
		if err != nil || !ok {
			return msg, ok, err
		}
		mu.Lock()
		if len(kept) >= rememberedMax {
			clear(kept)
		}
		kept[key] = msg
		mu.Unlock()
		return msg, true, nil
	}
}
