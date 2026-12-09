package evalreadings

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actionrecord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/opscontext"
)

// maturity_level: the maturity scale M0..M6 (LAW-13), one row per line (a
// seat id on the ledger) and one for the whole tree (labels.scope tree).
// Levels are cumulative: a line is at the highest level whose conditions
// and all lower levels' are met. A condition with no reading, or whose
// reading is unmeasured or too_few, is unmeasured and counts as not met;
// nothing is inferred.
//
//	M1 the line has at least one delivered item (items_delivered of the
//	   ledger.verify.daily record of the window's last day)
//	M2 ci_success_ratio (pipeline all) has a value; main_to_prod_p50_seconds
//	   has a value; the lowest action_rollback_declared_ratio over its rows
//	   with a value is 1 (rows are not pooled); post_release_rework has a value
//	   (version 1 read post_release_fixes, which counts a trailer authors do
//	   not write: 12-audit chose post_release_rework, task m_01M9BA5Q6Y).
//	   These exist only system-wide: the same result for every line.
//	M3 M2 held on each of the last 14 Chicago days; ledger_verify_overdue in
//	   all was 0 on each of them; post_release_fixes per release <= 0.2 (no
//	   per-release reading: unmeasured); the line's graduation standard is
//	   readable (no reading: unmeasured)
//	M4 a Trade/Research business item delivered (no reading: unmeasured);
//	   D10 UNLOCKED in config/d10.yaml
//	M5 M4 for 30 days and business delivery share > 50% (unmeasured)
//	M6 threshold not defined (unmeasured)
//
// The tree is the lowest line, then capped: D10 not UNLOCKED caps it at 3;
// ledger_verify_overdue in all non-zero on more than 7 consecutive days
// ending at the window's last day caps it at 2.

// MaturityDefinitionVersion is maturity_level's version.
const MaturityDefinitionVersion = "2"

const maturityName = "maturity_level"

// maturityDays is how many Chicago days, ending at the window's last day,
// M3 asks a condition to have held on.
const maturityDays = 14

// verifyOverdueCapDays: ledger_verify_overdue non-zero on more consecutive
// days than this caps the tree at M2.
const verifyOverdueCapDays = 7

// maturityReadingNames is the readings label: what the conditions read.
const maturityReadingNames = "ledger.verify.daily:items_delivered,ci_success_ratio,main_to_prod_p50_seconds,action_rollback_declared_ratio,post_release_rework,ledger_verify_overdue,d10.yaml:status"

// matState is one condition's result.
type matState string

const (
	matMet        matState = "met"
	matNotMet     matState = "not_met"
	matUnmeasured matState = "unmeasured"
)

// matAll is a conjunction: not_met if any is, else unmeasured if any is,
// else met.
func matAll(states ...matState) matState {
	out := matMet
	for _, s := range states {
		switch s {
		case matNotMet:
			return matNotMet
		case matMet:
		default:
			out = matUnmeasured
		}
	}
	return out
}

// matHeld is "held on each day": met when every day is met, unmeasured when
// no day could be read, else not_met (a day that cannot be read is not
// held). held counts the met days, first is the first day that could be read.
func matHeld(days []string, states []matState) (st matState, held int, first string) {
	readable := 0
	for i, s := range states {
		if s == matMet {
			held++
		}
		if s != matUnmeasured {
			readable++
			if first == "" {
				first = days[i]
			}
		}
	}
	switch {
	case readable == 0:
		return matUnmeasured, 0, ""
	case held == len(states):
		return matMet, held, first
	}
	return matNotMet, held, first
}

// maturitySystem are the conditions that read the same for every line.
type maturitySystem struct {
	CI, STG, Rollback, PostRelease matState
	// RollbackTiers lists every action_rollback_declared_ratio row with a
	// value, e.g. "B 0.194 / C 0.978 / signed 1".
	RollbackTiers    string
	VerifyOverdue14d matState
	FixesPerRelease  matState
	Graduation       matState
	Business         matState
	D10              matState
	// D10Blocked: d10.yaml was read and does not say UNLOCKED.
	D10Blocked bool
	// VerifyOverdueStreak is the consecutive days, ending at the window's
	// last day, whose record has ledger_verify_overdue in all above 0.
	VerifyOverdueStreak int
	// Note is added to every row (what could not be read and why).
	Note string
}

