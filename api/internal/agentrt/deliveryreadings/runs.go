// Package deliveryreadings reads recorded delivery observations in caller-owned transactions.
package deliveryreadings

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

// Run is a recorded pipeline observation, not permission to deploy.
type Run struct {
	Run, Pipeline, Kind, Result, Repo, Revision string
	CreatedAt, StartedAt, CompletedAt           time.Time
	// Outcome, LandedCommit, RefusalID and Refusal are a bifrost-land run's
	// results.
	Outcome, LandedCommit, RefusalID, Refusal string
	// Scope and RunModules are a CI run's: what it tested (full,
	// incremental, unknown; "" when recorded before pipeline_seen kept it)
	// and the modules it ran ("*" every one).
	Scope, RunModules string
}

// latestRuns is the latest record of each recorded run the condition (%s,
// one of the constants below) matches, oldest first.
const latestRuns = `SELECT body FROM (SELECT DISTINCT ON (body_json->>'run', body_json->>'uid') event_id, body_json AS body FROM agentrt.event
	  WHERE event_type = 'pipeline_seen' AND (%s)
	  ORDER BY body_json->>'run', body_json->>'uid', event_id DESC) x ORDER BY event_id`

const (
	ofRevision = `body_json @> jsonb_build_object('revision', $1::text)`
	ofCommit   = ofRevision + ` OR body_json @> jsonb_build_object('landed_commit', $1::text) OR body_json->>'run' = ANY($2::text[])`
	ofCommits  = `body_json->>'revision' = ANY($1::text[]) OR body_json->>'landed_commit' = ANY($1::text[])`
)

// Runs are the latest record of each recorded run whose revision is commit,
// oldest first.
func Runs(ctx context.Context, tx pgx.Tx, commit string) ([]Run, error) {
	return readRuns(ctx, tx, fmt.Sprintf(latestRuns, ofRevision), commit)
}

// CommitRuns are, as Runs, the recorded runs whose revision is commit, the
// landings that put it on main (landed_commit), and the runs named (the
// deliveries that brought it).
func CommitRuns(ctx context.Context, tx pgx.Tx, commit string, named []string) ([]Run, error) {
	if named == nil {
		named = []string{}
	}
	return readRuns(ctx, tx, fmt.Sprintf(latestRuns, ofCommit), commit, named)
}

// CommitsRuns are, as Runs, the recorded runs whose revision or landed
// commit is one of commits: one read for many commits.
func CommitsRuns(ctx context.Context, tx pgx.Tx, commits []string) ([]Run, error) {
	if commits == nil {
		commits = []string{}
	}
	return readRuns(ctx, tx, fmt.Sprintf(latestRuns, ofCommits), commits)
}

// ReadCommitsRuns reads CommitsRuns in a read-only transaction of db, as the
// delivery view takes them.
func ReadCommitsRuns(ctx context.Context, db DB, commits []string) ([]deliveryview.Run, error) {
	tx, err := db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()
	runs, err := CommitsRuns(ctx, tx, commits)
	if err != nil {
		return nil, err
	}
	return viewRuns(runs), tx.Commit(ctx)
}

func readRuns(ctx context.Context, tx pgx.Tx, query string, args ...any) ([]Run, error) {
	rows, err := tx.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Run{}
	for rows.Next() {
		var b struct {
			Run, Pipeline, Kind, Result, Repo, Revision, Outcome string
			LandedCommit                                         string    `json:"landed_commit"`
			RefusalID                                            string    `json:"refusal_id"`
			Scope                                                string    `json:"scope"`
			RunModules                                           string    `json:"run_modules"`
			Refusal                                              string    `json:"refusal"`
			CreatedAt                                            time.Time `json:"created_at"`
			StartedAt                                            time.Time `json:"started_at"`
			CompletedAt                                          time.Time `json:"completed_at"`
		}
		var raw []byte
		if err = rows.Scan(&raw); err != nil {
			return nil, err
		}
		if err = json.Unmarshal(raw, &b); err != nil {
			return nil, err
		}
		out = append(out, Run{Run: b.Run, Pipeline: b.Pipeline, Kind: b.Kind, Result: b.Result, Repo: b.Repo, Revision: b.Revision,
			CreatedAt: b.CreatedAt, StartedAt: b.StartedAt, CompletedAt: b.CompletedAt,
			Outcome: b.Outcome, LandedCommit: b.LandedCommit, RefusalID: b.RefusalID, Refusal: b.Refusal,
			Scope: b.Scope, RunModules: b.RunModules})
	}
	return out, rows.Err()
}
