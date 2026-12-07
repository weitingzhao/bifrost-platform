package ledger

import (
	"slices"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The ledger's fields, kind by kind, in one table (5-approvals/I41): a write
// takes, for its kind, only the fields listed here, and is refused naming the
// field and the kind otherwise, never trimmed. A field that names other
// entries says what kind it names and where, and the write's checks of those
// names (check, refsFit, roundFits) read it from here.

// Where the ids a field names may live.
const (
	// ScopeOwn: entries of the writing entry's own line.
	scopeOwn = "own"
	// ScopeOther: entries of other lines only.
	scopeOther = "other"
	// ScopeAny: entries of any line.
	scopeAny = "any"
)

// fieldRule is one field a kind takes (its JSON name). Ref is the kind of
// entry the field's ids name ("" for a field that names none), Scope where
// they live, and Exists whether each must hold such an entry when written
// (false: a label, or a name read when it is there).
type fieldRule struct {
	Name   string
	Ref    string
	Scope  string
	Exists bool
}

// commonFields every kind takes.
var commonFields = []string{"id", "line", "kind", "title", "text"}

// kindFields is every field each kind takes besides the common ones.
var kindFields = map[string][]fieldRule{
	KindStandard: {
		{Name: "measure"}, {Name: "reading"}, {Name: "expected_by"}, {Name: "verify_after"},
		{Name: "deferred_to", Ref: KindRound, Scope: scopeAny, Exists: true},
		{Name: "standards", Ref: KindStandard, Scope: scopeAny}, {Name: "work"}, {Name: "refs"},
		{Name: "waiting_on"}, {Name: "wait"}, {Name: "handed_to"}, {Name: "revisit"},
		// Put away or given up (5-approvals/I45): the scorecard leaves it out.
		{Name: "archived"}, {Name: "dropped"},
	},
	KindItem: {
		{Name: "measure"}, {Name: "work"}, {Name: "commits"}, {Name: "superseded"}, {Name: "more"},
		{Name: "round", Ref: KindRound, Scope: scopeOwn, Exists: true},
		// A label: what the item answers to; it feeds no rollup and closes no round.
		{Name: "standards", Ref: KindStandard, Scope: scopeAny},
		{Name: "delivered_by", Ref: KindItem, Scope: scopeAny},
		{Name: "dropped"}, {Name: "waiting_on"}, {Name: "wait"}, {Name: "request"}, {Name: "handed_to"},
		{Name: "refs"}, {Name: "reading"}, {Name: "revisit"}, {Name: "archived"},
		// The item of another line this one moved to (5-approvals/I43).
		{Name: "moved_to", Ref: KindItem, Scope: scopeOther, Exists: true},
	},
	KindNote: {
		{Name: "measure"}, {Name: "standards", Ref: KindStandard, Scope: scopeAny}, {Name: "work"}, {Name: "refs"},
		{Name: "waiting_on"}, {Name: "wait"}, {Name: "handed_to"}, {Name: "reading"}, {Name: "revisit"},
	},
	KindDecided: {
		{Name: "measure"}, {Name: "standards", Ref: KindStandard, Scope: scopeAny}, {Name: "work"}, {Name: "refs"},
		{Name: "waiting_on"}, {Name: "wait"}, {Name: "handed_to"}, {Name: "reading"}, {Name: "revisit"},
	},
	// A round is its line's and holds items only: no parent, goals or
	// standards (5-approvals/I41).
	KindRound: {
		{Name: "includes", Ref: KindItem, Scope: scopeOther, Exists: true},
		{Name: "planned_start"}, {Name: "started"}, {Name: "ended"}, {Name: "expected_close"}, {Name: "decided_by"},
		{Name: "archived"}, {Name: "measure"}, {Name: "work"}, {Name: "refs"}, {Name: "waiting_on"}, {Name: "wait"},
		{Name: "handed_to"}, {Name: "reading"}, {Name: "revisit"},
	},
	KindVerification: {
		{Name: "verifies", Ref: KindItem, Scope: scopeAny, Exists: true},
		{Name: "fixed_by", Ref: KindItem, Scope: scopeAny, Exists: true},
		{Name: "standards", Ref: KindStandard, Scope: scopeAny, Exists: true},
		{Name: "how"}, {Name: "after"}, {Name: "owner"}, {Name: "measure"}, {Name: "refs"}, {Name: "waiting_on"},
		{Name: "reading"}, {Name: "revisit"},
	},
	// A goal stands alone (5-approvals/I45): where it was noted, whether it
	// is archived, dropped or superseded by another goal of its line, and
	// refs; nothing names it and it names no item or standard.
	KindGoal: {
		{Name: "noted_in", Ref: KindRound, Scope: scopeOwn, Exists: true},
		{Name: "superseded_by", Ref: KindGoal, Scope: scopeOwn, Exists: true},
		{Name: "archived"}, {Name: "dropped"}, {Name: "refs"},
	},
}

// fieldWhy is said with a refusal of a field the goal layer had.
var fieldWhy = map[string]string{
	"parent": "the goal layer is gone (5-approvals/I41): an item is in a round, in Backlog or dropped, a standard is a row of the line's scorecard, a goal stands alone (5-approvals/I45); send it without parent",
	"goals":  "the goal layer is gone (5-approvals/I41): a round is its line's; a goal stands alone (5-approvals/I45)",
}

// takes says whether kind takes the field name.
func takes(kind, name string) bool {
	if slices.Contains(commonFields, name) {
		return true
	}
	_, ok := ruleOf(kind, name)
	return ok
}

// ruleOf is kind's rule for the field name.
func ruleOf(kind, name string) (fieldRule, bool) {
	for _, r := range kindFields[kind] {
		if r.Name == name {
			return r, true
		}
	}
	return fieldRule{}, false
}

// setFields are the JSON names of the fields e sets (not empty), in the
// order of the entry's body.
func (e Entry) setFields() []string {
	var out []string
	add := func(name string, set bool) {
		if set {
			out = append(out, name)
		}
	}
	add("measure", e.Measure != "")
	add("parent", e.Parent != "")
	add("standards", len(e.Standards) > 0)
	add("work", len(e.Work) > 0)
	add("commits", len(e.Commits) > 0)
	add("superseded", len(e.Superseded) > 0)
	add("dropped", e.Dropped != "")
	add("waiting_on", e.WaitingOn != "")
	add("request", e.Request != "")
	add("refs", len(e.Refs) > 0)
	add("delivered_by", len(e.DeliveredBy) > 0)
	add("more", e.More)
	add("wait", e.Wait != nil)
	add("handed_to", e.HandedTo != nil)
	add("reading", e.Reading != nil)
	add("revisit", e.Revisit != "")
	add("round", e.Round != "")
	add("goals", len(e.Goals) > 0)
	add("includes", len(e.Includes) > 0)
	add("planned_start", e.PlannedStart != nil)
	add("started", e.Started != nil)
	add("ended", e.Ended != nil)
	add("decided_by", e.DecidedBy != "")
	add("expected_close", e.ExpectedClose != nil)
	add("expected_by", e.ExpectedBy != nil)
	add("deferred_to", e.DeferredTo != "")
	add("verify_after", e.VerifyAfter != "")
	add("archived", e.Archived != "")
	add("verifies", len(e.Verifies) > 0)
	add("how", e.How != "")
	add("after", e.After != "")
	add("owner", e.Owner != "")
	add("fixed_by", len(e.FixedBy) > 0)
	add("noted_in", e.NotedIn != "")
	add("superseded_by", e.SupersededBy != "")
	add("moved_to", e.MovedTo != "")
	return out
}

// ids are the ids e names in the field name (a field with a Ref).
func (e Entry) ids(name string) []string {
	switch name {
	case "round":
		if e.Round != "" {
			return []string{e.Round}
		}
	case "deferred_to":
		if e.DeferredTo != "" {
			return []string{e.DeferredTo}
		}
	case "standards":
		return e.Standards
	case "delivered_by":
		return e.DeliveredBy
	case "includes":
		return e.Includes
	case "verifies":
		return e.Verifies
	case "fixed_by":
		return e.FixedBy
	case "noted_in":
		if e.NotedIn != "" {
			return []string{e.NotedIn}
		}
	case "superseded_by":
		if e.SupersededBy != "" {
			return []string{e.SupersededBy}
		}
	case "moved_to":
		if e.MovedTo != "" {
			return []string{e.MovedTo}
		}
	}
	return nil
}

// checkFields refuses a field e's kind does not take, naming both; for a
// field that names entries, an id on the wrong side of its scope.
func (e Entry) checkFields() error {
	for _, name := range e.setFields() {
		if !takes(e.Kind, name) {
			msg := name + " does not belong to " + article(e.Kind) + " " + e.Kind
			if why, ok := fieldWhy[name]; ok {
				msg += ": " + why
			} else if e.Kind == KindRound && name == "standards" {
				msg += ": a round holds items only; standards are the line's scorecard (5-approvals/I41)"
			}
			return eventlog.Invalid("%s", msg)
		}
		r, _ := ruleOf(e.Kind, name)
		if r.Ref == "" || r.Scope == scopeAny {
			continue
		}
		for _, id := range e.ids(name) {
			own := strings.HasPrefix(id, e.Line+"/")
			if r.Scope == scopeOwn && !own {
				return eventlog.Invalid("%s of a %s names a %s of its own line, %s/…; %s is not", name, e.Kind, r.Ref, e.Line, id)
			}
			if r.Scope == scopeOther && own {
				return eventlog.Invalid("%s of a %s names other lines' %ss: one of %s says it itself (%s)", name, e.Kind, r.Ref, e.Line, id)
			}
		}
	}
	return nil
}

// refsMissing are the ids e names, in the fields whose rule says they must
// exist, that hold no entry of the kind named, each with the field.
func refsMissing(e Entry, latest map[string]Version) []string {
	var bad []string
	for _, r := range kindFields[e.Kind] {
		if r.Ref == "" || !r.Exists {
			continue
		}
		for _, id := range e.ids(r.Name) {
			if v, ok := latest[id]; !ok || v.Kind != r.Ref {
				bad = append(bad, id+" ("+r.Name+": "+r.Ref+")")
			}
		}
	}
	return bad
}

// article is "an" before a kind that starts with a vowel, else "a".
func article(kind string) string {
	if kind != "" && strings.ContainsRune("aeiou", rune(kind[0])) {
		return "an"
	}
	return "a"
}
