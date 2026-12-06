package coord

import (
	"encoding/json"
	"sort"
	"strings"

	writer "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// RosterPrefix addresses a seat by its roster id or name; the platform
// resolves it to the thread that sits the seat now, or to its liaison's, so
// every client (the MCP, the Console, Codex) mails a seat the same way.
const RosterPrefix = "roster:"

// ResolveAddress gives the actor a letter addressed to goes to: roster:<seat>
// resolves through the roster's addresses; any other address is itself.
func (r Roster) ResolveAddress(to string) (string, error) {
	if !strings.HasPrefix(to, RosterPrefix) {
		return to, nil
	}
	seat := strings.TrimSpace(strings.TrimPrefix(to, RosterPrefix))
	if len(r.Addresses) == 0 {
		return "", eventlog.Invalid("%s: the roster is not read yet; address the thread", to)
	}
	thread, ok := r.Addresses[seat]
	if !ok || writer.KindOf(thread) == "" {
		return "", eventlog.Invalid("%s: no seat with that id or name has a thread to write to", to)
	}
	return thread, nil
}

// Reach is the thread a letter addressed to addr reaches now, read as
// send_message reads it: roster:<seat> through the roster, then a thread a
// seat moved away from to its successor. A seat the roster cannot resolve
// (not read yet, or nobody sits it) stays as written.
func (r Roster) Reach(addr string) string {
	to, err := r.ResolveAddress(addr)
	if err != nil {
		return addr
	}
	to, _ = r.Forward(to, "note")
	return to
}

// Reaching is Reach with the roster read at each call (the bus's
// subscription rows, which address seats); without a roster an address is
// itself.
func Reaching(roster func() Roster) func(string) string {
	return func(addr string) string {
		if roster == nil {
			return addr
		}
		return roster().Reach(addr)
	}
}

// TeamPrefix addresses the seats that report to a seat: team:<seat id or
// name> goes to each of its direct reports' threads, one letter each.
const TeamPrefix = "team:"

// UpAddress goes to the seat the sender's seat reports to.
const UpAddress = "up"

// Fans says the address is one the platform resolves through the roster.
func Fans(to string) bool {
	return strings.HasPrefix(to, TeamPrefix) || to == UpAddress
}

// WithVia marks a fanned letter with the address it was sent to (via:
// team:<seat> or up), so each receiver can tell a letter to its team from
// one to itself. Only a v1 envelope (a JSON object with v 1, type and
// summary, as the MCP send_message writes) carries it; any other body is
// given back unchanged.
func WithVia(body []byte, via string) []byte {
	var env map[string]json.RawMessage
	if json.Unmarshal(body, &env) != nil || string(env["v"]) != "1" || env["type"] == nil || env["summary"] == nil {
		return body
	}
	v, err := json.Marshal(via)
	if err != nil {
		return body
	}
	env["via"] = v
	out, err := json.Marshal(env)
	if err != nil {
		return body
	}
	return out
}

// Recipients gives the actors a letter from the sender addressed to goes
// to: team:<seat> its direct reports' threads (the sender left out), up
// the thread of the seat the sender's seat reports to (the Owner when it
// reports to owner), roster:<seat> as ResolveAddress, any other address
// itself. An address that resolves to nobody is refused with why.
func (r Roster) Recipients(to, from string) ([]string, error) {
	switch {
	case strings.HasPrefix(to, TeamPrefix):
		if len(r.ReportsTo) == 0 {
			return nil, eventlog.Invalid("%s: the reporting lines are not read yet; address roster:<seat>", to)
		}
		name := strings.TrimSpace(strings.TrimPrefix(to, TeamPrefix))
		id := r.SeatIDs[name]
		if id == "" {
			return nil, eventlog.Invalid("%s: no seat with that id or name", to)
		}
		var reports []string
		for seat, up := range r.ReportsTo {
			if up == id {
				reports = append(reports, seat)
			}
		}
		sort.Strings(reports)
		out := r.threadsOf(reports, from)
		if len(out) == 0 {
			return nil, eventlog.Invalid("%s: no seat that reports to %s has a thread to write to", to, id)
		}
		return out, nil
	case to == UpAddress:
		seats := r.ThreadSeats[from]
		if len(seats) == 0 {
			return nil, eventlog.Invalid("up: %s sits no seat, so it reports to nobody", from)
		}
		var ups []string
		for _, s := range seats {
			if up := r.ReportsTo[s]; up != "" {
				ups = append(ups, up)
			}
		}
		sort.Strings(ups)
		var out []string
		seen := map[string]bool{}
		for _, up := range ups {
			if up == "owner" && !seen["owner"] {
				seen["owner"] = true
				out = append(out, "owner")
			}
		}
		out = append(out, r.threadsOf(ups, from)...)
		if len(out) == 0 {
			return nil, eventlog.Invalid("up: the seats %s sits (%s) report to no seat with a thread", from, strings.Join(seats, ", "))
		}
		return out, nil
	case strings.HasPrefix(to, RosterPrefix):
		one, err := r.ResolveAddress(to)
		if err != nil {
			return nil, err
		}
		return []string{one}, nil
	}
	return []string{to}, nil
}

// threadsOf are the seats' threads, each once, the sender's own left out.
func (r Roster) threadsOf(seats []string, from string) []string {
	var out []string
	seen := map[string]bool{from: true}
	for _, s := range seats {
		th := r.Addresses[s]
		if th == "" || seen[th] || writer.KindOf(th) == "" {
			continue
		}
		seen[th] = true
		out = append(out, th)
	}
	return out
}

func sortStrings(s []string) { sort.Strings(s) }
