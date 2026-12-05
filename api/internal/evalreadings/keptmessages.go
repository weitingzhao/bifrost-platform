package evalreadings

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// trailersReadType is the event that keeps the trailers of a commit read
// alone from Gitea, registered under coordination in
// bus/registry/ledger/types.yaml (migration 0063).
const trailersReadType = "commit_trailers_read"

// trailersStream is the one stream every commit_trailers_read is appended to.
const trailersStream = "commit-trailers"

// trailersActor writes them: the platform itself, not a seat.
const trailersActor = "controller"

// trailersKept is how far back a fresh process reads the kept trailers: the
// readout's longest window (92 days) and a margin.
const trailersKept = 95 * 24 * time.Hour

// trailersReload is how soon a failed read of the kept trailers is tried
// again; until it succeeds every commit is read from Gitea, as before.
const trailersReload = time.Minute

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Types: []string{trailersReadType},
		Bodies: map[string][]eventlog.Field{trailersReadType: {
			{Name: "repo", Kind: eventlog.Str},
			{Name: "sha", Kind: eventlog.Str},
			{Name: "session", Kind: eventlog.Str, Optional: true},
			{Name: "work", Kind: eventlog.Any, Optional: true},
			{Name: "fixes", Kind: eventlog.Any, Optional: true},
			{Name: "change_id", Kind: eventlog.Str, Optional: true},
		}},
	})
}

// keptMessages answers a commit read alone from the trailers the ledger keeps
// of it, and reads one it does not keep from Gitea and keeps its trailers. A
// commit read alone is a ready/ branch's that did not land or a commit older
// than main's pages: each fresh process read the same ones again (TD-619;
// STG 2026-12-05 13:34 CT, 1546 in a workers pod's first four minutes, and
// the platform deploys STG and PROD tens of times a day). The answer is the
// trailers alone, as parseTrailers reads them, not the whole message.
type keptMessages struct {
	read     CommitMessage
	db       func() eventlog.DB
	mu       sync.Mutex
	kept     map[[2]string]string
	loaded   bool
	loadedAt time.Time
	// gitea and table, logged at most once a minute, are how many commits
	// this process read alone from Gitea and from the kept trailers.
	gitea, table int
	said         time.Time
}

// KeptMessages wraps read, the read of one commit at a time, so a commit's
// trailers are read from Gitea once per environment (db's ledger); with db
// nil it is read.
func KeptMessages(read CommitMessage, db func() eventlog.DB) CommitMessage {
	if read == nil || db == nil {
		return read
	}
	k := &keptMessages{read: read, db: db, kept: map[[2]string]string{}}
	return k.message
}

func (k *keptMessages) message(ctx context.Context, repo, sha string) (string, bool, error) {
	key := [2]string{repo, sha}
	k.mu.Lock()
	if !k.loaded && time.Since(k.loadedAt) >= trailersReload {
		k.load(ctx)
	}
	msg, ok := k.kept[key]
	if ok {
		k.table++
	} else {
		k.gitea++
	}
	if time.Since(k.said) >= time.Minute && k.gitea+k.table > 0 {
		slog.Info("evalreadings: commit messages read alone", "gitea", k.gitea, "kept", k.table)
		k.gitea, k.table, k.said = 0, 0, time.Now()
	}
	k.mu.Unlock()
	if ok {
		return msg, true, nil
	}
	msg, ok, err := k.read(ctx, repo, sha)
	if err != nil || !ok {
		return msg, ok, err
	}
	t := parseTrailers(msg)
	if db := k.db(); db != nil {
		wctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		err := eventlog.InTx(wctx, db, func(tx pgx.Tx) error {
			_, err := eventlog.Append(wctx, tx, eventlog.Event{Stream: trailersStream, Type: trailersReadType, Actor: trailersActor, Body: trailersBody(repo, sha, t)})
			return err
		})
		cancel()
		if err != nil {
			// Not kept: the next process reads it from Gitea again.
			slog.Warn("evalreadings: commit trailers not kept", "repo", repo, "sha", sha, "err", err)
		}
	}
	k.mu.Lock()
	k.kept[key] = trailersMessage(t)
	k.mu.Unlock()
	return msg, true, nil
}

// load reads the kept trailers under k.mu; a failure leaves them unloaded
// until trailersReload has passed.
func (k *keptMessages) load(ctx context.Context) {
	k.loadedAt = time.Now()
	db := k.db()
	if db == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
	defer cancel()
	rows, err := readTx(ctx, db, func(tx pgx.Tx) ([]eventlog.Row, error) {
		return eventlog.OfType(ctx, tx, trailersReadType, time.Now().Add(-trailersKept), time.Now().Add(time.Minute))
	})
	if err != nil {
		slog.Warn("evalreadings: kept commit trailers not read", "err", err)
		return
	}
	for _, r := range rows {
		repo, _ := r.Body["repo"].(string)
		sha, _ := r.Body["sha"].(string)
		if repo != "" && sha != "" {
			k.kept[[2]string{repo, sha}] = trailersMessage(bodyTrailers(r.Body))
		}
	}
	k.loaded = true
}

// trailersBody is the commit_trailers_read body of t.
func trailersBody(repo, sha string, t commitTrailers) map[string]any {
	b := map[string]any{"repo": repo, "sha": sha}
	if t.Session != "" && t.Session != seatUnknown {
		b["session"] = t.Session
	}
	if len(t.Work) > 0 {
		b["work"] = anyStrings(t.Work)
	}
	if len(t.Fixes) > 0 {
		b["fixes"] = anyStrings(t.Fixes)
	}
	if t.ChangeID != "" {
		b["change_id"] = t.ChangeID
	}
	return b
}

// bodyTrailers is the trailers a commit_trailers_read body keeps.
func bodyTrailers(b map[string]any) commitTrailers {
	t := commitTrailers{Session: seatUnknown}
	if s, _ := b["session"].(string); s != "" {
		t.Session = s
	}
	t.Work = bodyStrings(b["work"])
	t.Fixes = bodyStrings(b["fixes"])
	t.ChangeID, _ = b["change_id"].(string)
	return t
}

// trailersMessage is a message that holds only t's trailers, so
// parseTrailers reads t back from it.
func trailersMessage(t commitTrailers) string {
	var lines []string
	if t.Session != "" && t.Session != seatUnknown {
		lines = append(lines, "Claude-Session: "+t.Session)
	}
	if len(t.Work) > 0 {
		lines = append(lines, "Work: "+strings.Join(t.Work, ", "))
	}
	for _, f := range t.Fixes {
		lines = append(lines, "Fixes: "+f)
	}
	if t.ChangeID != "" {
		lines = append(lines, "Change-Id: "+t.ChangeID)
	}
	return strings.Join(lines, "\n")
}

func anyStrings(s []string) []any {
	out := make([]any, len(s))
	for i, v := range s {
		out[i] = v
	}
	return out
}

func bodyStrings(v any) []string {
	l, _ := v.([]any)
	var out []string
	for _, x := range l {
		if s, ok := x.(string); ok && s != "" {
			out = append(out, s)
		}
	}
	return out
}
