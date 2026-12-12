package lawstore

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Where the Owner's complaints, pains and needs go: they come from a system
// design that has not met its business goals, which is what the framework of
// laws is for, and they need a place of their own, including the complaints a
// scan of the code turned up (ISSUE-104).
//
// An issue is one thing he keeps saying, drawn from what he said (owner_said):
// his words, how often, when first and last, the messages, and where it goes
// (LAW-1 七、八: complaints, pains and needs are distilled into law or
// dropped): a new law, an amendment, the law is there and enforcing it is what
// is missing, a domain's own rule, dropped, or a conflict he decides. Each
// change of an issue is a new owner_issue record on owner-issue:<ISSUE-n>; the
// last one is the issue. Once the law that answers it is in force, the issue's
// reading says whether the same pain came back: the evidence he said after the
// law went in force.

// OwnerIssue is one issue as recorded.
type OwnerIssue struct {
	Issue  string   `json:"issue"`
	Title  string   `json:"title"`
	Kinds  []string `json:"kinds"`
	Action string   `json:"action"`
	Detail string   `json:"detail"`
	// To is the line or domain that acts on it (plan, admin, audit, or a
	// domain id); empty while the legislation line has not routed it.
	To     string `json:"to,omitempty"`
	LawRef string `json:"law_ref,omitempty"`
	Gap    string `json:"gap,omitempty"`
	Status string `json:"status"`
	// Evidence are the owner_said message ids the issue is drawn from.
	Evidence []string  `json:"evidence"`
	Quotes   []string  `json:"quotes,omitempty"`
	Times    int       `json:"times"`
	FirstAt  time.Time `json:"first_at"`
	LastAt   time.Time `json:"last_at"`
	// Laws are the codes of the laws in force that answer the issue (LAW-6,
	// ZONE-1, …): the issue names its laws; a law never names an issue, so
	// the register of laws holds laws only (ISSUE-104).
	Laws []string `json:"laws,omitempty"`
	// LawInForceAt is when the law that answers the issue went in force.
	LawInForceAt *time.Time `json:"law_in_force_at,omitempty"`
	Round        int        `json:"round,omitempty"`
	// LowerFixedAt is when a lower layer (a landing point, a RULE, an
	// interpretation, the text) was last changed because the issue came back
	// after its law; LowerFix says which and where. LAW-20 五: the meaning of
	// the law changes only when, after this, the issue does not come back less.
	LowerFixedAt *time.Time `json:"lower_fixed_at,omitempty"`
	LowerFix     string     `json:"lower_fix,omitempty"`
}

// OwnerIssueRead is an issue as read: the record, its version and who wrote
// it, and whether the pain came back after the law.
type OwnerIssueRead struct {
	OwnerIssue
	Version int       `json:"version"`
	By      string    `json:"by"`
	At      time.Time `json:"at"`
	// SaidAfterLaw counts the evidence he said after LawInForceAt (nil while
	// no law answers the issue): above zero, the law did not end the pain.
	SaidAfterLaw *int `json:"said_after_law,omitempty"`
	// SaidAfterLowerFix counts the evidence he said after LowerFixedAt (nil
	// while no lower layer was fixed for it).
	SaidAfterLowerFix *int `json:"said_after_lower_fix,omitempty"`
	// Stage is where the issue stands, computed on every read (IssueStage*):
	// open, watching, solved or dropped. StageSince is when it entered that
	// stage; Archived is true once solved or dropped for IssueArchiveDays.
	// Nothing is deleted: an archived issue said again is open again.
	Stage      string     `json:"stage"`
	StageSince *time.Time `json:"stage_since,omitempty"`
	Archived   bool       `json:"archived"`
}

// The stages of an issue.
const (
	// IssueStageOpen: no law answers it, or he said it again after the law
	// (or after the last lower fix, LAW-20 五).
	IssueStageOpen = "open"
	// IssueStageWatching: the law (or lower fix) is in force under
	// EffectMinDays and he has not said it since.
	IssueStageWatching = "watching"
	// IssueStageSolved: in force EffectMinDays or more and not said since, or
	// closed without a law.
	IssueStageSolved = "solved"
	// IssueStageDropped: its way is drop.
	IssueStageDropped = "dropped"
)

