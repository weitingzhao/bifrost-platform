package coord

// How old a seat's status may be before it reads as stale, and how recently
// a line without one must have moved to count as active, said by the
// platform beside the statuses so a page reads them instead of keeping its
// own copy (LAW-8).

import "time"

const (
	// SeatStatusStaleAfter is how old a status may be and still read as current.
	SeatStatusStaleAfter = 2 * time.Hour
	// LineActiveWithin is how recently a line without a status must have
	// beaten, committed or reported to count as active.
	LineActiveWithin = 24 * time.Hour
)

// SeatThresholds is the thresholds block of GET /seats.
type SeatThresholds struct {
	StaleAfterMinutes int `json:"stale_after_minutes"`
	LineActiveHours   int `json:"line_active_hours"`
}

// Thresholds is the block GET /seats answers with.
func Thresholds() SeatThresholds {
	return SeatThresholds{StaleAfterMinutes: int(SeatStatusStaleAfter / time.Minute), LineActiveHours: int(LineActiveWithin / time.Hour)}
}

// SeatRow is a status as GET /seats lists it: its age at the read and
// whether that is past SeatStatusStaleAfter.
type SeatRow struct {
	SeatStatusRecord
	AgeMinutes int  `json:"age_minutes"`
	Stale      bool `json:"stale"`
}

// SeatRows dates each status at now.
func SeatRows(recs []SeatStatusRecord, now time.Time) []SeatRow {
	out := make([]SeatRow, 0, len(recs))
	for _, r := range recs {
		age := now.Sub(r.At)
		if age < 0 {
			age = 0
		}
		out = append(out, SeatRow{SeatStatusRecord: r, AgeMinutes: int(age / time.Minute), Stale: age > SeatStatusStaleAfter})
	}
	return out
}
