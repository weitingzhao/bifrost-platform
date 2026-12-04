package ledger

import (
	"context"
	"testing"
	"time"
)

// Origin 2026-12-04: the Console's #brief line plan could not show how long
// an item had gone without an update (only since and version), nor the
// window an unmeasured item's reason names (m_01M91P44WSD9GTB0J2AGE738YA).
// An item written twice reads since the first write, changed_at the second;
// the line carries window_days from its evidence.
func TestItemChangedAtAndLineWindowDays(t *testing.T) {
	line := "3-4-verify-release-ci"
	first := time.Date(2026, 11, 20, 0, 0, 0, 0, time.UTC)
	second := first.Add(10 * 24 * time.Hour)
	v1 := Version{Entry: Entry{ID: line + "/I18", Line: line, Kind: KindItem, Title: "walls", Work: []string{"LANE-CI-WALLS"}}, Version: 1, At: first}
	v2 := v1
	v2.Version, v2.At = 2, second
	latest := map[string]Version{v2.ID: v2}
	all := map[string][]Version{v2.ID: {v1, v2}}

	d := Routes{Evidence: Evidence{WindowDays: 90}}.detail(context.Background(), line, latest, all, nil)

	if d.WindowDays != 90 {
		t.Fatalf("window_days = %d, want 90", d.WindowDays)
	}
	if len(d.Items) != 1 {
		t.Fatalf("items = %+v", d.Items)
	}
	it := d.Items[0]
	if !it.Since.Equal(first) || !it.ChangedAt.Equal(second) {
		t.Fatalf("since %v changed_at %v, want %v and %v", it.Since, it.ChangedAt, first, second)
	}
	if it.Status != StateUnknown {
		t.Fatalf("an item with no commit in the window reads %s", it.Status)
	}
}