// maturityLine is one line's own conditions.
type maturityLine struct {
	Line      string
	Delivered matState
	M2Held14d matState
	// Note says how many of the 14 days M2 held.
	Note string
}

// maturityConds are each level's conditions, by label.
var maturityConds = [7][]string{
	nil,
	{"m1_delivered"},
	{"m2_ci", "m2_stg", "m2_rollback", "m2_post_release"},
	{"m3_m2_14d", "m3_verify_overdue_14d", "m3_fixes_per_release", "m3_graduation"},
	{"m4_business", "m4_d10"},
	{"m5"},
	{"m6"},
}

func (sys maturitySystem) conds(l maturityLine) map[string]matState {
	return map[string]matState{
		"m1_delivered": l.Delivered,
		"m2_ci":        sys.CI, "m2_stg": sys.STG, "m2_rollback": sys.Rollback, "m2_post_release": sys.PostRelease,
		"m3_m2_14d": l.M2Held14d, "m3_verify_overdue_14d": sys.VerifyOverdue14d, "m3_fixes_per_release": sys.FixesPerRelease, "m3_graduation": sys.Graduation,
		"m4_business": sys.Business, "m4_d10": sys.D10,
		"m5": matUnmeasured, "m6": matUnmeasured,
	}
}

// maturityLevel is the highest level whose conditions and all lower levels'
// are met, and a sentence saying which conditions of the next level stop it.
func maturityLevel(c map[string]matState) (int, string) {
	for lv := 1; lv < len(maturityConds); lv++ {
		var short []string
		for _, n := range maturityConds[lv] {
			if c[n] != matMet {
				short = append(short, n+" "+string(c[n]))
			}
		}
		if len(short) > 0 {
			return lv - 1, fmt.Sprintf("stops at M%d: M%d needs %s", lv-1, lv, strings.Join(short, ", "))
		}
	}
	return len(maturityConds) - 1, "reaches M6"
}

func maturityDefinition() Definition {
	d := def("event ledger ledger.verify.daily (items_delivered, verify_overdue per line); the readings ci_success_ratio, main_to_prod_p50_seconds, action_rollback_declared_ratio, post_release_rework of the window and of each of its last 14 Chicago days; config/d10.yaml status",
		"level 0..6 per line (labels.line) and for the tree (labels.scope tree); cumulative: M1 items_delivered >= 1; M2 ci_success_ratio, main_to_prod_p50_seconds and post_release_rework have a value (the post-release reading chosen by 12-audit, task m_01M9BA5Q6Y verdict m_01M9CQJ6ME) and the lowest action_rollback_declared_ratio row is 1 (system-wide, m2_scope system); M3 M2 held on each of the last 14 days, ledger_verify_overdue 0 on each, post_release_fixes per release <= 0.2, graduation standard readable; M4 a business item delivered and D10 UNLOCKED; M5 M4 for 30 days and business share > 50%; M6 undefined. A condition with no reading is unmeasured and not met. Tree = lowest line, capped at 3 while D10 is not UNLOCKED and at 2 when ledger_verify_overdue was non-zero on more than 7 consecutive days ending at the window's last day (labels.cap names the binding cap)")
	d.Version, d.Code = MaturityDefinitionVersion, "api/internal/evalreadings/maturity.go"
	return d
}

