package coord

import (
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
