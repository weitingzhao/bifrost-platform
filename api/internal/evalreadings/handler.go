package evalreadings

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// Handler serves GET /api/v1/readings/evaluation?days=7&to=&name=&compare=1&series=day.
//
// days is the window: the last `days` whole days in the Owner's zone that have
// ended (1 to 31, default 7; up to 92 when name holds only LongNames, without
// compare or series, and then only those are computed); to (YYYY-MM-DD, a day that has ended) is the
// window's last day instead of yesterday. name keeps only the readings of
// those names (comma-separated). series=day answers one reading per day of the
// window for the named readings (Series).
// Each reading says whose domain it is (owner_domain).
// compare=1 sets each reading beside the window just before it (Compare). db
// and prom are read per request; nil leaves their readings unmeasured. lk
// is what the readings look up elsewhere (Lookups).
func Handler(db func() eventlog.DB, prom func() Prom, lk Lookups, now func() time.Time) http.HandlerFunc {
	if now == nil {
		now = time.Now
	}
	cache := cacheFor(lk, now)
	targets := keptTargets(lk.Targets, now)
	// What the pages ask first: the last day, and brief's default of the
	// last 7 days beside the 7 before (compare=1); cold, each is 5 to 9 s.
	cache.warm(db, prom, lk, func() []Window {
		week := ClosedWindow(now(), 7)
		return []Window{ClosedWindow(now(), 1), week, ClosedWindow(week.From, 7)}
	})
	// A series is not warmed: every reading of 14 days, cold, ran past its
	// 30 s on STG (owner asks: context deadline exceeded, 2026-12-05), and
	// warm would retry it on STG's two connections. A page's narrower series
	// is computed in its first request and kept from then on.
	series := newSeriesCache(now)
	series.slots, series.rows = cache.slots, cache.rows
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		days := 7
		if v := q.Get("days"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < 1 || n > LongWindowDays || (n > 31 && !longAsk(q)) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "days is 1 to 31; up to 92 when name holds only law_blocks, law_wait_minutes or law_wait_minutes_total, without compare or series"})
				return
			}
			days = n
		}
		end := now()
		if v := q.Get("to"); v != "" {
			day, err := time.ParseInLocation("2006-01-02", v, Zone)
			if err != nil || !day.Before(ClosedWindow(now(), 1).From.Add(time.Nanosecond)) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "to is a day that has ended, YYYY-MM-DD in " + Zone.String()})
				return
			}
			end = day.AddDate(0, 0, 1)
		}
		win := ClosedWindow(end, days)
		names := map[string]bool{}
		for _, n := range strings.Split(q.Get("name"), ",") {
			if n = strings.TrimSpace(n); n != "" {
				names[n] = true
			}
		}
		keep := func(list []Reading) []Reading {
			list = withOwners(list)
			if len(names) == 0 {
				return list
			}
			kept := list[:0]
			for _, rd := range list {
				if names[rd.Name] {
					kept = append(kept, rd)
				}
			}
			return kept
		}
		if q.Get("series") == "day" {
			if len(names) == 0 || q.Get("compare") == "1" {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "series=day needs name (comma-separated) and does not take compare"})
				return
			}
			ctx, cancel := context.WithTimeout(withWanted(r.Context(), names), 30*time.Second)
			defer cancel()
			var d eventlog.DB
			if db != nil {
				d = db()
			}
			var pr Prom
			if prom != nil {
				pr = prom()
			}
			list, err := series.readings(ctx, d, pr, lk, win)
			if err != nil {
				writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"window":             win,
				"series":             "day",
				"definition_version": DefinitionVersion,
				"readings":           withGoals(keep(list), targets(ctx)),
				"note":               "LAW-8: numbers come only from the system. One reading per day; each carries its own day's window. A series reads the event ledger; of the Prometheus readings only ci_queue_p50_seconds is read per day, the others are unmeasured in it.",
			})
			return
		}
		if days > 31 {
			ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
			defer cancel()
			var list []Reading
			if db != nil {
				var err error
				if list, err = lawReadings(ctx, db(), lk, win); err != nil {
					writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
					return
				}
			} else {
				for n := range names {
					list = append(list, finish(Reading{Name: n, Window: win, Note: "the event ledger is not readable on this platform"}, false))
				}
				sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"window":             win,
				"definition_version": DefinitionVersion,
				"readings":           keep(list),
				"note":               "LAW-8: numbers come only from the system. A window over 31 days computes only the law readings asked for.",
			})
			return
		}
		ctx, cancel := context.WithTimeout(withWanted(r.Context(), names), 30*time.Second)
		defer cancel()
		var d eventlog.DB
		if db != nil {
			d = db()
		}
		var p Prom
		if prom != nil {
			p = prom()
		}
		compare := q.Get("compare") == "1"
		var list, prevList []Reading
		var err, prevErr error
		prevWin := ClosedWindow(win.From, days)
		if compare {
			// The window before is computed beside the current one, so a
			// comparison costs about the time of one readout.
			var wg sync.WaitGroup
			wg.Add(1)
			safego.Go("evalreadings.compare", func() {
				defer wg.Done()
				prevList, prevErr = cache.readings(ctx, d, p, lk, prevWin)
			})
			list, err = cache.readings(ctx, d, p, lk, win)
			wg.Wait()
			if err == nil {
				err = prevErr
			}
		} else {
			list, err = cache.readings(ctx, d, p, lk, win)
		}
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return
		}
		goals := targets(ctx)
		list = withGoals(keep(list), goals)
		if compare {
			writeJSON(w, http.StatusOK, map[string]any{
				"window":             win,
				"previous_window":    prevWin,
				"definition_version": DefinitionVersion,
				"readings":           Compare(list, withGoals(withOwners(prevList), goals)),
				"note":               "LAW-8: numbers come only from the system. prev and delta are the same reading over the window before; absent there means the reading had no row then.",
			})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"window":             win,
			"definition_version": DefinitionVersion,
			"readings":           list,
			"note":               "LAW-8: numbers come only from the system. unmeasured = no records; too_few = fewer samples than min_samples, no percentile given.",
		})
	}
}

// longAsk says whether q may read a window over 31 days: name holds only
// LongNames, and neither compare nor series is asked.
func longAsk(q url.Values) bool {
	if q.Get("compare") == "1" || q.Get("series") != "" {
		return false
	}
	any := false
	for _, n := range strings.Split(q.Get("name"), ",") {
		if n = strings.TrimSpace(n); n == "" {
			continue
		}
		if !LongNames[n] {
			return false
		}
		any = true
	}
	return any
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