// maturityRows are the line rows (sorted by line) and the tree row last.
func maturityRows(sys maturitySystem, lines []maturityLine, w Window) []Reading {
	d := maturityDefinition()
	labelsOf := func(c map[string]matState) map[string]string {
		l := map[string]string{"m2_scope": "system", "m2_rollback_tiers": sys.RollbackTiers, "readings": maturityReadingNames}
		for k, v := range c {
			l[k] = string(v)
		}
		return l
	}
	suffix := func(parts ...string) string {
		var keep []string
		for _, p := range parts {
			if p != "" {
				keep = append(keep, p)
			}
		}
		if len(keep) == 0 {
			return ""
		}
		return "; " + strings.Join(keep, "; ")
	}
	sort.Slice(lines, func(i, j int) bool { return lines[i].Line < lines[j].Line })
	var out []Reading
	tree := map[string]matState{}
	low, measured := -1, 0
	var lowest []string
	lowWhy := ""
	for _, ln := range lines {
		c := sys.conds(ln)
		lv, why := maturityLevel(c)
		labels := labelsOf(c)
		labels["line"] = ln.Line
		r := Reading{Name: maturityName, Labels: labels, Unit: "level", Window: w, Definition: d, Note: why + suffix(ln.Note, sys.Note)}
		if ln.Delivered != matUnmeasured {
			r.Value, r.Samples = count(lv), 1
			measured++
			switch {
			case low < 0 || lv < low:
				low, lowest, lowWhy = lv, []string{ln.Line}, why
			case lv == low:
				lowest = append(lowest, ln.Line)
			}
		} else {
			r.Note = "no items_delivered for this line in the record of the window's last day, so M1 is unmeasured; " + r.Note
		}
		out = append(out, finish(r, false))
		for k, v := range c {
			if cur, ok := tree[k]; ok {
				tree[k] = matAll(cur, v)
			} else {
				tree[k] = v
			}
		}
	}
	if len(lines) == 0 {
		tree = sys.conds(maturityLine{Delivered: matUnmeasured, M2Held14d: matUnmeasured})
	}
	labels := labelsOf(tree)
	labels["scope"] = "tree"
	labels["cap"] = "none"
	var caps []string
	if sys.VerifyOverdueStreak > verifyOverdueCapDays {
		caps = append(caps, fmt.Sprintf("verify_overdue (non-zero %d consecutive days) caps at M2", sys.VerifyOverdueStreak))
	}
	if sys.D10Blocked {
		caps = append(caps, "d10 (not UNLOCKED) caps at M3")
	}
	r := Reading{Name: maturityName, Labels: labels, Unit: "level", Window: w, Definition: d}
	if measured == 0 {
		r.Note = "no line's M1 could be read" + suffix(sys.Note)
		return append(out, finish(r, false))
	}
	lv := low
	if sys.VerifyOverdueStreak > verifyOverdueCapDays && lv > 2 {
		lv, labels["cap"] = 2, "verify_overdue"
	}
	if sys.D10Blocked && lv > 3 {
		lv, labels["cap"] = 3, "d10"
	}
	r.Value, r.Samples = count(lv), measured
	r.Note = fmt.Sprintf("lowest of %d lines is M%d (%s; %s)", measured, low, strings.Join(lowest, ", "), lowWhy)
	if len(caps) > 0 {
		r.Note += "; caps in force: " + strings.Join(caps, ", ")
	}
	r.Note += suffix(sys.Note)
	return append(out, finish(r, false))
}

// m2Of reads M2's four conditions from a window's readings.
func m2Of(rows []Reading) (ci, stg, rollback, post matState, tiers string) {
	ci, stg, rollback, post = matUnmeasured, matUnmeasured, matUnmeasured, matUnmeasured
	type tier struct {
		law string
		v   float64
	}
	var ts []tier
	for _, r := range rows {
		ok := r.Status == StatusOK && r.Value != nil
		switch r.Name {
		case "ci_success_ratio":
			if r.Labels["pipeline"] == AllPipelines && ok {
				ci = matMet
			}
		case "main_to_prod_p50_seconds":
			if ok {
				stg = matMet
			}
		case "post_release_rework":
			if ok {
				post = matMet
			}
		case "action_rollback_declared_ratio":
			if ok {
				ts = append(ts, tier{r.Labels["law"], *r.Value})
			}
		}
	}
	if len(ts) == 0 {
		return ci, stg, rollback, post, ""
	}
	sort.Slice(ts, func(i, j int) bool { return ts[i].law < ts[j].law })
	low := ts[0].v
	parts := make([]string, 0, len(ts))
	for _, t := range ts {
		low = min(low, t.v)
		parts = append(parts, t.law+" "+strconv.FormatFloat(t.v, 'f', -1, 64))
	}
	rollback = matNotMet
	if low == 1 {
		rollback = matMet
	}
	return ci, stg, rollback, post, strings.Join(parts, " / ")
}

