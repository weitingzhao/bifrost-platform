package evalreadings

import (
	"log/slog"
	"strings"
	"time"
)

// stepTimer times the steps of one ledger readout. A weekly readout on STG
// took 8 to 12 s with no single ledger read over slowReadAfter, so the time
// is spread over the steps; done logs, in order, the steps that took over
// stepLogAfter when the whole took over readoutLogAfter. A readout that
// failed part way logs the unfinished step as after_last_mark.
type stepTimer struct {
	w           Window
	start, last time.Time
	steps       []string
}

const (
	stepLogAfter    = 500 * time.Millisecond
	readoutLogAfter = 3 * time.Second
)

func newStepTimer(w Window) *stepTimer {
	now := time.Now()
	return &stepTimer{w: w, start: now, last: now}
}

// mark ends the step named name, which began at the previous mark.
func (t *stepTimer) mark(name string) {
	now := time.Now()
	if d := now.Sub(t.last); d > stepLogAfter {
		t.steps = append(t.steps, name+"="+d.Round(10*time.Millisecond).String())
	}
	t.last = now
}

func (t *stepTimer) done() {
	if d := time.Since(t.last); d > stepLogAfter {
		t.steps = append(t.steps, "after_last_mark="+d.Round(10*time.Millisecond).String())
	}
	if total := time.Since(t.start); total > readoutLogAfter {
		slog.Info("evalreadings: slow ledger steps", "from", t.w.From, "to", t.w.To,
			"seconds", total.Seconds(), "steps", strings.Join(t.steps, " "))
	}
}
