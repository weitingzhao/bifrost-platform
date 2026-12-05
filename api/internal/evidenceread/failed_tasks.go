package evidenceread

import (
	"context"
	"encoding/json"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/evidence"
)

// KilledTask is what FailedTasks names for a run cut off by a signal.
const KilledTask = "reason:killed"

// FailedTasks are the pipeline tasks that failed in a CI run of repo, as the
// run's failed row in the evidence ledger says
// (statement.predicate.failed_tasks). The run is named by its uid, not its
// commit: a bifrost-ui push runs the platform gate with revision "main", and a
// lookup by that revision found no row (31 of 77 failed runs on 2026-12-02
// read "unrecorded"). No row of that run that failed, or no ledger (db nil),
// answers none and no error. tests are the row's failed Go tests
// (statement.predicate.failedTests: "<import path>.<TestName>", or the package
// alone when it did not build), which only test-api writes. A row whose
// fail_class is killed (a node drained under the run) answers the one task
// KilledTask and no tests: the run was cut off, no check of its tasks failed.
func FailedTasks(ctx context.Context, db eventlog.DB, repo, uid string) (tasks, tests []string, err error) {
	if db == nil || repo == "" || uid == "" {
		return nil, nil, nil
	}
	rows, err := evidence.EvidenceByRunUID(ctx, db, uid, 50)
	if err != nil {
		return nil, nil, err
	}
	for _, e := range rows {
		if e.Repo != repo || e.Result != evidence.EvidenceFailed {
			continue
		}
		var st struct {
			Predicate struct {
				FailedTasks []string `json:"failed_tasks"`
				FailedTests []string `json:"failedTests"`
				FailClass   string   `json:"fail_class"`
			} `json:"predicate"`
		}
		if err := json.Unmarshal(e.Statement, &st); err != nil {
			return nil, nil, err
		}
		if st.Predicate.FailClass == evidence.FailClassKilled {
			return []string{KilledTask}, nil, nil
		}
		return st.Predicate.FailedTasks, st.Predicate.FailedTests, nil
	}
	return nil, nil, nil
}