// IssueArchiveDays is how long an issue stays solved or dropped before the
// default list leaves it out.
const IssueArchiveDays = 30

// stageIssues sets Stage, StageSince and Archived from the issue's fields and
// the times of what the Owner said (said: message id to time; it holds the cited
// messages said since the earliest law or lower fix).
func stageIssues(issues []OwnerIssueRead, said map[string]time.Time, now time.Time) {
	day := 24 * time.Hour
	for i := range issues {
		m := &issues[i]
		var since time.Time
		switch {
		case m.Action == "drop" || m.Status == "dropped":
			m.Stage, since = IssueStageDropped, m.At
		case m.LawInForceAt == nil && m.Status == "closed":
			m.Stage, since = IssueStageSolved, m.At
		case m.LawInForceAt == nil:
			m.Stage, since = IssueStageOpen, m.FirstAt
		default:
			from := *m.LawInForceAt
			if m.LowerFixedAt != nil && m.LowerFixedAt.After(from) {
				from = *m.LowerFixedAt
			}
			var again time.Time
			for _, id := range m.Evidence {
				if at, ok := said[id]; ok && at.After(from) && (again.IsZero() || at.Before(again)) {
					again = at
				}
			}
			switch {
			case !again.IsZero():
				m.Stage, since = IssueStageOpen, again
			case now.Sub(from) < EffectMinDays*day:
				m.Stage, since = IssueStageWatching, from
			default:
				m.Stage, since = IssueStageSolved, from.Add(EffectMinDays*day)
			}
		}
		if !since.IsZero() {
			t := since.UTC()
			m.StageSince = &t
		}
		m.Archived = (m.Stage == IssueStageSolved || m.Stage == IssueStageDropped) && !since.IsZero() && now.Sub(since) >= IssueArchiveDays*day
	}
}

var (
	issueCode   = regexp.MustCompile(`^ISSUE-[1-9][0-9]{0,4}$`)
	issueTo     = regexp.MustCompile(`^[a-z0-9-]{1,40}$`)
	issueLaw    = regexp.MustCompile(`^(DAO|CORE|LAW|ZONE)-[1-9][0-9]{0,3}$`)
	issueKinds  = map[string]bool{"direction": true, "standard": true, "wall": true, "pain": true, "need": true}
	issueAction = map[string]bool{"law-new": true, "law-amend": true, "enforce": true, "rule": true, "drop": true, "conflict": true}
	issueStatus = map[string]bool{"open": true, "drafted": true, "in_force": true, "closed": true, "dropped": true}
)

// OwnerIssueStream is an issue's stream.
func OwnerIssueStream(issue string) string { return "owner-issue:" + issue }

func fitsIn(s string, most int) bool { return s != "" && utf8.ValidString(s) && len(s) <= most }

func checkOwnerIssue(m OwnerIssue) error {
	bad := func(msg string) error { return eventlog.Invalid("%s: %s", m.Issue, msg) }
	switch {
	case !issueCode.MatchString(m.Issue):
		return eventlog.Invalid("issue is ISSUE-<n>")
	case !fitsIn(m.Title, 400):
		return bad("title is required, at most 400 bytes")
	case len(m.Kinds) == 0:
		return bad("kinds name at least one of direction, standard, wall, pain, need")
	case !issueAction[m.Action]:
		return bad("action is law-new, law-amend, enforce, rule, drop or conflict")
	case !fitsIn(m.Detail, 4000):
		return bad("detail is required, at most 4000 bytes")
	case m.To != "" && !issueTo.MatchString(m.To):
		return bad("to is a line or domain id")
	case m.LawRef != "" && !fitsIn(m.LawRef, 200), m.Gap != "" && !fitsIn(m.Gap, 2000):
		return bad("law_ref at most 200 bytes, gap at most 2000")
	case !issueStatus[m.Status]:
		return bad("status is open, drafted, in_force, closed or dropped")
	case len(m.Evidence) == 0 || len(m.Evidence) > 5000:
		return bad("evidence names 1 to 5000 messages")
	case len(m.Quotes) > 5:
		return bad("at most 5 quotes")
	case m.Times < 1:
		return bad("times is at least 1")
	case m.FirstAt.IsZero() || m.LastAt.Before(m.FirstAt):
		return bad("first_at is required and last_at is not before it")
	case m.Status == "in_force" && m.LawInForceAt == nil:
		return bad("an issue in force names law_in_force_at")
	case (m.LowerFixedAt == nil) != (m.LowerFix == ""), m.LowerFix != "" && !fitsIn(m.LowerFix, 400):
		return bad("lower_fixed_at and lower_fix go together; lower_fix at most 400 bytes")
	}
	for _, k := range m.Kinds {
		if !issueKinds[k] {
			return bad("kind " + k + " is not direction, standard, wall, pain or need")
		}
	}
	for _, id := range m.Evidence {
		if !ownerSaidID.MatchString(id) {
			return bad("evidence is owner_said message ids")
		}
	}
	for _, l := range m.Laws {
		if !issueLaw.MatchString(l) {
			return bad("laws are law codes (DAO-k, CORE-k, LAW-k, ZONE-k)")
		}
	}
	for _, q := range m.Quotes {
		if !fitsIn(q, 400) {
			return bad("a quote is at most 400 bytes")
		}
	}
	return nil
}

