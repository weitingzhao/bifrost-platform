package uicheck_test

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/uicheck"
)

// Origin: R0E (Foundation, 11-24; CI line 11-25). ui's main moved the console's
// CI with it, and a ui change that broke the console went red on the next
// platform commit (TD-588's two false regressions). The stable pin moves only
// when the console passes with the new ui; a red check leaves it.
type world struct {
	ui, platform string
	pin          uicheck.Pin
	has          bool
	status       map[string]string
	ensured      []string
	gone         map[string]bool
}

func (w *world) check() *uicheck.Check {
	return &uicheck.Check{
		UIHead:       func(context.Context) (string, error) { return w.ui, nil },
		PlatformHead: func(context.Context) (string, error) { return w.platform, nil },
		Version:      func(_ context.Context, c string) (string, error) { return "0.72." + c[:1], nil },
		Pin:          func(context.Context) (uicheck.Pin, bool, error) { return w.pin, w.has, nil },
		SetPin:       func(_ context.Context, p uicheck.Pin) error { w.pin, w.has = p, true; return nil },
		Ensure: func(_ context.Context, platform, ui string) (string, error) {
			name := "ui-check-" + ui[:12] + "-" + platform[:8]
			w.ensured = append(w.ensured, name)
			return name, nil
		},
		Status: func(_ context.Context, run string) (string, error) {
			if w.gone[run] {
				return "", uicheck.ErrNoRun
			}
			return w.status[run], nil
		},
		Now: func() time.Time { return time.Date(2026, 11, 25, 19, 0, 0, 0, time.UTC) },
	}
}

const (
	uiA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	uiB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	plt = "1111111111111111111111111111111111111111"
)

