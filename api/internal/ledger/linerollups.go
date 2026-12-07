package ledger

import (
	"context"
	"time"
)

// LineRollups is each line's rollup as GET /ledger/lines computes it now
// (the same load, states and reading wait), keyed by line. The states depend
// on when commits reached PROD and on readings at the time asked, so a past
// instant cannot be recomputed: the evaluation readout keeps a daily copy of
// what it needs (evalreadings ledger.verify.daily).
func (rt Routes) LineRollups(ctx context.Context) (map[string]Rollup, error) {
	out, _, err := rt.LineRollupsWritten(ctx)
	return out, err
}

// LineRollupsWritten is LineRollups with, by line, when its ledger was last
// written (the newest version of any of its entries, as last_write_at on GET
// /ledger/lines): a count that moved since then may be the edit's, not the
// commits' (release drift, 3-4-verify-release-ci/I61).
func (rt Routes) LineRollupsWritten(ctx context.Context) (map[string]Rollup, map[string]time.Time, error) {
	ctx = context.WithValue(ctx, readingDeadlineKey{}, time.Now().Add(readingWait))
	ctx = withPageMemo(context.WithValue(ctx, commitsUnreadKey{}, new(string)))
	latest, all, commits, err := rt.load(ctx)
	if err != nil {
		return nil, nil, err
	}
	names := lines(latest)
	details := rt.details(ctx, names, latest, all, commits)
	out := make(map[string]Rollup, len(names))
	written := make(map[string]time.Time, len(names))
	for i, line := range names {
		out[line] = details[i].Rollup
	}
	for _, v := range latest {
		if v.At.After(written[v.Line]) {
			written[v.Line] = v.At
		}
	}
	return out, written, nil
}