func ownerIssueBody(m OwnerIssue) map[string]any {
	b := map[string]any{"issue": m.Issue, "title": m.Title, "kinds": m.Kinds, "action": m.Action, "detail": m.Detail,
		"status": m.Status, "evidence": m.Evidence, "times": m.Times,
		"first_at": m.FirstAt.UTC().Format(time.RFC3339), "last_at": m.LastAt.UTC().Format(time.RFC3339)}
	for k, v := range map[string]string{"to": m.To, "law_ref": m.LawRef, "gap": m.Gap} {
		if v != "" {
			b[k] = v
		}
	}
	if len(m.Quotes) > 0 {
		b["quotes"] = m.Quotes
	}
	if len(m.Laws) > 0 {
		b["laws"] = m.Laws
	}
	if m.LawInForceAt != nil {
		b["law_in_force_at"] = m.LawInForceAt.UTC().Format(time.RFC3339)
	}
	if m.Round > 0 {
		b["round"] = m.Round
	}
	if m.LowerFixedAt != nil {
		b["lower_fixed_at"] = m.LowerFixedAt.UTC().Format(time.RFC3339)
		b["lower_fix"] = m.LowerFix
	}
	return b
}

// sameIssue says whether a recorded body says what b says (its version aside).
func sameIssue(recorded, b map[string]any) bool {
	strip := func(m map[string]any) string {
		c := map[string]any{}
		for k, v := range m {
			if k != "version" {
				c[k] = v
			}
		}
		raw, _ := json.Marshal(c)
		return string(raw)
	}
	return strip(recorded) == strip(b)
}

// RecordOwnerIssues records each issue whose content changed as its next
// version and says how many it recorded; an issue posted as it stands changes
// nothing, so the legislation line may post the whole list again. A thread
// writing for the first time is registered, as on every write route.
func RecordOwnerIssues(ctx context.Context, db eventlog.DB, w actor.Writer, issues []OwnerIssue) (int, error) {
	if len(issues) == 0 || len(issues) > 500 {
		return 0, eventlog.Invalid("1 to 500 issues a call")
	}
	seen := map[string]bool{}
	for _, m := range issues {
		if err := checkOwnerIssue(m); err != nil {
			return 0, err
		}
		if seen[m.Issue] {
			return 0, eventlog.Invalid("%s is named twice", m.Issue)
		}
		seen[m.Issue] = true
	}
	recorded := 0
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		recorded = 0
		if err := actor.Ensure(ctx, tx, w, true); err != nil {
			return err
		}
		for _, m := range issues {
			body := ownerIssueBody(m)
			last, ok, err := eventlog.Last(ctx, tx, OwnerIssueStream(m.Issue))
			if err != nil {
				return err
			}
			version := 1
			if ok {
				if sameIssue(last.Body, body) {
					continue
				}
				v, _ := strconv.Atoi(fmt.Sprint(last.Body["version"]))
				version = v + 1
			}
			body["version"] = version
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: OwnerIssueStream(m.Issue), Type: "owner_issue", Actor: w.Actor, Body: body}); err != nil {
				return err
			}
			recorded++
		}
		return nil
	})
	return recorded, err
}

