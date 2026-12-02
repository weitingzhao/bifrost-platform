package ledger

import (
	"context"
	"fmt"
	"slices"
	"sort"
	"time"
)

// The states a read gives an item, the world's seven words.
const (
	StateOK       = "ok"
	StateWarn     = "warn"
	StateFail     = "fail"
	StatePending  = "pending"
	StateUnknown  = "unknown"
	StateInfo     = "info"
	StateBoundary = "boundary"
)

// Commit is one commit as the evidence of an item: the Work ids its trailer
// names, whether it is on main and whether a PROD release carried it.
type Commit struct {
	Repo    string
	SHA     string
	At      time.Time
	Work    []string
	Landed  bool
	ProdAt  time.Time // zero: no PROD release carried it
	Subject string
}

// Verdict is the newest audit conclusion about an item.
type Verdict struct {
	Verdict string
	At      time.Time
	Ref     string // the conclusion's artifact
}

// Evidence is what a read computes the states from.
type Evidence struct {
	// Commits are the commits the lineage keeps (its window), each with the
	// Work ids it names.
	Commits func(ctx context.Context) ([]Commit, error)
	// Audit is the newest audit conclusion about an item, ok false when none.
	Audit func(ctx context.Context, item string) (Verdict, bool, error)
	// Window says how far back Commits reaches, for the reason of an item
	// with no commit.
	Window string
}

// EvidenceRef is one piece of an item's evidence on the page.
type EvidenceRef struct {
	Kind string    `json:"kind"` // commit or audit
	Ref  string    `json:"ref"`
	At   time.Time `json:"at"`
	Note string    `json:"note,omitempty"`
}

// State is an item's computed state.
type State struct {
	Status   string        `json:"status"`
	Reason   string        `json:"status_reason"`
	Evidence []EvidenceRef `json:"evidence"`
}

// Audit verdicts as the audit writes them (audit.conclusion/v1).
const (
	auditReached = "达到"
	auditPartly  = "部分"
	auditMissed  = "没达到"
)

// stateOf computes one item's state from the commits and the audit.
func stateOf(e Entry, commits []Commit, v Verdict, audited bool) State {
	st := State{Evidence: []EvidenceRef{}}
	if e.Kind == KindNote {
		st.Status, st.Reason = StateInfo, "a note: it makes no commit"
		return st
	}
	var mine []Commit
	for _, c := range commits {
		for _, w := range c.Work {
			if slices.Contains(e.Work, w) {
				mine = append(mine, c)
				break
			}
		}
	}
	sort.Slice(mine, func(i, j int) bool { return mine[i].At.After(mine[j].At) })
	for _, c := range mine {
		note := "not on main"
		switch {
		case !c.ProdAt.IsZero():
			note = "on PROD"
		case c.Landed:
			note = "on main, not on PROD"
		}
		st.Evidence = append(st.Evidence, EvidenceRef{Kind: "commit", Ref: c.Repo + "@" + c.SHA, At: c.At, Note: note})
	}
	if audited {
		st.Evidence = append([]EvidenceRef{{Kind: "audit", Ref: v.Ref, At: v.At, Note: v.Verdict}}, st.Evidence...)
		switch v.Verdict {
		case auditMissed:
			st.Status, st.Reason = StateFail, "the audit concluded 没达到"
			return st
		case auditPartly:
			st.Status, st.Reason = StateWarn, "the audit concluded 部分"
			return st
		}
	}
	if e.WaitingOn != "" {
		st.Status, st.Reason = StateBoundary, "waits on "+e.WaitingOn
		return st
	}
	if len(mine) == 0 {
		if audited && v.Verdict == auditReached {
			st.Status, st.Reason = StateOK, "the audit concluded 达到"
			return st
		}
		st.Status = StateUnknown
		if len(e.Work) == 0 {
			st.Reason = "unmeasured: the item names no Work id"
		} else {
			st.Reason = fmt.Sprintf("unmeasured: no commit names %v in the lineage's window (%s)", e.Work, "recent days")
		}
		return st
	}
	onProd := 0
	for _, c := range mine {
		if !c.ProdAt.IsZero() {
			onProd++
		}
	}
	if onProd < len(mine) {
		st.Status, st.Reason = StatePending, fmt.Sprintf("%d of %d commits on PROD", onProd, len(mine))
		return st
	}
	st.Status, st.Reason = StateOK, fmt.Sprintf("all %d commits on PROD", len(mine))
	if audited && v.Verdict == auditReached {
		st.Reason += "; the audit concluded 达到"
	}
	return st
}
