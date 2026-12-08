package ledger

import (
	"context"
	"slices"
	"sort"
	"strings"
	"time"
)

// Two buffer readings (5-approvals/I48, for the metrics line's daily
// record): the verifications each line holds by check state, with the
// overdue ones named, and how long each item in a line's Backlog has
// waited, by where it came from. The ledger computes them; the metrics line
// records and reads them.

// Backlog classes: an item a verification's fixed_by names (it makes up a
// verification that fell short), an item whose refs cite an audit
// conclusion (sha256:… or audit:…), and every other.
const (
	BacklogFromVerification = "verification_short"
	BacklogFromAudit        = "audit"
	BacklogOther            = "other"
)

// BufferReading is every line's buffers at At.
type BufferReading struct {
	At    time.Time    `json:"at"`
	Lines []LineBuffer `json:"lines"`
}

// LineBuffer is one line's buffers. Checks counts its verifications
// (implicit ones, <item>/V, included) by check state; Overdue names the
// overdue ones and OverdueBy counts them by verifier. Backlog is each item
// of its Backlog with its class and since.
type LineBuffer struct {
	Line      string         `json:"line"`
	Checks    map[string]int `json:"checks"`
	Overdue   []string       `json:"overdue"`
	OverdueBy map[string]int `json:"overdue_by"`
	Backlog   []BacklogWait  `json:"backlog"`
}

// BacklogWait is one Backlog item: Since is when it came into the Backlog,
// the write of the version that last took it out of a round, or its first
// version's when it was never in one.
type BacklogWait struct {
	ID        string    `json:"id"`
	Class     string    `json:"class"`
	Since     time.Time `json:"since"`
	WaitHours float64   `json:"wait_hours"`
}

// Buffers computes every line's page as GET /ledger/lines does and reads
// the buffers off it.
func (rt Routes) Buffers(ctx context.Context) (BufferReading, error) {
	latest, all, commits, err := rt.load(ctx)
	if err != nil {
		return BufferReading{}, err
	}
	names := lines(latest)
	details := rt.details(ctx, names, latest, all, commits)
	now := rt.now()
	out := BufferReading{At: now.UTC(), Lines: make([]LineBuffer, 0, len(names))}
	for i, line := range names {
		out.Lines = append(out.Lines, bufferOf(line, details[i], latest, all, now))
	}
	return out, nil
}

func bufferOf(line string, d LineDetail, latest map[string]Version, all map[string][]Version, now time.Time) LineBuffer {
	lb := LineBuffer{Line: line, Checks: map[string]int{}, Overdue: []string{}, OverdueBy: map[string]int{}, Backlog: []BacklogWait{}}
	seen := map[string]bool{}
	for _, iv := range append(append([]ItemView{}, d.Items...), d.Done.every...) {
		if iv.Kind != KindVerification || iv.Check == nil || iv.Archived != "" || seen[iv.ID] {
			continue
		}
		seen[iv.ID] = true
		lb.Checks[iv.Check.State]++
		if iv.Check.State == CheckOverdue {
			lb.Overdue = append(lb.Overdue, iv.ID)
			lb.OverdueBy[iv.Check.Verifier]++
		}
	}
	sort.Slice(lb.Overdue, func(i, j int) bool { return idLess(lb.Overdue[i], lb.Overdue[j]) })
	for _, id := range d.Backlog.IDs {
		lb.Backlog = append(lb.Backlog, backlogWait(id, latest, all, now))
	}
	return lb
}

// backlogWait classes one Backlog item and says since when it waits.
func backlogWait(id string, latest map[string]Version, all map[string][]Version, now time.Time) BacklogWait {
	w := BacklogWait{ID: id, Class: BacklogOther, Since: inBacklogSince(all[id])}
	if namedInFixedBy(id, latest) {
		w.Class = BacklogFromVerification
	} else if v, ok := latest[id]; ok && slices.ContainsFunc(v.Refs, isAuditRef) {
		w.Class = BacklogFromAudit
	}
	if !w.Since.IsZero() {
		w.WaitHours = float64(now.Sub(w.Since).Round(time.Minute)) / float64(time.Hour)
	}
	return w
}

// inBacklogSince is the write of the version that last took an item out of
// a round, or its first version's when none did.
func inBacklogSince(vs []Version) time.Time {
	since := firstAt(vs)
	for i := 1; i < len(vs); i++ {
		if vs[i-1].Round != "" && vs[i].Round == "" {
			since = vs[i].At
		}
	}
	return since
}

// namedInFixedBy says a verification's fixed_by names id now.
func namedInFixedBy(id string, latest map[string]Version) bool {
	for _, v := range latest {
		if v.Kind == KindVerification && v.Archived == "" && slices.Contains(v.FixedBy, id) {
			return true
		}
	}
	return false
}

func isAuditRef(r string) bool {
	return strings.HasPrefix(r, "sha256:") || strings.HasPrefix(r, "audit:")
}
