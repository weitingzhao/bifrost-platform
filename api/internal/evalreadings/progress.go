package evalreadings

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// ProgressDefinitionVersion is the version of the law_landing_* and lane_*
// readings; the definition is shared notes domains/2-lineage/audit/
// spec-line-scorecard-readings-2026-12-01.md (its v2). 2: a window whose last
// landing point is older than the window reads law_landing_* unmeasured
// instead of an older day's count; lane_* unchanged.
const ProgressDefinitionVersion = "2"

// laneLookBack is how far before a window's end a lane's last commit is
// looked for.
const laneLookBack = 30 * 24 * time.Hour

// laneStoppedAfter: a lane whose last commit is older than this is stopped.
const laneStoppedAfter = 7 * 24 * time.Hour

func progressDef(source, rule, file string) Definition {
	d := def(source, rule)
	d.Version, d.Code = ProgressDefinitionVersion, "api/internal/evalreadings/"+file
	return d
}

// landingPoint is one day of the map's kept clause counts (catalog
// DailyLanding inside DailyPoint): one per Chicago day, the day's last round.
type landingPoint struct {
	Date     string
	At       time.Time
	Rule     int `json:"rule"`
	Total    int `json:"total_clauses"`
	Exempt   int `json:"exempt"`
	Landed   int `json:"landed"`
	Unlanded int `json:"unlanded"`
	// ByDomain is the point's split by the domain that carries a clause out
	// (catalog.DomainLanding); points kept before the map split them have none.
	ByDomain map[string]domainLanding `json:"by_domain"`
}

type domainLanding struct {
	Landed   int            `json:"landed"`
	Unlanded int            `json:"unlanded"`
	ByKind   map[string]int `json:"by_kind"`
}

// LandingByDomainDefinitionVersion is law_landing_by_domain's own version: 2
// reads the map's by_domain split (1 was always unmeasured); 3 reads
// unmeasured when the last point is older than the window.
const LandingByDomainDefinitionVersion = "3"

func (p landingPoint) live() int { return p.Total - p.Exempt }