// D10Read reads the D10 status (decisions[id=D10].status of config/d10.yaml);
// an error means it could not be read.
type D10Read func() (string, error)

// ReadD10 reads the status from d10.yaml beside opsContextPath. Unlike
// opscontext.D10Status it does not turn a missing or unreadable file into
// BLOCKED: maturity_level reads that as unmeasured.
func ReadD10(opsContextPath string) (string, error) {
	d, err := opscontext.LoadD10(opscontext.D10PathBeside(opsContextPath))
	if err != nil {
		return "", err
	}
	return strings.ToUpper(strings.TrimSpace(d.Status)), nil
}

// listedActions serves the action records already read as a lister, so the
// days of a span are split from one read.
func listedActions(recs []actionrecord.Record) actionLister {
	return func(_ context.Context, f actionrecord.Filter) ([]actionrecord.Record, bool, error) {
		var got []actionrecord.Record
		for _, r := range recs {
			if !r.At.Before(f.Since) && r.At.Before(f.Until) {
				got = append(got, r)
			}
		}
		return got, false, nil
	}
}

// rowsIn are the rows at or after from and before to.
func rowsIn(rows []eventlog.Row, from, to time.Time) []eventlog.Row {
	var out []eventlog.Row
	for _, r := range rows {
		if !r.At.Before(from) && r.At.Before(to) {
			out = append(out, r)
		}
	}
	return out
}

