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
// at that day's end) from the event ledger, keeps what keep keeps and
// answers them oldest day first. Of the Prometheus readings only those in
// seriesProm are read per day (one query a day, asked only when named); the
// others would be as many queries as there are days and say so.
func Series(ctx context.Context, db eventlog.DB, prom Prom, lk Lookups, win Window, keep func([]Reading) []Reading) ([]Reading, error) {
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
			out[i], errs[i] = keep(seriesPromDay(ctx, prom, w, list)), err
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

// seriesProm are the Prometheus readings a series reads per day.
var seriesProm = map[string]func(context.Context, Prom, Window) []Reading{
	"ci_queue_p50_seconds": ciQueueReadings,
}

// notSeriesNote is the reason a Prometheus reading is unmeasured in a series.
const notSeriesNote = "a per-day series reads the event ledger only; this reading is from Prometheus"

// seriesPromDay replaces, in one day's ledger-only list, the readings of
// seriesProm that were asked for with that day's Prometheus reading, and
// gives the other Prometheus readings their real reason: Compute ran without
// Prometheus, so they read "not reachable" though it may well be.
func seriesPromDay(ctx context.Context, prom Prom, w Window, list []Reading) []Reading {
	out := list[:0:0]
	done := map[string]bool{}
	for _, rd := range list {
		if rd.Note != notePromUnreachable {
			out = append(out, rd)
			continue
		}
		if f, ok := seriesProm[rd.Name]; ok && prom != nil {
			if !done[rd.Name] && wants(ctx, rd.Name) {
				out = append(out, f(ctx, prom, w)...)
			}
			done[rd.Name] = true
			continue
		}
		if prom != nil {
			rd.Note = notSeriesNote
		}
		out = append(out, rd)
	}
	return out
}
