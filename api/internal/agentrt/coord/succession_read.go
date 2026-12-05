package coord

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// The roster holds only who sits each seat now; who sat it before is in its
// history, so SuccessionReader reads the commits of main that changed the
// roster file from Gitea, each version once, and keeps the successions. A
// read runs in the background when the roster's commit moves or
// successionEvery has passed; meanwhile Successors answers the last
// successions read (none before the first).

// successionEvery is how often the history is read again with the roster's
// commit unchanged (a read that failed is retried then).
const successionEvery = 10 * time.Minute

// The roster had 63 commits in all on 2026-12-05: six pages of fifty cover
// it with room.
const (
	rosterHistoryPage  = 50
	rosterHistoryPages = 6
)

// RosterRef is the roster as it stands: where it was read (repo, commit,
// path in the repository), each seat's present thread (Now) and every thread
// that sits, liaises for or is listed outside a seat now (Sitting).
type RosterRef struct {
	Repo, Commit, Path string
	Now                RosterAt
	Sitting            map[string]bool
}

// SuccessionReader reads the roster's history. Get answers a Gitea API path
// under the organisation's repositories (<repo>/commits?…, <repo>/raw/…);
// Parse reads one version of the roster file. Both are lent by the wiring;
// a nil Get reads nothing.
type SuccessionReader struct {
	Get   func(ctx context.Context, path string, limit int64) ([]byte, error)
	Parse func(raw []byte) (RosterAt, error)

	mu       sync.Mutex
	versions map[string]RosterAt // by commit
	succ     Successors
	readFor  string
	readAt   time.Time
	busy     bool
}

// Successors are the successions for the roster as it stands; it starts a
// read of the history when one is due.
func (r *SuccessionReader) Successors(ref RosterRef) Successors {
	if r == nil {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	due := r.readFor != ref.Commit || time.Since(r.readAt) > successionEvery
	if due && !r.busy && r.Get != nil && r.Parse != nil && ref.Repo != "" && ref.Commit != "" && ref.Path != "" {
		r.busy = true
		safego.Go("seat-succession", func() {
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			defer cancel()
			succ, err := r.read(ctx, ref)
			r.mu.Lock()
			defer r.mu.Unlock()
			r.busy, r.readAt = false, time.Now()
			if err != nil {
				slog.Warn("seat succession: roster history not read", "error", err)
				return
			}
			r.succ, r.readFor = succ, ref.Commit
		})
	}
	return r.succ
}

// read reads the roster's versions on main up to ref's commit (those not
// read before) and works out the successions.
func (r *SuccessionReader) read(ctx context.Context, ref RosterRef) (Successors, error) {
	var shas []string // newest first
	for page := 1; page <= rosterHistoryPages; page++ {
		body, err := r.Get(ctx, fmt.Sprintf("%s/commits?sha=%s&path=%s&limit=%d&page=%d&stat=false&verification=false&files=false",
			url.PathEscape(ref.Repo), url.QueryEscape(ref.Commit), url.QueryEscape(ref.Path), rosterHistoryPage, page), 4<<20)
		if err != nil {
			return nil, err
		}
		var list []struct {
			SHA string `json:"sha"`
		}
		if err := json.Unmarshal(body, &list); err != nil {
			return nil, fmt.Errorf("gitea: %s commits of %s: %w", ref.Repo, ref.Path, err)
		}
		for _, c := range list {
			shas = append(shas, c.SHA)
		}
		if len(list) < rosterHistoryPage {
			break
		}
	}
	segs := strings.Split(ref.Path, "/")
	for i := range segs {
		segs[i] = url.PathEscape(segs[i])
	}
	r.mu.Lock()
	known := make(map[string]RosterAt, len(r.versions))
	for k, v := range r.versions {
		known[k] = v
	}
	r.mu.Unlock()
	history := make([]RosterAt, 0, len(shas))
	for i := len(shas) - 1; i >= 0; i-- {
		sha := shas[i]
		at, ok := known[sha]
		if !ok {
			raw, err := r.Get(ctx, url.PathEscape(ref.Repo)+"/raw/"+strings.Join(segs, "/")+"?ref="+url.QueryEscape(sha), 1<<20)
			if err != nil {
				return nil, err
			}
			if at, err = r.Parse(raw); err != nil {
				// A version that does not parse says nothing about who sat what.
				slog.Warn("seat succession: a roster version does not parse", "commit", sha, "error", err)
				at = RosterAt{}
			}
			known[sha] = at
		}
		history = append(history, at)
	}
	r.mu.Lock()
	r.versions = known
	r.mu.Unlock()
	return Succession(history, ref.Now, ref.Sitting), nil
}