// maturityReadings computes maturity_level for w from the window's readings
// already computed (out) and the last 14 Chicago days of the same readings,
// each read over its own 1-day window. Each source is read once over the
// 14 days (through the readout's memo) and split per day.
func (s ledgerSource) maturityReadings(ctx context.Context, out []Reading, w Window) ([]Reading, error) {
	n := w.To.In(Zone)
	days := make([]Window, maturityDays)
	names := make([]string, maturityDays)
	for i := range days {
		days[i] = ClosedWindow(time.Date(n.Year(), n.Month(), n.Day()-(maturityDays-1-i), 12, 0, 0, 0, Zone), 1)
		names[i] = days[i].From.In(Zone).Format(time.DateOnly)
	}
	from := days[0].From
	span := Window{From: from, To: w.To}

	// The ledger.verify.daily records: day D's is written after D ends.
	recs, err := s.ofType(LedgerVerifyType, from.Add(-time.Hour), w.To.Add(48*time.Hour))
	if err != nil {
		return nil, fmt.Errorf("%s: %w", LedgerVerifyType, err)
	}
	byDay := map[string]map[string]any{}
	for _, r := range recs {
		if d := str(r.Body, "day"); d != "" && byDay[d] == nil {
			byDay[d] = r.Body
		}
	}
	linesOf := func(day string) (map[string]any, bool) {
		rec := byDay[day]
		if rec == nil {
			return nil, false
		}
		l, _ := rec["lines"].(map[string]any)
		return l, true
	}
	delivered := func(day, line string) matState {
		lines, ok := linesOf(day)
		if !ok {
			return matUnmeasured
		}
		c, _ := lines[line].(map[string]any)
		v, ok := c["items_delivered"]
		if !ok {
			return matUnmeasured
		}
		if intOf(v) >= 1 {
			return matMet
		}
		return matNotMet
	}

	// The action records of the 14 days, read once; a failed or cut read
	// falls back to one read per day.
	acts := s.actions
	if s.actions != nil {
		if rs, cut, err := windowActions(ctx, s.actions, span); err == nil && !cut {
			acts = listedActions(rs)
		}
	}
	runs, err := s.latestByKey("pipeline_seen", "uid", from)
	if err != nil {
		return nil, fmt.Errorf("pipeline_seen: %w", err)
	}
	deploys, err := s.ofType("release.deploy.finished", from.Add(-mainLookback), w.To)
	if err != nil {
		return nil, fmt.Errorf("release.deploy.finished: %w", err)
	}
	mains, err := s.ofType("git.main.advanced", from.Add(-mainLookback), w.To)
	if err != nil {
		return nil, fmt.Errorf("git.main.advanced: %w", err)
	}
	// One trailer read for every landed commit of the 14 days; the days
	// then find them in the cache.
	trailersOf(ctx, s.read, landedCommits(runs, span))

	// The window's own M2.
	winRows := out
	winActs := s.actions
	if !w.From.Before(from) {
		winActs = acts
	}
	winRows = append(winRows[:len(winRows):len(winRows)], agentActionReadings(ctx, winActs, w)...)
	sys := maturitySystem{FixesPerRelease: matUnmeasured, Graduation: matUnmeasured, Business: matUnmeasured}
	sys.CI, sys.STG, sys.Rollback, sys.PostRelease, sys.RollbackTiers = m2Of(winRows)
	var notes []string

	// M2 of each day (system-wide), and the verify_overdue total of each.
	dayM2 := make([]matState, maturityDays)
	dayVerify := make([]matState, maturityDays)
	totals := make([]int, maturityDays)
	for i, d := range days {
		rows := ciReadings(runs, d)
		rows = append(rows, envDeployReadings("prod", rowsIn(deploys, d.From, d.To), rowsIn(deploys, d.From.Add(-mainLookback), d.From), rowsIn(mains, d.From.Add(-mainLookback), d.To), d)...)
		rows = append(rows, agentActionReadings(ctx, acts, d)...)
		rows = append(rows, s.reworkReadings(ctx, runs, rowsIn(deploys, from, d.To), d)...)
		ci, stg, rb, post, _ := m2Of(rows)
		dayM2[i] = matAll(ci, stg, rb, post)
		lines, ok := linesOf(names[i])
		if !ok {
			dayVerify[i], totals[i] = matUnmeasured, -1
			continue
		}
		for _, l := range lines {
			c, _ := l.(map[string]any)
			totals[i] += intOf(c["verify_overdue"])
		}
		dayVerify[i] = matMet
		if totals[i] > 0 {
			dayVerify[i] = matNotMet
		}
	}
	var held int
	var first string
	sys.VerifyOverdue14d, held, first = matHeld(names, dayVerify)
	if sys.VerifyOverdue14d != matUnmeasured {
		notes = append(notes, fmt.Sprintf("ledger_verify_overdue 0 on %d of %d days from %s", held, maturityDays, first))
	}
	for i := maturityDays - 1; i >= 0 && totals[i] > 0; i-- {
		sys.VerifyOverdueStreak++
	}
	notes = append(notes, "m3_fixes_per_release: no reading gives post_release_fixes per release", "m3_graduation, m4_business, m5, m6: no reading")

	switch {
	case s.d10 == nil:
		sys.D10 = matUnmeasured
		notes = append(notes, "D10 is not read on this platform: m4_d10 unmeasured, no d10 cap")
	default:
		st, err := s.d10()
		switch {
		case err != nil:
			sys.D10 = matUnmeasured
			notes = append(notes, "d10.yaml could not be read ("+err.Error()+"): m4_d10 unmeasured, no d10 cap")
		case st == "UNLOCKED":
			sys.D10 = matMet
		default:
			sys.D10, sys.D10Blocked = matNotMet, true
			notes = append(notes, "D10 "+st)
		}
	}
	sys.Note = strings.Join(notes, "; ")

	lastLines, _ := linesOf(names[maturityDays-1])
	lines := make([]maturityLine, 0, len(lastLines))
	for _, id := range sortedKeys(lastLines) {
		ln := maturityLine{Line: id, Delivered: delivered(names[maturityDays-1], id)}
		per := make([]matState, maturityDays)
		for i := range days {
			per[i] = matAll(delivered(names[i], id), dayM2[i])
		}
		var h int
		var f string
		ln.M2Held14d, h, f = matHeld(names, per)
		if ln.M2Held14d != matUnmeasured {
			ln.Note = fmt.Sprintf("M2 held on %d of %d days from %s", h, maturityDays, f)
		}
		lines = append(lines, ln)
	}
	rows := maturityRows(sys, lines, w)
	if len(lastLines) == 0 {
		tree := &rows[len(rows)-1]
		tree.Note = "no " + LedgerVerifyType + " record of " + names[maturityDays-1] + " names a line; " + tree.Note
	}
	return rows, nil
}
