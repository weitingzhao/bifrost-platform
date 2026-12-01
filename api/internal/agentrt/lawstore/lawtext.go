package lawstore

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// lands: LAW-20.3 kind: do
// wall: lawstore.text-version-table law: LAW-20 二 reviewed: 2026-12-01 guards: a text version of a law written without the eight items each saying 不变, or of the 道 or the fundamental law, which would change a law's meaning without a law ticket revoke: never while text versions skip the law ticket
// The register's second writer (LAW-20 三): the legislation line keeps a law's
// text without a law ticket, version by version, and the audit line judges each
// version after the fact. A text version is a law_recorded event like a card's,
// op "text": the readers of the register see it as the law as it stands. What
// LAW-20 says of it, the store holds the line to:
//
//   - not the 道 or the fundamental law (三, last sentence);
//   - every version carries the eight-item table, each item saying 不变 (二, 三);
//   - before is the law's text as it stands (the same check a card has);
//   - only the text and a standard's measure change: the frame, the standards'
//     ids and their standard are carried over as they were (二, items 7 and 8).
//
// Whether a version is checked one by one or may be sampled is computed here
// from the change itself (numbers, references, clauses, a measure), never from
// what the writer says it did (LAW-8 三): such a version is always checked.
// A verdict of meaning_changed reverts the version (law_text_reverted is a
// law_recorded op "text_revert") and the writer is told to bring a law ticket.

// TextTableKeys are the eight items of LAW-20 二, in its order.
var TextTableKeys = []string{"scope", "modality", "condition", "executor", "enforcement", "numbers", "standard", "frame"}

// TextEdit is one version of a law's text, as the legislation line posts it.
type TextEdit struct {
	Before string `json:"before"`
	After  string `json:"after"`
	// Measures are new measure texts by standard id; the standard itself and
	// its id stay as they are.
	Measures map[string]string `json:"measures,omitempty"`
	Table    map[string]string `json:"table"`
	// Kinds are what the writer says it did (wording, cross_ref, split_merge,
	// head, numbering, measure_impl): shown, never used to judge.
	Kinds []string `json:"kinds,omitempty"`
	Batch string   `json:"batch"`
}

// TextVersion is a text version as recorded.
type TextVersion struct {
	Law       string   `json:"law"`
	Code      string   `json:"code"`
	Version   int      `json:"version"`
	MustCheck bool     `json:"must_check"`
	Reasons   []string `json:"reasons,omitempty"`
}

