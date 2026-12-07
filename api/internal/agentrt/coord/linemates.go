package coord

import "sort"

// LineMates are the lines (seat ids) each thread sits for, by actor id: the
// seats it sits and, for a temporary visit, the seat it works for
// (works_for), rows not ended, as the roster gives them. A task sent from a
// line is that line's to judge: any thread that sits the same line gives its
// verdict, cancel, withdrawal or new priority, not only the thread that sent
// it (task m_01M9769N8QFK66M5DTCYBHMX2S, 2026-12-06: 10-cockpit's project
// manager, a temporary seat working for it, checks deliveries but its
// verdicts did not count, so each went back through the line's owner). The
// ledger lets the same threads write the line's entries
// (ledger.WritableLines).
type LineMates map[string][]string

// Share says a and b sit one line: the same thread, or two threads whose
// lines meet. A thread the roster does not list shares no line.
func (m LineMates) Share(a, b string) bool {
	if a == b {
		return true
	}
	for _, x := range m[a] {
		for _, y := range m[b] {
			if x == y {
				return true
			}
		}
	}
	return false
}

// Peers are the other threads that share a line with actor, sorted.
func (m LineMates) Peers(actor string) []string {
	var out []string
	for th := range m {
		if th != actor && m.Share(actor, th) {
			out = append(out, th)
		}
	}
	sort.Strings(out)
	return out
}
