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
	ctx = context.WithValue(ctx, readingDeadlineKey{}, time.Now().Add(readingWait))
	ctx = withPageMemo(context.WithValue(ctx, commitsUnreadKey{}, new(string)))
	latest, all, commits, err := rt.load(ctx)
	if err != nil {
		return nil, err
	}
	names := lines(latest)
	details := rt.details(ctx, names, latest, all, commits)
	out := make(map[string]Rollup, len(names))
	for i, line := range names {
		out[line] = details[i].Rollup
	}
	return out, nil
}
