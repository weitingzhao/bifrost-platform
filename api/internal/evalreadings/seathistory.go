package evalreadings

import "context"

// seatsUnread is the note of a reading left without a value by withoutSeats.
const seatsUnread = "the seats' earlier sessions are still being read from the roster's history: no value until they are, so a window reads the same whenever it is asked"

// withoutSeats leaves the readings that put sessions on seats without a
// value, one row a name, and marks the readout partial, so it is computed
// again soon. The roster's history is read in the background after a start;
// until then a session that sat a seat before reads as no seat's, and the
// counts came out too low and said ok (2026-12-10 04:36 CT: audit_conclusions
// had no row for a week that held three). Rows already unmeasured stay.
func withoutSeats(ctx context.Context, rs []Reading) []Reading {
	if st := statsOf(ctx); st != nil {
		st.seatsUnread.Store(true)
	}
	out := rs[:0:0]
	done := map[string]bool{}
	for _, r := range rs {
		if !r.Definition.bySeat || r.Status == StatusUnmeasured {
			out = append(out, r)
			continue
		}
		if done[r.Name] {
			continue
		}
		done[r.Name] = true
		out = append(out, Reading{Name: r.Name, Unit: r.Unit, Status: StatusTooFew, Window: r.Window,
			Definition: r.Definition, Provenance: r.Provenance, Note: seatsUnread})
	}
	return out
}