func issueFromBody(b map[string]any) OwnerIssue {
	s := func(k string) string { v, _ := b[k].(string); return v }
	list := func(k string) []string {
		var out []string
		if l, ok := b[k].([]any); ok {
			for _, e := range l {
				if v, ok := e.(string); ok {
					out = append(out, v)
				}
			}
		}
		return out
	}
	num := func(k string) int { n, _ := strconv.Atoi(fmt.Sprint(b[k])); return n }
	at := func(k string) time.Time { t, _ := time.Parse(time.RFC3339, s(k)); return t }
	m := OwnerIssue{Issue: s("issue"), Title: s("title"), Kinds: list("kinds"), Action: s("action"), Detail: s("detail"),
		To: s("to"), LawRef: s("law_ref"), Gap: s("gap"), Status: s("status"), Evidence: list("evidence"), Quotes: list("quotes"), Laws: list("laws"),
		Times: num("times"), FirstAt: at("first_at"), LastAt: at("last_at"), Round: num("round")}
	if t := at("law_in_force_at"); !t.IsZero() {
		m.LawInForceAt = &t
	}
	if t := at("lower_fixed_at"); !t.IsZero() {
		m.LowerFixedAt, m.LowerFix = &t, s("lower_fix")
	}
	return m
}
// latestIssues is the newest record of each issue, unstaged.
func latestIssues(ctx context.Context, db eventlog.DB) ([]OwnerIssueRead, error) {
	var out []OwnerIssueRead
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		// The newest record of each issue only: every version of every issue
		// came across before (1-plan/I38: GET /owner-issues p90 3.5 s).
		rows, err := eventlog.LatestOfStreams(ctx, tx, "owner_issue", "owner-issue:", time.Time{})
		if err != nil {
			return err
		}
		last := map[string]eventlog.Row{}
		for _, r := range rows {
			last[r.Stream] = r
		}
		for _, r := range last {
			v, _ := strconv.Atoi(fmt.Sprint(r.Body["version"]))
			out = append(out, OwnerIssueRead{OwnerIssue: issueFromBody(r.Body), Version: v, By: r.Actor, At: r.At})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// OwnerIssueEvidence is the owner_said message ids any issue names as evidence, by its newest record. It reads the
// issues alone: none of what OwnerIssues works out after (1-plan/I38).
func OwnerIssueEvidence(ctx context.Context, db eventlog.DB) (map[string]bool, error) {
	issues, err := latestIssues(ctx, db)
	if err != nil {
		return nil, err
	}
	cited := map[string]bool{}
	for _, is := range issues {
		for _, id := range is.Evidence {
			cited[id] = true
		}
	}
	return cited, nil
}


// OwnerIssues reads every issue as it stands, the most often said first, with
// whether its pain came back after the law that answers it.
func OwnerIssues(ctx context.Context, db eventlog.DB) ([]OwnerIssueRead, error) {
	out, err := latestIssues(ctx, db)
	if err != nil {
		return nil, err
	}
	said, err := countSaidAfterLaw(ctx, db, out)
	if err != nil {
		return nil, err
	}
	stageIssues(out, said, time.Now())
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Times != out[j].Times {
			return out[i].Times > out[j].Times
		}
		return issueNumber(out[i].Issue) < issueNumber(out[j].Issue)
	})
	return out, nil
}

func issueNumber(code string) int { n, _ := strconv.Atoi(strings.TrimPrefix(code, "ISSUE-")); return n }

// lands: LAW-20.5 kind: measure
// lands: LAW-15.2 kind: measure   (candidate ②: whether an issue came back after its law)
// countSaidAfterLaw fills SaidAfterLaw for the issues a law answers, and
// SaidAfterLowerFix for those with a lower layer fixed, from
// what the Owner said since the earliest of those laws; it answers those
// messages' times by id.
func countSaidAfterLaw(ctx context.Context, db eventlog.DB, issues []OwnerIssueRead) (map[string]time.Time, error) {
	var since *time.Time
	for _, m := range issues {
		for _, t := range []*time.Time{m.LawInForceAt, m.LowerFixedAt} {
			if t != nil && (since == nil || t.Before(*since)) {
				since = t
			}
		}
	}
	if since == nil {
		return nil, nil
	}
	// Only the messages the issues cite are read, not every word he said
	// since: a page of them was read in full for each 1000 (1-plan/I38).
	var ids []string
	for _, m := range issues {
		if m.LawInForceAt != nil || m.LowerFixedAt != nil {
			ids = append(ids, m.Evidence...)
		}
	}
	said, err := OwnerSaidTimes(ctx, db, *since, ids)
	if err != nil {
		return nil, err
	}
	after := func(m OwnerIssueRead, from time.Time) *int {
		n := 0
		for _, id := range m.Evidence {
			if at, ok := said[id]; ok && at.After(from) {
				n++
			}
		}
		return &n
	}
	for i, m := range issues {
		if m.LawInForceAt != nil {
			issues[i].SaidAfterLaw = after(m, *m.LawInForceAt)
		}
		if m.LowerFixedAt != nil {
			issues[i].SaidAfterLowerFix = after(m, *m.LowerFixedAt)
		}
	}
	return said, nil
}

