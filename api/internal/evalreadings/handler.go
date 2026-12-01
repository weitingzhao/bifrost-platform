package evalreadings

import (
	"context"
	"encoding/json"
	"net/http"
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
// ended (1 to 31, default 7); to (YYYY-MM-DD, a day that has ended) is the
// window's last day instead of yesterday. name keeps only the readings of
// those names (comma-separated). series=day answers one reading per day of the
// window for the named readings (Series).
// compare=1 sets each reading beside the window just before it (Compare). db
// and prom are read per request; nil leaves their readings unmeasured. tasks
// names a failed CI run's failed tasks; nil leaves them unrecorded. read is a
// commit's message, for wall_blocks' seats; nil leaves every seat unknown.
// domainOf names a session's domain for the line_* readings; nil leaves every
// line unknown.
func Handler(db func() eventlog.DB, prom func() Prom, tasks FailedTasks, read CommitMessage, domainOf DomainOf, now func() time.Time) http.HandlerFunc {
	if now == nil {
		now = time.Now
	}
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		days := 7
		if v := q.Get("days"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < 1 || n > 31 {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "days is 1 to 31"})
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
			ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
			defer cancel()
			var d eventlog.DB
			if db != nil {
				d = db()
			}
			list, err := Series(ctx, d, tasks, read, domainOf, win, keep)
			if err != nil {
				writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"window":             win,
				"series":             "day",
				"definition_version": DefinitionVersion,
				"readings":           list,
				"note":               "LAW-8: numbers come only from the system. One reading per day; each carries its own day's window. A series reads the event ledger only: readings from Prometheus are not in it.",
			})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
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
				prevList, prevErr = Compute(ctx, d, p, tasks, read, domainOf, prevWin)
			})
			list, err = Compute(ctx, d, p, tasks, read, domainOf, win)
			wg.Wait()
			if err == nil {
				err = prevErr
			}
		} else {
			list, err = Compute(ctx, d, p, tasks, read, domainOf, win)
		}
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return
		}
		list = keep(list)
		if compare {
			writeJSON(w, http.StatusOK, map[string]any{
				"window":             win,
				"previous_window":    prevWin,
				"definition_version": DefinitionVersion,
				"readings":           Compare(list, prevList),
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

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
