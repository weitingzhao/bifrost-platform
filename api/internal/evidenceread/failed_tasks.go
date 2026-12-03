package evidenceread

import (
	"context"
	"encoding/json"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/evidence"
)

// FailedTasks are the pipeline tasks that failed in a CI run of repo, as the
// run's failed row in the evidence ledger says
// (statement.predicate.failed_tasks). The run is named by its uid, not its
// commit: a bifrost-ui push runs the platform gate with revision "main", and a
// lookup by that revision found no row (31 of 77 failed runs on 2026-12-02
// read "unrecorded"). No row of that run that failed, or no ledger (db nil),
// answers none and no error.
func FailedTasks(ctx context.Context, db eventlog.DB, repo, uid string) ([]string, error) {
	if db == nil || repo == "" || uid == "" {
		return nil, nil
	}
	rows, err := evidence.EvidenceByRunUID(ctx, db, uid, 50)
	if err != nil {
		return nil, err
	}
	for _, e := range rows {
		if e.Repo != repo || e.Result != evidence.EvidenceFailed {
			continue
		}
		var st struct {
			Predicate struct {
				FailedTasks []string `json:"failed_tasks"`
			} `json:"predicate"`
		}
		if err := json.Unmarshal(e.Statement, &st); err != nil {
			return nil, err
		}
		return st.Predicate.FailedTasks, nil
	}
	return nil, nil
}