// LawEffect is whether the issues a law answers eased after it went in force
// (ISSUE-104: a place, apart from the laws and from the complaints, that says
// whether the complaints under a new law eased or ended).
type LawEffect struct {
	Law    string   `json:"law"`
	Issues []string `json:"issues"`
	// Times is how often he said these issues in all; SaidAfter how often
	// after the law went in force (issues with a law time only).
	Times     int `json:"times"`
	SaidAfter int `json:"said_after"`
	// PerWeekBefore and PerWeekAfter are the rates before and after the law,
	// over the issues that name a law time; zero spans count as one day.
	PerWeekBefore float64 `json:"per_week_before"`
	PerWeekAfter  float64 `json:"per_week_after"`
	// DaysAfter is how long the law has been in force (its longest issue).
	DaysAfter float64 `json:"days_after"`
	// Verdict is "not said again", "eased" (the rate after is under half the
	// rate before), "not eased", "too early" while the law has been in force
	// less than EffectMinDays (the rates are shown, the verdict waits), or
	// "no law time" when none of its issues says when the law went in force.
	Verdict string `json:"verdict"`
}

// EffectMinDays is how long a law is in force before its effect is judged:
// a rate over a day or two says little (2026-11-25: the first reading had
// 1.75 days after the laws and judged 11 of 15 laws "not eased").
const EffectMinDays = 7

// lands: LAW-1.6 kind: measure
// LawEffects groups the issues by the laws that answer them, the law whose
// issues he said most often first.
func LawEffects(issues []OwnerIssueRead, now time.Time) []LawEffect {
	type acc struct {
		LawEffect
		before, after         float64
		daysBefore, daysAfter float64
		timed                 bool
	}
	by := map[string]*acc{}
	days := func(from, to time.Time) float64 {
		if d := to.Sub(from).Hours() / 24; d > 1 {
			return d
		}
		return 1
	}
	for _, m := range issues {
		for _, l := range m.Laws {
			a := by[l]
			if a == nil {
				a = &acc{LawEffect: LawEffect{Law: l}}
				by[l] = a
			}
			a.Issues = append(a.Issues, m.Issue)
			a.Times += m.Times
			if m.LawInForceAt == nil || m.SaidAfterLaw == nil {
				continue
			}
			a.timed = true
			after := *m.SaidAfterLaw
			a.SaidAfter += after
			a.after += float64(after)
			a.before += float64(max(m.Times-after, 0))
			a.daysBefore = max(a.daysBefore, days(m.FirstAt, *m.LawInForceAt))
			a.daysAfter = max(a.daysAfter, days(*m.LawInForceAt, now))
		}
	}
	out := make([]LawEffect, 0, len(by))
	for _, a := range by {
		e := a.LawEffect
		switch {
		case !a.timed:
			e.Verdict = "no law time"
		default:
			e.PerWeekBefore = a.before / a.daysBefore * 7
			e.PerWeekAfter = a.after / a.daysAfter * 7
			e.DaysAfter = a.daysAfter
			switch {
			case a.daysAfter < EffectMinDays:
				e.Verdict = "too early"
			case e.SaidAfter == 0:
				e.Verdict = "not said again"
			case e.PerWeekAfter < e.PerWeekBefore/2:
				e.Verdict = "eased"
			default:
				e.Verdict = "not eased"
			}
		}
		out = append(out, e)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Times != out[j].Times {
			return out[i].Times > out[j].Times
		}
		return out[i].Law < out[j].Law
	})
	return out
}
