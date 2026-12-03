package effect

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// RecordedRun is one pipeline run as the ledger recorded it (pipeline_seen).
type RecordedRun struct {
	Pipeline, Repo     string
	Succeeded          bool
	Created, Completed time.Time
}

// RecordedRuns reads the latest pipeline_seen record of each run recorded
// since a time, from the ledger.
func RecordedRuns(ledger func() eventlog.DB) func(ctx context.Context, since time.Time) ([]RecordedRun, error) {
	return func(ctx context.Context, since time.Time) ([]RecordedRun, error) {
		db := ledger()
		if db == nil {
			return nil, errors.New("the agent runtime database is not connected")
		}
		var rows []eventlog.Row
		err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
			var err error
			rows, err = eventlog.LatestByKey(ctx, tx, "pipeline_seen", "uid", since)
			return err
		})
		if err != nil {
			return nil, err
		}
		out := make([]RecordedRun, 0, len(rows))
		for _, r := range rows {
			out = append(out, recordedRun(r.Body))
		}
		return out, nil
	}
}

func recordedRun(b map[string]any) RecordedRun {
	str := func(k string) string { v, _ := b[k].(string); return v }
	at := func(k string) time.Time { t, _ := time.Parse(time.RFC3339, str(k)); return t }
	return RecordedRun{Pipeline: str("pipeline"), Repo: str("repo"), Succeeded: str("result") == "Succeeded",
		Created: at("created_at"), Completed: at("completed_at")}
}

// recordedPlatform is landedPlatform and createdTimes over recorded runs:
// the finish times of successful bifrost-platform landings and the creation
// times of bifrost-deliver-platform runs.
func recordedPlatform(runs []RecordedRun) (done, created []time.Time) {
	for _, r := range runs {
		switch r.Pipeline {
		case "bifrost-land":
			if r.Repo == "bifrost-platform" && r.Succeeded && !r.Completed.IsZero() {
				done = append(done, r.Completed)
			}
		case "bifrost-deliver-platform":
			if !r.Created.IsZero() {
				created = append(created, r.Created)
			}
		}
	}
	return done, created
}