var (
	textBatch  = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,80}$`)
	textKinds  = map[string]bool{"wording": true, "cross_ref": true, "split_merge": true, "head": true, "numbering": true, "measure_impl": true}
	textRef    = regexp.MustCompile(`\b(?:DAO|CORE|LAW|ZONE|ISSUE)-[0-9]+(?:\.[0-9]{1,2}|[ 　][一二三四五六七八九十]{1,3})?`)
	textNumber = regexp.MustCompile(`[0-9]+(?:\.[0-9]+)?|[一二三四五六七八九十百千两半]+(?:个工作日|工作日|个|天|小时|周|月|季度|年|次|条|版|款|成|倍|道|%)`)
)

// TextVerdictOK and TextVerdictChanged are the audit line's two verdicts.
const (
	TextVerdictOK      = "ok"
	TextVerdictChanged = "meaning_changed"
)

// LawTextStream holds the audit line's verdicts on a law's text versions: apart
// from the law's own stream, whose last event is the law as it stands.
func LawTextStream(n string) string { return "law-text:" + n }

func sortedTokens(re *regexp.Regexp, s string) []string {
	out := re.FindAllString(s, -1)
	sort.Strings(out)
	return out
}

func sameStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// mustCheck says why a version has to be checked one by one (LAW-20 三: a
// version that moved a number, split or merged clauses or changed a reference;
// and any version that changed a measure, the one place a version could read
// fewer violations).
func mustCheck(code, before, after string, measureChanged bool) []string {
	var why []string
	if !sameStrings(sortedTokens(textNumber, textRef.ReplaceAllString(before, " ")), sortedTokens(textNumber, textRef.ReplaceAllString(after, " "))) {
		why = append(why, "numbers")
	}
	if len(Clauses(code, before)) != len(Clauses(code, after)) {
		why = append(why, "split_merge")
	}
	if !sameStrings(sortedTokens(textRef, before), sortedTokens(textRef, after)) {
		why = append(why, "cross_ref")
	}
	if measureChanged {
		why = append(why, "measure")
	}
	return why
}

func checkTextEdit(code string, e TextEdit) error {
	switch {
	case strings.HasPrefix(code, "DAO-"), strings.HasPrefix(code, "CORE-"):
		return eventlog.Invalid("%s: the text of the 道 and of the fundamental law changes only by a law ticket (LAW-20 三)", code)
	case !textBatch.MatchString(e.Batch):
		return eventlog.Invalid("batch is 1 to 80 of letters, digits and ._:-")
	case strings.TrimSpace(e.After) == "" || len(e.After) > lawCardMaxText:
		return eventlog.Invalid("after is the law's whole new text, at most %d bytes", lawCardMaxText)
	}
	for _, k := range TextTableKeys {
		v := strings.TrimSpace(e.Table[k])
		if !strings.HasPrefix(v, "不变") {
			return eventlog.Invalid("table.%s must say 不变 and how (LAW-20 二): a version that changes it is a law ticket", k)
		}
		if len(v) > 600 {
			return eventlog.Invalid("table.%s is at most 600 bytes", k)
		}
	}
	if len(e.Table) != len(TextTableKeys) {
		return eventlog.Invalid("table has exactly the eight items: %s", strings.Join(TextTableKeys, ", "))
	}
	for _, k := range e.Kinds {
		if !textKinds[k] {
			return eventlog.Invalid("kind %q is not wording, cross_ref, split_merge, head, numbering or measure_impl", k)
		}
	}
	for id, m := range e.Measures {
		if strings.TrimSpace(m) == "" || len(m) > lawCardMaxText {
			return eventlog.Invalid("measures.%s is a measure's whole new text, at most %d bytes", id, lawCardMaxText)
		}
	}
	return nil
}

// newStandards applies the measures to a law's standards, the rest carried
// over; changed says whether any measure moved.
func newStandards(raw any, measures map[string]string) (any, bool, error) {
	if len(measures) == 0 {
		return raw, false, nil
	}
	list, _ := raw.([]any)
	out := make([]any, len(list))
	seen := map[string]bool{}
	changed := false
	for i, s := range list {
		m, ok := s.(map[string]any)
		if !ok {
			out[i] = s
			continue
		}
		c := map[string]any{}
		for k, v := range m {
			c[k] = v
		}
		id, _ := m["id"].(string)
		if nm, ok := measures[id]; ok {
			seen[id] = true
			if old, _ := m["measure"].(string); old != nm {
				c["measure"], changed = nm, true
			}
		}
		out[i] = c
	}
	for id := range measures {
		if !seen[id] {
			return nil, false, eventlog.Invalid("measures.%s: the law has no standard %s", id, id)
		}
	}
	return out, changed, nil
}

// lawByCode is the law in force with this code.
func lawByCode(ctx context.Context, tx pgx.Tx, code string) (Law, error) {
	laws, err := currentLaws(ctx, tx)
	if err != nil {
		return Law{}, err
	}
	for _, l := range laws {
		if l.Code == code && l.Status != RepealedStatus {
			return l, nil
		}
	}
	return Law{}, eventlog.Invalid("no law %s in force", code)
}

// MaintainText records one version of a law's text (LAW-20 三).
func MaintainText(ctx context.Context, db eventlog.DB, by, code string, e TextEdit) (TextVersion, error) {
	if err := checkTextEdit(code, e); err != nil {
		return TextVersion{}, err
	}
	var out TextVersion
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := lockRegister(ctx, tx); err != nil {
			return err
		}
		prev, err := lawByCode(ctx, tx, code)
		if err != nil {
			return err
		}
		if e.Before != prev.Text {
			return eventlog.Invalid("%s: before is not the law's text as it stands (version %d)", code, prev.Version)
		}
		std, measureChanged, err := newStandards(prev.Standards, e.Measures)
		if err != nil {
			return err
		}
		if e.After == prev.Text && !measureChanged {
			return eventlog.Invalid("%s: the version changes nothing", code)
		}
		why := mustCheck(code, prev.Text, e.After, measureChanged)
		maint := map[string]any{"by": by, "batch": e.Batch, "must_check": len(why) > 0, "table": tableBody(e.Table)}
		if len(why) > 0 {
			maint["reasons"] = toAny(why)
		}
		if len(e.Kinds) > 0 {
			maint["kinds"] = toAny(e.Kinds)
		}
		next := prev
		next.Op, next.Text, next.Standards, next.Source = "text", e.After, std, "text_maintenance "+e.Batch
		if err := appendLawWith(ctx, tx, prev, true, next, maint); err != nil {
			return err
		}
		out = TextVersion{Law: prev.Law, Code: code, Version: prev.Version + 1, MustCheck: len(why) > 0, Reasons: why}
		return nil
	})
	return out, err
}

func tableBody(t map[string]string) map[string]any {
	out := map[string]any{}
	for _, k := range TextTableKeys {
		out[k] = strings.TrimSpace(t[k])
	}
	return out
}

func toAny(ss []string) []any {
	out := make([]any, len(ss))
	for i, s := range ss {
		out[i] = s
	}
	return out
}

// lawVersions are a law's recorded versions by version number.
func lawVersions(ctx context.Context, tx pgx.Tx, n string) (map[int]eventlog.Row, error) {
	rows, err := eventlog.OfType(ctx, tx, "law_recorded", time.Time{}, time.Now().Add(time.Hour))
	if err != nil {
		return nil, err
	}
	out := map[int]eventlog.Row{}
	for _, r := range rows {
		if r.Stream == LawStream(n) {
			v, _ := r.Body["version"].(float64)
			out[int(v)] = r
		}
	}
	return out, nil
}

// TextVerdictResult is what a verdict did.
type TextVerdictResult struct {
	Code     string `json:"code"`
	Version  int    `json:"version"`
	Verdict  string `json:"verdict"`
	Reverted bool   `json:"reverted"`
	// Later is set when meaning_changed found later versions on top: the
	// version is not reverted by the store, the legislation line reverts it
	// with a new version and a law ticket.
	Later bool `json:"later,omitempty"`
}

// JudgeText records the audit line's verdict on one text version and, when
// the meaning changed and the version is the law as it stands, reverts it.
func JudgeText(ctx context.Context, db eventlog.DB, by, code string, version int, verdict, note string) (TextVerdictResult, error) {
	if verdict != TextVerdictOK && verdict != TextVerdictChanged {
		return TextVerdictResult{}, eventlog.Invalid("verdict is ok or meaning_changed")
	}
	if verdict == TextVerdictChanged && strings.TrimSpace(note) == "" || len(note) > 2000 {
		return TextVerdictResult{}, eventlog.Invalid("note says which item changed (required for meaning_changed), at most 2000 bytes")
	}
	res := TextVerdictResult{Code: code, Version: version, Verdict: verdict}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := lockRegister(ctx, tx); err != nil {
			return err
		}
		cur, err := lawByCode(ctx, tx, code)
		if err != nil {
			return err
		}
		vs, err := lawVersions(ctx, tx, cur.Law)
		if err != nil {
			return err
		}
		v, ok := vs[version]
		if !ok || v.Body["op"] != "text" {
			return eventlog.Invalid("%s has no text version %d", code, version)
		}
		if done, err := eventlog.HasBody(ctx, tx, "law_text_verdict", "", map[string]any{"law": cur.Law, "version": version}); err != nil || done {
			if err != nil {
				return err
			}
			return eventlog.Invalid("%s version %d already has a verdict", code, version)
		}
		body := map[string]any{"law": cur.Law, "code": code, "version": version, "verdict": verdict, "by": by}
		if note != "" {
			body["note"] = note
		}
		if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: LawTextStream(cur.Law), Type: "law_text_verdict", Actor: "controller", Body: body}); err != nil {
			return err
		}
		if verdict != TextVerdictChanged {
			return nil
		}
		if cur.Version != version {
			res.Later = true
			return nil
		}
		was, ok := vs[version-1]
		if !ok {
			return eventlog.Invalid("%s has no version %d to revert to", code, version-1)
		}
		back := lawOf(was)
		next := cur
		next.Op, next.Text, next.Standards, next.Source = "text_revert", back.Text, back.Standards, "text_revert of version "+strconv.Itoa(version)
		if err := appendLawWith(ctx, tx, cur, true, next, map[string]any{"by": by, "reverts": version, "must_check": false}); err != nil {
			return err
		}
		res.Reverted = true
		return nil
	})
	return res, err
}

// TextReadings are LAW-20's readings (s-living), computed from the ledger now.
type TextReadings struct {
	// Since is when LAW-20 came in force (its first version); Day30 counts
	// from it.
	Since    *time.Time        `json:"since,omitempty"`
	Versions []TextReadingItem `json:"versions"`
	PerWeek  map[string]int    `json:"per_week"`
	Reverts  int               `json:"reverts"`
	// OverdueOpen are versions with no verdict more than two working days
	// after they were written; CheckedLate those whose verdict came later than that.
	OverdueOpen int `json:"overdue_open"`
	CheckedLate int `json:"checked_late"`
	// ChangedNotReverted are versions judged meaning_changed that are still
	// not reverted (later versions were on top): the legislation line owes
	// their revert (LAW-20 三: reverted at once).
	ChangedNotReverted int `json:"changed_not_reverted"`
	// Sampling is whether two weeks in a row had more than ten versions
	// (LAW-20 三: then the versions that need no one-by-one check may be sampled).
	Sampling bool           `json:"sampling"`
	Day30    map[string]any `json:"day30"`
}

// TextReadingItem is one text version in the readings.
type TextReadingItem struct {
	Code      string     `json:"code"`
	Version   int        `json:"version"`
	At        time.Time  `json:"at"`
	By        string     `json:"by,omitempty"`
	MustCheck bool       `json:"must_check"`
	Reasons   []string   `json:"reasons,omitempty"`
	Verdict   string     `json:"verdict,omitempty"`
	VerdictAt *time.Time `json:"verdict_at,omitempty"`
	Reverted  bool       `json:"reverted,omitempty"`
}

// addWorkdays is t plus n working days (Monday to Friday), in t's location.
func addWorkdays(t time.Time, n int) time.Time {
	for n > 0 {
		t = t.AddDate(0, 0, 1)
		if wd := t.Weekday(); wd != time.Saturday && wd != time.Sunday {
			n--
		}
	}
	return t
}

func isoWeek(t time.Time) string {
	y, w := t.ISOWeek()
	return fmt.Sprintf("%d-W%02d", y, w)
}

// TextMaintenance reads LAW-20's readings.
func TextMaintenance(ctx context.Context, db eventlog.DB, now time.Time) (TextReadings, error) {
	out := TextReadings{Versions: []TextReadingItem{}, PerWeek: map[string]int{}}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		recs, err := eventlog.OfType(ctx, tx, "law_recorded", time.Time{}, now.Add(time.Hour))
		if err != nil {
			return err
		}
		verdicts, err := eventlog.OfType(ctx, tx, "law_text_verdict", time.Time{}, now.Add(time.Hour))
		if err != nil {
			return err
		}
		type key struct {
			law string
			v   int
		}
		vd := map[key]eventlog.Row{}
		reverted := map[key]bool{}
		for _, r := range recs {
			if r.Body["op"] != "text_revert" {
				continue
			}
			law, _ := r.Body["law"].(string)
			if m, ok := r.Body["maintenance"].(map[string]any); ok {
				if v, ok := m["reverts"].(float64); ok {
					reverted[key{law, int(v)}] = true
				}
			}
		}
		for _, r := range verdicts {
			law, _ := r.Body["law"].(string)
			v, _ := r.Body["version"].(float64)
			vd[key{law, int(v)}] = r
		}
		for _, r := range recs {
			law, _ := r.Body["law"].(string)
			v, _ := r.Body["version"].(float64)
			code, _ := r.Body["code"].(string)
			if code == "" {
				code = LawCode(law)
			}
			if code == "LAW-20" && int(v) == 1 && out.Since == nil {
				at := r.At
				out.Since = &at
			}
			switch r.Body["op"] {
			case "text":
			case "text_revert":
				out.Reverts++
				continue
			default:
				continue
			}
			m, _ := r.Body["maintenance"].(map[string]any)
			it := TextReadingItem{Code: code, Version: int(v), At: r.At}
			if m != nil {
				it.By, _ = m["by"].(string)
				it.MustCheck, _ = m["must_check"].(bool)
				if l, ok := m["reasons"].([]any); ok {
					for _, x := range l {
						if s, ok := x.(string); ok {
							it.Reasons = append(it.Reasons, s)
						}
					}
				}
			}
			due := addWorkdays(r.At, 2)
			if d, ok := vd[key{law, int(v)}]; ok {
				it.Verdict, _ = d.Body["verdict"].(string)
				at := d.At
				it.VerdictAt = &at
				it.Reverted = reverted[key{law, int(v)}]
				if it.Verdict == TextVerdictChanged && !it.Reverted {
					out.ChangedNotReverted++
				}
				if d.At.After(due) {
					out.CheckedLate++
				}
			} else if now.After(due) {
				out.OverdueOpen++
			}
			out.PerWeek[isoWeek(r.At)]++
			out.Versions = append(out.Versions, it)
		}
		return nil
	})
	if err != nil {
		return out, err
	}
	// Sampling: two whole weeks in a row with more than ten versions each.
	thisWeek := isoWeek(now)
	weeks := make([]string, 0, len(out.PerWeek))
	for w := range out.PerWeek {
		if w != thisWeek {
			weeks = append(weeks, w)
		}
	}
	sort.Strings(weeks)
	if n := len(weeks); n >= 2 && out.PerWeek[weeks[n-1]] > 10 && out.PerWeek[weeks[n-2]] > 10 {
		out.Sampling = true
	}
	d30 := map[string]any{"versions": 0, "interpretations": "unmeasured: the memory store's clause field is not in force yet"}
	if out.Since != nil {
		end := out.Since.Add(30 * 24 * time.Hour)
		n := 0
		for _, it := range out.Versions {
			if !it.At.Before(*out.Since) && it.At.Before(end) {
				n++
			}
		}
		d30["versions"], d30["from"], d30["to"], d30["over"] = n, out.Since.UTC(), end.UTC(), now.After(end)
	}
	out.Day30 = d30
	return out, nil
}
