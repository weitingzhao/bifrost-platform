package coord_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
)

// Origin: 2026-12-01, Console kept its own 120-minute and 24-hour thresholds
// for seat statuses; GET /seats now says them and dates each status. A
// status just past two hours is stale, one just inside is not (its control),
// and the row keeps the status fields flat beside the new ones.
func TestSeatRowsSayAgeAndStaleness(t *testing.T) {
	now := time.Date(2026, 12, 1, 22, 0, 0, 0, time.UTC)
	recs := []coord.SeatStatusRecord{
		{Seat: "thread:local_a", At: now.Add(-121 * time.Minute), SeatStatus: coord.SeatStatus{Goal: "g"}},
		{Seat: "thread:local_b", At: now.Add(-119 * time.Minute)},
		{Seat: "thread:local_c", At: now.Add(time.Minute)},
	}
	rows := coord.SeatRows(recs, now)
	if !rows[0].Stale || rows[0].AgeMinutes != 121 || rows[1].Stale || rows[1].AgeMinutes != 119 || rows[2].Stale || rows[2].AgeMinutes != 0 {
		t.Fatalf("rows: %+v", rows)
	}
	b, err := json.Marshal(rows[0])
	ok2(t, err)
	for _, want := range []string{`"seat":"thread:local_a"`, `"goal":"g"`, `"age_minutes":121`, `"stale":true`} {
		if !strings.Contains(string(b), want) {
			t.Fatalf("%s lacks %s", b, want)
		}
	}
	if th := coord.Thresholds(); th.StaleAfterMinutes != 120 || th.LineActiveHours != 24 {
		t.Fatalf("thresholds: %+v", th)
	}
	if rows := coord.SeatRows(nil, now); rows == nil || len(rows) != 0 {
		t.Fatalf("no statuses: %#v, want an empty list (JSON [])", rows)
	}
}
