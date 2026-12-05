package ledger

import (
	"net/http"
	"strconv"
	"time"
	_ "time/tzdata" // the Owner's zone, whatever the image carries
)

// maxDailyDays caps ?days= (the lineage keeps 90 days of commits).
const maxDailyDays = 31

// DayView is one Chicago day of a line (or of all lines), computed from the
// commits' own reach times and the ledger's own writes; nothing is kept for
// it. An item's state history is not kept, so a day says what reached PROD
// and which items that finished, not every state change.
type DayView struct {
	// Day is the Chicago date (YYYY-MM-DD).
	Day string `json:"day"`
	// CommitsReachedProd counts the commits the line's items name whose first
	// PROD release (or the successful apply of their plan) fell on Day.
	CommitsReachedProd int `json:"commits_reached_prod"`
	// ItemsDone counts the items whose last named commit reached PROD on Day,
	// every one of their commits being live by then.
	ItemsDone int `json:"items_done"`
	// EntriesWritten counts the line's ledger versions written on Day.
	EntriesWritten int `json:"entries_written"`
}

// daysParam reads ?days= (0: no daily rows), capped at maxDailyDays.
func daysParam(r *http.Request) int {
	n, err := strconv.Atoi(r.URL.Query().Get("days"))
	if err != nil || n <= 0 {
		return 0
	}
	return min(n, maxDailyDays)
}

func chicago() *time.Location {
	if loc, err := time.LoadLocation("America/Chicago"); err == nil {
		return loc
	}
	return time.UTC
}

// reachedAt is when a commit took effect (zero: not yet).
func reachedAt(c Commit) time.Time {
	switch {
	case c.ProdAt.IsZero():
		return c.AppliedAt
	case c.AppliedAt.IsZero() || c.ProdAt.Before(c.AppliedAt):
		return c.ProdAt
	}
	return c.AppliedAt
}

// daily is the last n Chicago days of line ("" for every line), oldest
// first, ending today.
func daily(line string, n int, now time.Time, latest map[string]Version, all map[string][]Version, commits []Commit) []DayView {
	if n <= 0 {
		return nil
	}
	loc := chicago()
	today := now.In(loc)
	start := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, loc).AddDate(0, 0, -(n - 1))
	out := make([]DayView, n)
	index := map[string]int{}
	for i := range out {
		day := start.AddDate(0, 0, i).Format(time.DateOnly)
		out[i].Day, index[day] = day, i
	}
	slot := func(t time.Time) (int, bool) {
		if t.IsZero() {
			return 0, false
		}
		i, ok := index[t.In(loc).Format(time.DateOnly)]
		return i, ok
	}
	counted := map[string]bool{}
	for id, v := range latest {
		if line != "" && v.Line != line {
			continue
		}
		for _, w := range all[id] {
			if i, ok := slot(w.At); ok {
				out[i].EntriesWritten++
			}
		}
		e := v.Entry
		if e.Kind != KindItem || e.Dropped != "" || e.HandedTo != nil {
			continue
		}
		var last time.Time
		live, total := 0, 0
		for _, c := range commits {
			if !names(e, c) {
				continue
			}
			total++
			at := reachedAt(c)
			if at.IsZero() {
				continue
			}
			live++
			if at.After(last) {
				last = at
			}
			if key := c.Repo + "@" + c.SHA; !counted[key] {
				counted[key] = true
				if i, ok := slot(at); ok {
					out[i].CommitsReachedProd++
				}
			}
		}
		if total > 0 && live == total {
			if i, ok := slot(last); ok {
				out[i].ItemsDone++
			}
		}
	}
	return out
}