// landingPoints reads the days the map kept with a landing count, oldest
// first, from its status document (GET /catalog/status, field daily).
func landingPoints(raw []byte) ([]landingPoint, error) {
	var doc struct {
		Daily []struct {
			Date    string          `json:"date"`
			At      time.Time       `json:"at"`
			Landing json.RawMessage `json:"landing"`
		} `json:"daily"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	var out []landingPoint
	for _, d := range doc.Daily {
		if len(d.Landing) == 0 || string(d.Landing) == "null" {
			continue
		}
		var p landingPoint
		if err := json.Unmarshal(d.Landing, &p); err != nil {
			return nil, err
		}
		p.Date, p.At = d.Date, d.At
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At.Before(out[j].At) })
	return out, nil
}

// pointBefore is the last point taken before t.
func pointBefore(ps []landingPoint, t time.Time) (landingPoint, bool) {
	var p landingPoint
	ok := false
	for _, x := range ps {
		if !x.At.Before(t) {
			break
		}
		p, ok = x, true
	}
	return p, ok
}

// lawLandingReadings: law_landing_ratio, law_landing_eta_days,
// law_landings_added and law_landing_by_domain, from the map's daily kept
// clause counts. A window reads the last point taken before its end (and
// before its start, for what was added), so a closed window reads the same
// on any day while the map keeps its points (catalog.DailyDays).
func (s ledgerSource) lawLandingReadings(w Window) []Reading {
	const src = "the map's status document (GET /api/v1/catalog/status), daily[].landing: one point per Chicago day, the day's last round"
	ratioDef := progressDef(src, "landed / (total_clauses - exempt) at the last point before the window's end", "progress.go")
	etaDef := progressDef(src, "unlanded at the last point before the window's end / ((its landed - landed at the last point before 7 days earlier) / 7); unmeasured when that is not above 0 or the rule differs", "progress.go")
	addDef := progressDef(src, "landed at the last point before the window's end - landed at the last point before its start; the note gives the change by day", "progress.go")
	byDomainDef := progressDef(src+", landing.by_domain", "per domain: landed / (landed + unlanded) at the last point before the window's end; the note gives both counts and by kind. A clause carried out by several domains counts in each, so the domains do not add up to law_landing_ratio's total; unknown and unassigned are listed as they are", "progress.go")
	byDomainDef.Version = LandingByDomainDefinitionVersion
	byDomain := finish(Reading{Name: "law_landing_by_domain", Unit: "ratio", Window: w, Definition: byDomainDef,
		Note: "the map kept no landing point before the window's end"}, false)
	none := func(note string) []Reading {
		return []Reading{
			finish(Reading{Name: "law_landing_ratio", Unit: "ratio", Window: w, Definition: ratioDef, Note: note}, false),
			finish(Reading{Name: "law_landing_eta_days", Unit: "days", Window: w, Definition: etaDef, Note: note}, false),
			finish(Reading{Name: "law_landings_added", Unit: "count", Window: w, Definition: addDef, Note: note}, false),
			byDomain,
		}
	}
	if s.mapStatus == nil {
		return none("the map's status is not readable on this platform")
	}
	raw, err := s.mapStatus()
	if err != nil || raw == nil {
		return none("the map has kept no status yet")
	}
	ps, err := landingPoints(raw)
	if err != nil {
		return none("the map's status does not read: " + err.Error())
	}
	end, ok := pointBefore(ps, w.To)
	if !ok {
		first := "no point yet"
		if len(ps) > 0 {
			first = "the first is " + ps[0].Date
		}
		return none("the map kept no landing point before the window's end (" + first + ")")
	}
	if end.At.Before(w.From) {
		return none("the map's last landing point (" + end.Date + ") is before the window: no point was kept in it")
	}
	at := fmt.Sprintf("point of %s (rule %d, taken %s)", end.Date, end.Rule, end.At.UTC().Format(time.RFC3339))

	lr := finish(Reading{Name: "law_landing_ratio", Value: ratio(end.Landed, end.live()), Unit: "ratio", Samples: 1, Window: w, Definition: ratioDef,
		Note: fmt.Sprintf("landed %d of %d (%d clauses, %d exempt); %s", end.Landed, end.live(), end.Total, end.Exempt, at)}, false)

	eta := Reading{Name: "law_landing_eta_days", Unit: "days", Window: w, Definition: etaDef}
	if week, ok := pointBefore(ps, w.To.Add(-7*24*time.Hour)); !ok {
		eta.Note = "the map kept no landing point 7 days before the window's end"
	} else if week.Rule != end.Rule {
		eta.Note = fmt.Sprintf("the rule changed between the points (%d, %d)", week.Rule, end.Rule)
	} else if gain := end.Landed - week.Landed; gain <= 0 {
		eta.Note = fmt.Sprintf("landed did not rise over the 7 days (%d to %d)", week.Landed, end.Landed)
	} else {
		left := end.live() - end.Landed
		v := float64(left) / (float64(gain) / 7)
		eta.Value, eta.Samples = &v, 1
		eta.Note = fmt.Sprintf("%d left, %d landed over 7 days; %s", left, gain, at)
	}

	added := Reading{Name: "law_landings_added", Unit: "count", Window: w, Definition: addDef}
	if start, ok := pointBefore(ps, w.From); !ok {
		added.Note = "the map kept no landing point before the window's start"
	} else if start.Rule != end.Rule {
		added.Note = fmt.Sprintf("the rule changed between the points (%d, %d)", start.Rule, end.Rule)
	} else {
		n := float64(end.Landed - start.Landed)
		added.Value, added.Samples = &n, 1
		var days []string
		prev := start
		for _, p := range ps {
			if !p.At.After(start.At) || !p.At.Before(w.To) {
				continue
			}
			if d := p.Landed - prev.Landed; d != 0 {
				days = append(days, fmt.Sprintf("%s %+d", p.Date, d))
			}
			prev = p
		}
		added.Note = "by day: " + orNone(strings.Join(days, ", ")) + "; the map keeps totals only, not which commit or kind a landing came from"
	}
	return append([]Reading{lr, finish(eta, false), finish(added, false)}, landingByDomain(end, at, w, byDomainDef)...)
}

// landingByDomain gives one law_landing_by_domain row per domain of the point,
// or one unmeasured row when the point has no split.
func landingByDomain(p landingPoint, at string, w Window, d Definition) []Reading {
	if len(p.ByDomain) == 0 {
		return []Reading{finish(Reading{Name: "law_landing_by_domain", Unit: "ratio", Window: w, Definition: d,
			Note: "the " + at + " has no split by domain: the map keeps one from the release that added it"}, false)}
	}
	domains := make([]string, 0, len(p.ByDomain))
	for dom := range p.ByDomain {
		domains = append(domains, dom)
	}
	sort.Strings(domains)
	out := make([]Reading, 0, len(domains))
	for _, dom := range domains {
		dl := p.ByDomain[dom]
		kinds := make([]string, 0, len(dl.ByKind))
		for k, n := range dl.ByKind {
			kinds = append(kinds, fmt.Sprintf("%s %d", k, n))
		}
		sort.Strings(kinds)
		out = append(out, finish(Reading{Name: "law_landing_by_domain", Labels: map[string]string{"domain": dom},
			Value: ratio(dl.Landed, dl.Landed+dl.Unlanded), Unit: "ratio", Samples: dl.Landed + dl.Unlanded, Window: w, Definition: d,
			Note: fmt.Sprintf("landed %d, unlanded %d; by kind: %s; %s", dl.Landed, dl.Unlanded, orNone(strings.Join(kinds, ", ")), at)}, false))
	}
	return out
}

func orNone(s string) string {
	if s == "" {
		return "none"
	}
	return s
}

// laneReadings: lane_commits and lane_last_commit_age_days, from the commits
// the landing (bifrost-land) landed and the Work trailer each carries. Only
// repositories that land through bifrost-land are counted.
func (s ledgerSource) laneReadings(ctx context.Context, runs []eventlog.Row, w Window) []Reading {
	const src = "event ledger pipeline_seen pipeline=" + landPipeline + " outcome landed, latest fact per run uid; the landed commit's Work trailer and Claude-Session read from Gitea; only repositories that land through " + landPipeline
	cDef := progressDef(src, "commits landed in the window, by Work id (a commit naming several counts for each); the note splits them by domain of the session", "progress.go")
	aDef := progressDef(src, fmt.Sprintf("days from a Work id's last landed commit (within %d days before the window's end) to the window's end; stopped when more than 7; unassigned is left out", int(laneLookBack.Hours()/24)), "progress.go")
	type landed struct {
		repo, commit string
		at           time.Time
	}
	var list []landed
	commits := map[[2]string]bool{}
	for _, r := range runs {
		b := r.Body
		if str(b, "pipeline") != landPipeline || str(b, "outcome") != "landed" {
			continue
		}
		done, ok := instant(b, "completed_at")
		if !ok || !done.Before(w.To) || done.Before(w.To.Add(-laneLookBack)) {
			continue
		}
		commit := str(b, "landed_commit")
		if commit == "" {
			commit = str(b, "revision")
		}
		x := landed{repo: str(b, "repo"), commit: commit, at: done}
		list = append(list, x)
		commits[[2]string{x.repo, x.commit}] = true
	}
	if len(list) == 0 {
		return []Reading{
			finish(Reading{Name: "lane_commits", Unit: "count", Window: w, Definition: cDef, Note: "no landed commit in the look-back"}, false),
			finish(Reading{Name: "lane_last_commit_age_days", Unit: "days", Window: w, Definition: aDef, Note: "no landed commit in the look-back"}, false),
		}
	}
	tr, unread := trailersOf(ctx, s.read, commits)
	unreadNote := unreadSessions(unread)
	inWin := map[string]map[string]int{}
	last := map[string]time.Time{}
	for _, x := range list {
		t := tr[[2]string{x.repo, x.commit}]
		ids := t.Work
		if len(ids) == 0 {
			ids = []string{"unrecorded"}
		}
		for _, id := range ids {
			if in(x.at, w) {
				if inWin[id] == nil {
					inWin[id] = map[string]int{}
				}
				inWin[id][s.domain(t.Session)]++
			}
			if x.at.After(last[id]) {
				last[id] = x.at
			}
		}
	}
	var out []Reading
	for _, id := range sortedKeys(inWin) {
		total := 0
		var parts []string
		for _, d := range sortedKeys(inWin[id]) {
			total += inWin[id][d]
			parts = append(parts, fmt.Sprintf("%s %d", d, inWin[id][d]))
		}
		out = append(out, finish(Reading{Name: "lane_commits", Labels: map[string]string{"lane": id}, Value: count(total), Unit: "count", Samples: total, Window: w, Definition: cDef,
			Note: joinNotes("by domain: "+strings.Join(parts, ", "), unreadNote)}, false))
	}
	if len(inWin) == 0 {
		z := finish(Reading{Name: "lane_commits", Unit: "count", Window: w, Definition: cDef, Note: "no commit landed in the window"}, false)
		measuredZero(&z)
		out = append(out, z)
	}
	ages := 0
	for _, id := range sortedKeys(last) {
		if id == "unassigned" || id == "unrecorded" {
			continue
		}
		days := w.To.Sub(last[id]).Hours() / 24
		note := ""
		if w.To.Sub(last[id]) > laneStoppedAfter {
			note = "stopped: no landed commit for more than 7 days"
		}
		out = append(out, finish(Reading{Name: "lane_last_commit_age_days", Labels: map[string]string{"lane": id}, Value: &days, Unit: "days", Samples: 1, Window: w, Definition: aDef,
			Note: joinNotes(note, unreadNote)}, false))
		ages++
	}
	if ages == 0 {
		out = append(out, finish(Reading{Name: "lane_last_commit_age_days", Unit: "days", Window: w, Definition: aDef, Note: joinNotes("no landed commit in the look-back names a Work id", unreadNote)}, false))
	}
	return partial(out, unread)
}
