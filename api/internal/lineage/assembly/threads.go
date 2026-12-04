package assembly

import (
	"context"
	"path/filepath"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/workregistration"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentthreads"
	"github.com/weitingzhao/bifrost-platform/api/internal/threadtitles"
)

// Threads serves the thread list: the heartbeat routes, GET /agent/threads
// and the sessions' coverage the plan view counts.
type Threads = agentthreads.Handler

// Auditor records an action of the thread list.
type Auditor = agentthreads.Auditor

// SeatRow and AccountsBySession give the wiring the seat roster's billing
// account by session (LANE-COMPUTE).
type SeatRow = agentthreads.SeatRow

var AccountsBySession = agentthreads.AccountsBySession

// ThreadsLent is what the thread list borrows from the platform.
type ThreadsLent struct {
	DataDir string
	// RunsAPI starts the recorder's flush; RunsWorkers the silent-thread watch.
	RunsAPI, RunsWorkers bool
	Titles               *threadtitles.Store
	Audit                Auditor
	// Notify tells the Owner a thread went silent (title, body, kind, id).
	Notify func(ctx context.Context, title, body, kind, id string) error
}

// NewThreads builds the thread list and starts its loops for the role.
func NewThreads(l ThreadsLent) *Threads {
	cfg := agentthreads.ConfigFromEnv()
	store := agentthreads.NewStore(filepath.Join(l.DataDir, "agent-threads"))
	titles := func(ctx context.Context) (map[string]string, error) {
		tt, err := l.Titles.Load(ctx)
		return threadtitles.TranscriptNames(tt), err
	}
	rec := agentthreads.NewRecorder(store, cfg)
	if l.RunsAPI {
		rec.Start(context.Background(), agentthreads.FlushInterval)
	}
	h := agentthreads.NewHandler(rec, cfg, titles, l.Audit)
	if l.RunsWorkers && agentthreads.WatchWanted() {
		agentthreads.NewWatcher(store, cfg, l.Notify, titles).Start(context.Background(), agentthreads.WatchInterval)
	}
	return h
}

// BindWorks makes a session's binding read the runtime's external work:
// ledger returns the agent runtime's database when it is connected, an error
// otherwise, and is called on each read so a database connected later is
// read.
func BindWorks(t *Threads, ledger func() (eventlog.DB, error)) {
	t.UseWorks(func(ctx context.Context) ([]agentthreads.Work, error) {
		db, err := ledger()
		if err != nil {
			return nil, err
		}
		ids, err := workregistration.Identities(ctx, db)
		if err != nil {
			return nil, err
		}
		return agentthreads.WorksFromIdentities(ids), nil
	})
}

// WriteThreadMetrics appends the silent-thread watch's gauges to a metrics
// page.
func WriteThreadMetrics(b *strings.Builder) { agentthreads.WriteMetrics(b) }
