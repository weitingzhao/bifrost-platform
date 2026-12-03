package wallrefusal

import (
	"context"
	"fmt"
	"testing"
	"time"
)

// 2026-12-03: gates kept no record of what they turned away, so a gate's
// ninety-day record (LAW-17 四) read unmeasured. These hold the record's shape.

func TestMarkNamesTheWallOnlyInsideARequest(t *testing.T) {
	Mark(context.Background(), "foundation.role-required") // no slot: nothing to write, no panic
	ctx := With(context.Background())
	if Marked(ctx) != "" {
		t.Fatal("a fresh slot names no wall")
	}
	Mark(ctx, "Not A Wall Id")
	if Marked(ctx) != "" {
		t.Fatal("an id that is not a wall id is ignored")
	}
	Mark(ctx, "foundation.role-required")
	if got := Marked(ctx); got != "foundation.role-required" {
		t.Fatalf("Marked = %q", got)
	}
}

func TestCounterFoldsAMinuteIntoOneRowPerKey(t *testing.T) {
	c := NewCounter()
	t0 := time.Date(2026, 12, 3, 4, 0, 0, 0, time.UTC)
	k := Key{Wall: "foundation.role-required", Actor: "anonymous", Route: "GET /api/v1/x", Status: 401}
	for i := 0; i < 3; i++ {
		c.Observe(k, t0.Add(time.Duration(i)*time.Second))
	}
	c.Observe(Key{Wall: RouteWall("POST /api/v1/y"), Actor: "seat-a", Route: "POST /api/v1/y", Status: 403}, t0)
	rows := c.Drain()
	if len(rows) != 2 {
		t.Fatalf("rows = %d, want 2", len(rows))
	}
	r := rows[0]
	if r.Wall != "foundation.role-required" || r.Count != 3 || !r.First.Equal(t0) || !r.Last.Equal(t0.Add(2*time.Second)) {
		t.Fatalf("row = %+v", r)
	}
	for _, r := range rows {
		if !valid(r) {
			t.Fatalf("row not valid: %+v", r)
		}
	}
	if len(c.Drain()) != 0 {
		t.Fatal("Drain empties the counter")
	}
}

func TestCounterPastItsBoundCountsUnderOverflow(t *testing.T) {
	c := NewCounter()
	t0 := time.Now()
	for i := 0; i < maxKeys+5; i++ {
		c.Observe(Key{Wall: "w", Actor: fmt.Sprintf("a%d", i), Route: "GET /x", Status: 401}, t0)
	}
	rows := c.Drain()
	if len(rows) != maxKeys+1 {
		t.Fatalf("rows = %d, want %d", len(rows), maxKeys+1)
	}
	var over int
	for _, r := range rows {
		if r.Wall == Overflow {
			over = r.Count
			if !valid(r) {
				t.Fatalf("overflow row not valid: %+v", r)
			}
		}
	}
	if over != 5 {
		t.Fatalf("overflow count = %d, want 5", over)
	}
}

func TestOnlyGateStatusesAreRefusals(t *testing.T) {
	for status, want := range map[int]bool{401: true, 403: true, 413: true, 429: true, 400: false, 404: false, 409: false, 500: false, 503: false} {
		if Refused(status) != want {
			t.Errorf("Refused(%d) = %v", status, !want)
		}
	}
}

func TestBodyPassesTheDeclaredVocabulary(t *testing.T) {
	t0 := time.Date(2026, 12, 3, 4, 0, 0, 0, time.UTC)
	r := Row{Key: Key{Wall: "assembly.proposers-only", Actor: "reporter", Route: "POST /api/v1/agentrt/plan/proposals", Status: 403}, Count: 2, First: t0, Last: t0}
	b := Body(r)
	if b["subject"] != r.Wall || b["ref"] != Ref || b["first_at"] != "2026-12-03T04:00:00Z" {
		t.Fatalf("body = %v", b)
	}
	bad := r
	bad.Status = 400
	if valid(bad) {
		t.Fatal("a 400 is not a gate's refusal")
	}
}
