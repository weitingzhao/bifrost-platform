package evalreadings

import (
	"context"
	"fmt"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Latest returns a lookup of one reading's value over the last day that has
// ended, the same window GET /readings/evaluation?days=1 answers. A name read
// with labels takes the row without labels; when every row carries labels the
// lookup says so instead of picking one; labels pick the row whose labels
// include every one given. ok is false with a nil error when the
// name is not a reading. The computation shares the readout's cache rules.
func Latest(db func() eventlog.DB, prom func() Prom, lk Lookups, now func() time.Time) func(ctx context.Context, name string, labels map[string]string) (float64, bool, error) {
	if now == nil {
		now = time.Now
	}
	cache := newResultCache(now)
	cache.warm(db, prom, lk, func() []Window { return []Window{ClosedWindow(now(), 1)} })
	return func(ctx context.Context, name string, labels map[string]string) (float64, bool, error) {
		var d eventlog.DB
		if db != nil {
			d = db()
		}
		var p Prom
		if prom != nil {
			p = prom()
		}
		list, err := cache.readings(ctx, d, p, lk, ClosedWindow(now(), 1))
		if err != nil {
			return 0, false, err
		}
		return pick(list, name, labels)
	}
}

func pick(list []Reading, name string, labels map[string]string) (float64, bool, error) {
	labelled := 0
	for _, r := range list {
		if r.Name != name {
			continue
		}
		if len(labels) > 0 {
			if !hasLabels(r.Labels, labels) {
				labelled++
				continue
			}
		} else if len(r.Labels) > 0 {
			labelled++
			continue
		}
		if r.Value == nil {
			return 0, false, fmt.Errorf("%s is %s over the last ended day", name, r.Status)
		}
		return *r.Value, true, nil
	}
	if labelled > 0 && len(labels) > 0 {
		return 0, false, fmt.Errorf("%s has %d rows and none with the labels %v", name, labelled, labels)
	}
	if labelled > 0 {
		return 0, false, fmt.Errorf("%s has %d rows, each with labels; name the row's labels in the reading", name, labelled)
	}
	return 0, false, nil
}

func hasLabels(have, want map[string]string) bool {
	for k, v := range want {
		if have[k] != v {
			return false
		}
	}
	return true
}
