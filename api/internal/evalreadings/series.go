package evalreadings

import (
	"context"
	"sync"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// seriesWorkers is how many days of a series are computed at once; with the
// ledger memo only the first days read the ledger, and STG's pool has two connections.
const seriesWorkers = 2

// Series computes each day of win on its own (a one-day ClosedWindow ending
// at that day's end) from the event ledger only, keeps what keep keeps and
// answers them oldest day first. Prometheus readings are not in a series: a
// day of them would be as many range queries as there are days.
func Series(ctx context.Context, db eventlog.DB, lk Lookups, win Window, keep func([]Reading) []Reading) ([]Reading, error) {
	days := make([]Window, 0, win.Days)
	for d := win.From.In(Zone); d.Before(win.To); d = d.AddDate(0, 0, 1) {
		days = append(days, ClosedWindow(d.AddDate(0, 0, 1), 1))
	}
	// One memo for every day: each event type is read once for the series.
	ctx = withLedgerMemo(ctx, newLedgerMemo(win))
	out := make([][]Reading, len(days))
	errs := make([]error, len(days))
	slots := make(chan struct{}, seriesWorkers)
	var wg sync.WaitGroup
	for i, w := range days {
		wg.Add(1)
		slots <- struct{}{}
		safego.Go("evalreadings.series", func() {
			defer wg.Done()
			defer func() { <-slots }()
			list, err := Compute(ctx, db, nil, lk, w)
			out[i], errs[i] = keep(list), err
		})
	}
	wg.Wait()
	var all []Reading
	for i := range days {
		if errs[i] != nil {
			return nil, errs[i]
		}
		all = append(all, out[i]...)
	}
	return all, nil
}