func pass(t *testing.T, c *uicheck.Check) string {
	t.Helper()
	did, err := c.Pass(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return did
}

func TestAGreenCheckMovesThePinAndARedOneLeavesIt(t *testing.T) {
	w := &world{ui: uiA, platform: plt, pin: uicheck.Pin{Commit: uiB}, has: true, status: map[string]string{}}
	c := w.check()
	if did := pass(t, c); !strings.HasPrefix(did, "started ") || len(w.ensured) != 1 {
		t.Fatalf("a new ui head starts one check: %q %v", did, w.ensured)
	}
	run := w.ensured[0]
	if did := pass(t, c); did != "" || w.pin.Commit != uiB {
		t.Fatalf("a running check moves nothing: %q %+v", did, w.pin)
	}
	w.status[run] = "Failed"
	if did := pass(t, c); did != "blocked "+run || w.pin.Commit != uiB || w.pin.BlockedCommit != uiA || w.pin.BlockedRun != run {
		t.Fatalf("a red check leaves the pin and records the block: %q %+v", did, w.pin)
	}
	// Nothing again until ui's main moves, also after a restart.
	if did := pass(t, c); did != "" || len(w.ensured) != 1 {
		t.Fatalf("a blocked head is not checked again: %q %v", did, w.ensured)
	}
	if did := pass(t, w.check()); did != "" || len(w.ensured) != 1 {
		t.Fatalf("a restarted loop does not check a blocked head again: %q %v", did, w.ensured)
	}
	// Positive control: ui moves on and the console passes with it.
	w.ui = uiB[:39] + "c"
	pass(t, c)
	run = w.ensured[len(w.ensured)-1]
	w.status[run] = "Succeeded"
	if did := pass(t, c); !strings.HasPrefix(did, "moved ") || w.pin.Commit != w.ui || w.pin.Run != run || w.pin.Version != "0.72.b" || w.pin.At == "" {
		t.Fatalf("a green check moves the pin: %q %+v", did, w.pin)
	}
	if did := pass(t, c); did != "" {
		t.Fatalf("a pinned head is left alone: %q", did)
	}
}

func TestTheFirstCheckRunsWithNoPinAndAGoneRunIsStartedAgain(t *testing.T) {
	w := &world{ui: uiA, platform: plt, status: map[string]string{}, gone: map[string]bool{}}
	c := w.check()
	pass(t, c)
	w.gone[w.ensured[0]] = true
	if did := pass(t, c); did != "" {
		t.Fatalf("a gone run: %q", did)
	}
	if pass(t, c); len(w.ensured) != 2 {
		t.Fatalf("a gone run is started again: %v", w.ensured)
	}
}

func TestAnUnwiredCheckDoesNothing(t *testing.T) {
	var c *uicheck.Check
	if did, err := c.Pass(context.Background()); did != "" || err != nil {
		t.Fatal(did, err)
	}
}

// Origin: R0E de-duplication (2026-11-25): the ui push's own platform run is
// taken as the check; a red one of those may be a flake, so the commit is
// checked again with a run of the loop's own before it is kept off the pin.
func TestARedPushRunIsCheckedAgainBeforeTheCommitIsBlocked(t *testing.T) {
	w := &world{ui: uiA, platform: plt, pin: uicheck.Pin{Commit: uiB}, has: true, status: map[string]string{}}
	c := w.check()
	pushed := true
	c.Ensure = func(_ context.Context, platform, ui string) (string, error) {
		if pushed {
			w.ensured = append(w.ensured, "ci-platform-push")
			return "ci-platform-push", nil
		}
		name := "ui-check-" + ui[:12] + "-" + platform[:8]
		w.ensured = append(w.ensured, name)
		return name, nil
	}
	c.Own = func(_ context.Context, run string) bool { return strings.HasPrefix(run, "ui-check-") }
	pass(t, c)
	w.status["ci-platform-push"] = "Failed"
	pushed = false
	if did := pass(t, c); did != "" || w.pin.BlockedCommit != "" {
		t.Fatalf("a red push run blocks nothing: %q %+v", did, w.pin)
	}
	pass(t, c)
	own := w.ensured[len(w.ensured)-1]
	if !strings.HasPrefix(own, "ui-check-") {
		t.Fatalf("the commit is checked again with an own run: %v", w.ensured)
	}
	// Positive control: the own run's red does block, and its maker is told.
	var told []string
	c.Notify = func(_ context.Context, ui, run, stable string) { told = append(told, ui, run, stable) }
	w.status[own] = "Failed"
	if did := pass(t, c); did != "blocked "+own || w.pin.BlockedCommit != uiA {
		t.Fatalf("an own red run blocks: %q %+v", did, w.pin)
	}
	if len(told) != 3 || told[0] != uiA || told[1] != own || told[2] != uiB {
		t.Fatalf("the block is told once, with the run and the commit the pin stays at: %v", told)
	}
}

type emitted struct {
	kind   string
	fields map[string]any
}

// Origin: R0E s7 could not be read on 2026-12-02: the pin's moves and blocks
// were only in the process log, so whether a console red in a week was ui
// drift had no record. A move and a block are each said once, with the ui
// commit, the run, the platform head the check ran with and when the loop
// first saw the head.
func TestAMoveAndABlockAreEachEmittedOnceWithTheirFields(t *testing.T) {
	w := &world{ui: uiA, platform: plt, pin: uicheck.Pin{Commit: uiB}, has: true, status: map[string]string{}}
	c := w.check()
	clock := time.Date(2026, 12, 2, 9, 0, 0, 0, time.UTC)
	c.Now = func() time.Time { clock = clock.Add(time.Minute); return clock }
	var got []emitted
	c.Emit = func(_ context.Context, kind string, f map[string]any) { got = append(got, emitted{kind, f}) }

	pass(t, c) // started at 09:01
	run := w.ensured[0]
	w.status[run] = "Failed"
	pass(t, c)
	pass(t, c) // a blocked head is not said again
	if len(got) != 1 || got[0].kind != uicheck.Blocked {
		t.Fatalf("one block: %+v", got)
	}
	b := got[0].fields
	if b["ui_commit"] != uiA || b["run"] != run || b["platform_commit"] != plt || b["stable_commit"] != uiB ||
		b["head_seen_at"] != "2026-12-02T09:01:00Z" || b["blocked_at"] != "2026-12-02T09:02:00Z" {
		t.Fatalf("block fields: %+v", b)
	}

	w.ui = uiB[:39] + "c"
	pass(t, c) // started at 09:04 (the blocked pass read no clock)
	run = w.ensured[len(w.ensured)-1]
	w.status[run] = "Succeeded"
	pass(t, c)
	if len(got) != 2 || got[1].kind != uicheck.Moved {
		t.Fatalf("one move after the block: %+v", got)
	}
	m := got[1].fields
	if m["ui_commit"] != w.ui || m["run"] != run || m["platform_commit"] != plt || m["version"] != "0.72.b" ||
		m["head_seen_at"] != "2026-12-02T09:03:00Z" || m["moved_at"] != "2026-12-02T09:04:00Z" {
		t.Fatalf("move fields: %+v", m)
	}
	if _, ok := m["stable_commit"]; ok {
		t.Fatalf("a move carries no stable_commit: %+v", m)
	}
	pass(t, c)
	if len(got) != 2 {
		t.Fatalf("a pinned head says nothing: %+v", got)
	}
}

// Origin: R0E s7 (2026-12-02): the lag from a ui head to the pin counts a
// check started again (a gone run) from the first time the loop saw the head.
func TestACheckStartedAgainKeepsTheHeadsFirstSeenTime(t *testing.T) {
	w := &world{ui: uiA, platform: plt, status: map[string]string{}, gone: map[string]bool{}}
	c := w.check()
	clock := time.Date(2026, 12, 2, 9, 0, 0, 0, time.UTC)
	c.Now = func() time.Time { clock = clock.Add(time.Minute); return clock }
	var got []emitted
	c.Emit = func(_ context.Context, kind string, f map[string]any) { got = append(got, emitted{kind, f}) }
	c.Ensure = func(_ context.Context, platform, ui string) (string, error) {
		name := fmt.Sprintf("ui-check-%s-%d", ui[:12], len(w.ensured))
		w.ensured = append(w.ensured, name)
		return name, nil
	}
	pass(t, c) // seen 09:01
	w.gone[w.ensured[0]] = true
	pass(t, c)
	pass(t, c) // started again 09:02
	w.status[w.ensured[1]] = "Succeeded"
	pass(t, c)
	if len(got) != 1 || got[0].fields["head_seen_at"] != "2026-12-02T09:01:00Z" {
		t.Fatalf("the first sight is kept: %+v", got)
	}
	if _, ok := got[0].fields["stable_commit"]; ok {
		t.Fatalf("a move carries no stable_commit: %+v", got[0].fields)
	}
}

// Origin: R0E s7 (2026-12-02): Emit is optional; unwired, the loop moves and
// blocks the pin exactly as before.
func TestANilEmitChangesNothing(t *testing.T) {
	w := &world{ui: uiA, platform: plt, pin: uicheck.Pin{Commit: uiB}, has: true, status: map[string]string{}}
	c := w.check()
	pass(t, c)
	w.status[w.ensured[0]] = "Failed"
	if did := pass(t, c); did != "blocked "+w.ensured[0] || w.pin.BlockedCommit != uiA {
		t.Fatalf("blocked without Emit: %q %+v", did, w.pin)
	}
	w.ui = uiB[:39] + "c"
	pass(t, c)
	w.status[w.ensured[1]] = "Succeeded"
	if did := pass(t, c); !strings.HasPrefix(did, "moved ") || w.pin.Commit != w.ui {
		t.Fatalf("moved without Emit: %q %+v", did, w.pin)
	}
}
