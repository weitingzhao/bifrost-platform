package lineage

import (
	"regexp"
	"slices"
	"strings"
)

const (
	keySession    = "Claude-Session"
	keyTranscript = "Claude-Transcript"
	keyChangeID   = "Change-Id"
	keyTask       = "Agentrt-Task"
	keyWork       = "Work"
)

var (
	trailerLine  = regexp.MustCompile(`^([A-Za-z][A-Za-z0-9-]*):\s*(.*\S)\s*$`)
	changeIDLine = regexp.MustCompile(`(?m)^Change-Id:\s*(I[0-9a-f]{40})\s*$`)
	// taskID is an agent runtime task id: t_ and a ULID ("t_" + eventlog.NewULID), 26
	// Crockford base32 characters of 128 bits, so the first is 0–7.
	taskID = regexp.MustCompile(`^t_[0-7][0-9A-HJKMNP-TV-Z]{25}$`)
)

// trailers holds the lineage keys of one commit message.
type trailers struct {
	session, transcript, changeID string
	task                          string   // Agentrt-Task: the agent runtime task an agentd attempt pushed it for
	work                          []string // Work: the ledger items it names (TD-n, W-n, LANE-…)
	agent                         bool     // a Co-Authored-By line names Claude
}

// parseMessage reads the trailer block (the last paragraph, as git does) for the
// lineage keys. The first value of a key wins: an amend by another session keeps
// the original, matching lineage.sh.
func parseMessage(msg string) (subject string, t trailers) {
	msg = strings.ReplaceAll(msg, "\r\n", "\n")
	lines := strings.Split(strings.TrimRight(msg, "\n"), "\n")
	if len(lines) > 0 {
		subject = strings.TrimSpace(lines[0])
	}
	start := len(lines)
	for start > 1 && strings.TrimSpace(lines[start-1]) != "" {
		start--
	}
	if start <= 1 { // a one-paragraph message has no trailer block
		return subject, t
	}
	for _, line := range lines[start:] {
		m := trailerLine.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		key, val := m[1], m[2]
		switch {
		case strings.EqualFold(key, keySession) && t.session == "":
			t.session = val
		case strings.EqualFold(key, keyTranscript) && t.transcript == "":
			t.transcript = val
		case strings.EqualFold(key, keyChangeID) && t.changeID == "":
			t.changeID = val
		case strings.EqualFold(key, keyTask) && t.task == "" && taskID.MatchString(val):
			t.task = val
		case strings.EqualFold(key, keyWork) && t.work == nil:
			t.work = workItems(val)
		case strings.EqualFold(key, "Co-Authored-By") && strings.Contains(strings.ToLower(val), "claude"):
			t.agent = true
		}
	}
	return subject, t
}

// workItem is one item a Work trailer names: a ledger id (TD-391, W-31,
// LANE-C, LANE-CI-WALLS, d5-ledger-percent); "unassigned" names none. A
// ledger item matches a commit by the exact string, so any one-token id is
// kept (2026-12-04: the narrower LETTERS-SEGMENT form dropped 266 of 565
// named commits on platform main in seven days, and their items read
// unmeasured).
var workItem = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

// workItems is the items of a Work trailer's value, in order, each once.
func workItems(val string) []string {
	out := []string{}
	for _, w := range strings.Split(val, ",") {
		if w = strings.TrimSpace(w); workItem.MatchString(w) && !strings.EqualFold(w, "unassigned") && !slices.Contains(out, w) {
			out = append(out, w)
		}
	}
	return out
}

// changeIDsAnywhere returns every Change-Id line in the whole message: a squash
// keeps each folded commit's Change-Id in the body, outside the trailer block.
func changeIDsAnywhere(msg string) []string {
	var out []string
	for _, m := range changeIDLine.FindAllStringSubmatch(msg, -1) {
		out = append(out, m[1])
	}
	return out
}

// sessionLink opens the thread: desktop ids (local_…) through the Claude app,
// cloud sessions are already a claude.ai URL.
func sessionLink(session string) string {
	switch {
	case strings.HasPrefix(session, "local_"):
		return "claude://claude.ai/epitaxy/" + session
	case strings.HasPrefix(session, "https://claude.ai/"):
		return session
	}
	return ""
}
