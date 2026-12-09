package evalreadings

import (
	"errors"
	"testing"
	"time"
)

// Origin: 2026-12-03, line_out_of_domain reads a path's owner from the map
// for every changed path of every agent commit; reading a repository's
// owner tables per path would read the kept tables thousands of times a
// readout. One repository's tables are read once per TTL, a path answers
// its domains and whether the map covers it, and a failed read is not kept.
func TestMemoPathOwnerReadsARepositoryOncePerTTL(t *testing.T) {
	now := time.Date(2026, 12, 3, 8, 0, 0, 0, time.UTC)
	reads, asked := 0, 0
	fail := false
	lookup := func(repo string) (func(string) ([]string, bool), error) {
		reads++
		if fail {
			return nil, errors.New("kept store down")
		}
		return func(p string) ([]string, bool) {
			asked++
			if p == "api/internal/x/a.go" {
				return []string{"foundation"}, true
			}
			return nil, false
		}, nil
	}
	of := MemoPathOwner(lookup, func() time.Time { return now })
	d, ok, err := of("bifrost-platform", "api/internal/x/a.go")
	if err != nil || !ok || len(d) != 1 || d[0] != "foundation" {
		t.Fatalf("covered path: %v %v %v", d, ok, err)
	}
	if _, ok, _ := of("bifrost-platform", "nowhere/b.go"); ok || reads != 1 {
		t.Fatalf("uncovered path: perceived %v, reads %d", ok, reads)
	}
	// 2026-12-09: the map searches its whole table for each path; the same path asked again is kept.
	if d, ok, _ := of("bifrost-platform", "api/internal/x/a.go"); !ok || len(d) != 1 || asked != 2 {
		t.Fatalf("asked again: %v %v, the map asked %d times", d, ok, asked)
	}
	now = now.Add(pathOwnerTTL + time.Second)
	fail = true
	if _, _, err := of("bifrost-platform", "api/internal/x/a.go"); err == nil || reads != 2 {
		t.Fatalf("after the TTL the tables are read again: err %v, reads %d", err, reads)
	}
	fail = false
	if _, ok, err := of("bifrost-platform", "api/internal/x/a.go"); err != nil || !ok || reads != 3 {
		t.Fatalf("a failed read is not kept: %v %v reads %d", ok, err, reads)
	}
}
