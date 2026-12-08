package approvals

import (
	"path"
	"regexp"
	"strings"
)

// lands: LAW-6.9 kind: do
//
// What an execution card must show the Owner, and the mistakes that cost an
// approval before, checked at the moment the card is built (Owner and main
// coordinator 2026-11-15, from the three-questions review of the gates: the
// Owner decides in about a minute and cannot read a script, so the card
// carries two plain lines and the known traps are refused where the
// requester still sees them, not found later by a second reader).
//
// Only owner_run_command cards are checked here; platform actions and
// releases have their own cards.

const (
	changedLabel  = "改了什么"
	newPowerLabel = "批了以后谁因此能做什么新事"
)

// labelled reports whether some line of reason starts with label followed by
// a colon (full width or ASCII) and some text.
func labelled(reason, label string) bool {
	for _, line := range strings.Split(strings.ReplaceAll(reason, "\r\n", "\n"), "\n") {
		line = strings.TrimSpace(line)
		line = strings.TrimLeft(line, "-*• \t")
		if !strings.HasPrefix(line, label) {
			continue
		}
		rest := strings.TrimPrefix(line, label)
		rest = strings.TrimLeft(rest, " \t")
		for _, colon := range []string{"：", ":"} {
			if strings.HasPrefix(rest, colon) {
				if strings.TrimSpace(strings.TrimPrefix(rest, colon)) != "" {
					return true
				}
			}
		}
	}
	return false
}

var (
	rawFlag       = regexp.MustCompile(`--raw(\s|=|$)`)
	dryRunAny     = regexp.MustCompile(`--dry-run(=[^\s'"]*)?`)
	connectionArg = regexp.MustCompile(`--(kubeconfig|server|token|certificate-authority|client-key|client-certificate)(\s|=|$)`)
	// Words that destroy data in a database; each must be named in the reason.
	// Each is found as SQL writes it: DROP followed by what it drops, so a
	// manifest's securityContext capabilities "drop: [ALL]" is not one
	// (#919 refused twice for it, 2026-12-06).
	destructive = []struct {
		word string
		in   *regexp.Regexp
	}{
		{"DROP", regexp.MustCompile(`\bDROP\s+[A-Z]`)},
		{"TRUNCATE", regexp.MustCompile(`TRUNCATE`)},
		{"DELETE FROM", regexp.MustCompile(`DELETE FROM`)},
	}
)

// ownerRunProblem returns a plain-language reason the card cannot be built,
// or "" when it can.
func ownerRunProblem(command, reason string) string {
	var missing []string
	if !labelled(reason, changedLabel) {
		missing = append(missing, "「"+changedLabel+"：」")
	}
	if !labelled(reason, newPowerLabel) {
		missing = append(missing, "「"+newPowerLabel+"：」")
	}
	if len(missing) > 0 {
		return "the reason must have a line starting with each of " + strings.Join(missing, " and ") +
			" followed by one plain sentence: what changes, and who can do what new thing once it is approved (the Owner decides in about a minute and cannot read the script)"
	}
	if rawFlag.MatchString(command) {
		return "the command uses --raw, which the execution port does not take (origin #550: a trial run with --raw really deleted); use the object API with an explicit path or a plan_manifest"
	}
	for _, m := range dryRunAny.FindAllString(command, -1) {
		if m != "--dry-run=server" {
			return "the command uses " + m + "; a trial run on the execution port must be --dry-run=server (origin #550: a trial run really deleted)"
		}
	}
	if m := ownConnection(command); m != "" {
		return "the command names its own connection (" + strings.TrimSpace(strings.TrimRight(m, " =")) + "); the execution port supplies its own identity, so leave the connection flags out"
	}
	upper := strings.ToUpper(command)
	upperReason := strings.ToUpper(reason)
	for _, d := range destructive {
		if word := d.word; d.in.MatchString(upper) && !strings.Contains(upperReason, word) {
			return "the command contains " + word + " and the reason does not say so: name what is dropped or deleted, and what holds the data, in the reason (origin #558/#559)"
		}
	}
	return ""
}

// commandSep splits a script into its simple commands.
var commandSep = regexp.MustCompile(`\n|;|&&|\|\||\|`)

// ownConnection returns the first connection flag the command gives a cluster
// client of its own, or "". k3s's own subcommands other than kubectl (k3s
// token rotate --token, k3s agent --server) take flags of the same names that
// are not a client connection, so a simple command whose program is k3s and
// whose subcommand is not kubectl is passed (5-approvals/I35, question:296
// answered 2026-12-07: #924 was refused for k3s token rotate --token).
func ownConnection(command string) string {
	for _, part := range commandSep.Split(command, -1) {
		m := connectionArg.FindString(part)
		if m == "" || k3sOwnSubcommand(part) {
			continue
		}
		return m
	}
	return ""
}

// k3sOwnSubcommand reports whether a simple command runs k3s with a
// subcommand other than kubectl, after any sudo, env or exec (and their
// flags) and VAR=value prefixes.
func k3sOwnSubcommand(part string) bool {
	words := strings.Fields(part)
	for i := 0; i < len(words); {
		w := words[i]
		switch {
		case w == "sudo" || w == "env" || w == "exec":
			for i++; i < len(words) && strings.HasPrefix(words[i], "-"); i++ {
			}
		case strings.Contains(w, "=") && !strings.HasPrefix(w, "-"):
			i++
		default:
			if path.Base(w) != "k3s" {
				return false
			}
			for i++; i < len(words) && strings.HasPrefix(words[i], "-"); i++ {
			}
			return i < len(words) && words[i] != "kubectl"
		}
	}
	return false
}
