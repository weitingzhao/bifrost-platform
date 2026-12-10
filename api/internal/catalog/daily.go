package catalog

import (
	"context"
	"encoding/json"
	"log/slog"
	"math"
	"sort"
	"time"
	_ "time/tzdata" // the Owner's zone, whatever the image carries
)

// Daily readings, for the plan's criteria R6:6.9 that need a value per day:
// each read route's calls over 24 hours, how long a new main commit waits to
// be on the map, the pool's oldest entry (LAW-10), the walls' counts and the
// class checks' counts.
// Each round keeps today's point, one per Chicago day, the last DailyDays of
// them; the status carries them. They measure; they refuse nothing.

// DailyDays is how many days of points are kept.
const DailyDays = 90

// ReadRoutes are the map's read routes whose daily calls are kept.
var ReadRoutes = []string{"/api/v1/catalog/status", "/api/v1/catalog/domain", "/api/v1/catalog/owner",
	"/api/v1/catalog/unperceived", "/api/v1/catalog/index", "/api/v1/catalog/users", "/api/v1/catalog/seats", "/api/v1/catalog/repo-users", "/api/v1/catalog/repositories"}

const keptDaily = "daily"
const keptSeen = "seen"

// SeenMax is how many sightings of new main commits are kept: more than one
// day's, which reach 200.
const SeenMax = 1000

// Sighting is one new main commit of a repository and the round that first
// read it. LagSeconds is how long it waited for the map: from the commit's
// time, or from the repository's last good read when that is later, since a
// commit made before that read and not in it had not landed yet.
type Sighting struct {
	Repo       string    `json:"repo"`
	Commit     string    `json:"commit"`
	Committed  time.Time `json:"committed"`
	Seen       time.Time `json:"seen"`
	LagSeconds int64     `json:"lag_seconds"`
}

// DailyPoint is one Chicago day as the last round of that day read it; the
// days before 2026-12-10 are UTC days.
type DailyPoint struct {
	Date string    `json:"date"`
	At   time.Time `json:"at"`
	// Reads are each read route's calls over the 24 hours before At; nil
	// when the counts could not be read.
	Reads map[string]int `json:"reads"`
	// OldestDays is each repository's oldest pool entry in days (absent:
	// an empty pool); MaxOldestDays the largest of them.
	OldestDays    map[string]int `json:"oldest_days"`
	MaxOldestDays int            `json:"max_oldest_days"`
	// Seen counts the new main commits first read that day, MaxLagSeconds
	// the longest wait; RoundSeconds is one round, the bar is two.
	Seen          int   `json:"seen"`
	MaxLagSeconds int64 `json:"max_lag_seconds"`
	RoundSeconds  int64 `json:"round_seconds"`
	// LagRule is the rule the wait was counted by: 2 (12-10) left out the
	// time a commit waited to land, which the days before count.
	LagRule int `json:"lag_rule,omitempty"`
	// Walls are the day's wall counts with the rule they were counted by
	// (#804); nil when the walls were not measured.
	Walls *DailyWalls `json:"walls,omitempty"`
	// Claims is the day's claim counts (claims.go).
	Claims *DailyClaims `json:"claims,omitempty"`
	// Landing is the day's clause counts (landing.go), when measured.
	Landing *DailyLanding `json:"landing,omitempty"`
	// Payload is the day's payload package counts (payload.go).
	Payload *DailyPayload `json:"payload,omitempty"`
	// ServerBypass is the day's server imports around the domains' entries
	// (serverbypass.go), when the uses were read.
	ServerBypass *DailyServerBypass `json:"server_bypass,omitempty"`
	// Checks are the day's class checks (status checks[]) by class, the
	// measured ones only; the readings map_check_<class> read them.
	Checks map[string]DailyCheck `json:"checks,omitempty"`
	// Score is the day's scores (progress.go); the status serves them apart.
	Score *ProgressPoint `json:"score,omitempty"`
}

// DailyCheck is one class check's counts on a day.
type DailyCheck struct {
	Registered    int `json:"registered"`
	Live          int `json:"live"`
	NotRegistered int `json:"not_registered"`
	NotLive       int `json:"not_live"`
	Problems      int `json:"problems"`
	// Naming is how many entries break the naming rule (seat only, ISSUE-51).
	Naming int `json:"naming,omitempty"`
	// Expected are the differences that count as none; Rule is the version
	// of the rule that counted (0: the first), so a count that fell because
	// the rule changed does not read as fixed.
	Expected int `json:"expected,omitempty"`
	Rule     int `json:"rule,omitempty"`
}

// checkRule is each class's rule version, where it changed: 2 (12-09) moved
// the silent event types and the charts' own rule groups to Expected.
var checkRule = map[string]int{"event": 2, "prometheus-rule": 2}

// dailyChecks keeps the measured checks' counts; nil when none was measured.
func dailyChecks(checks []ClassCheck) map[string]DailyCheck {
	var out map[string]DailyCheck
	for _, c := range checks {
		if !c.Measured || c.Class == "" {
			continue
		}
		if out == nil {
			out = map[string]DailyCheck{}
		}
		out[c.Class] = DailyCheck{Registered: c.Registered, Live: c.Live, NotRegistered: len(c.NotRegistered), NotLive: len(c.NotLive), Problems: len(c.Problems), Naming: len(c.Naming), Expected: len(c.Expected), Rule: checkRule[c.Class]}
	}
	return out
}

// DailyLanding is one day's clause counts.
type DailyLanding struct {
	Rule     int `json:"rule"`
	Total    int `json:"total_clauses"`
	Exempt   int `json:"exempt"`
	Landed   int `json:"landed"`
	Unlanded int `json:"unlanded"`
	// ByDomain is the day's LandingReading.ByDomain.
	ByDomain map[string]DomainLanding `json:"by_domain,omitempty"`
}

// DailyClaims is one day's claim counts.
type DailyClaims struct {
	Rule       int `json:"rule"`
	Files      int `json:"files"`
	Wide       int `json:"wide"`
	Unrowed    int `json:"unrowed"`
	WeakRows   int `json:"weak_rows"`
	MixedRows  int `json:"mixed_rows"`
	MixedFiles int `json:"mixed_files"`
	Unknown    int `json:"unknown_files"`
}

// DailyWalls is one day's wall counts.
type DailyWalls struct {
	Rule     int `json:"rule"`
	Total    int `json:"total"`
	Anchored int `json:"anchored"`
	Orphan   int `json:"orphan"`
	Stale    int `json:"stale"`
	Broken   int `json:"broken"`
	Excluded int `json:"excluded"`
	Primary  int `json:"primary"`
	Complete int `json:"complete"`
	Overdue  int `json:"overdue"`
	// Probes, Mismatch (declared_mismatch) and NotAWall as the reading
	// counts them (walls rule 22).
	Probes   int `json:"probes"`
	Mismatch int `json:"declared_mismatch"`
	NotAWall int `json:"not_a_wall"`
}

// noteSighting keeps a new main commit of repo when the commit's time can be
// read (Scanner.CommitTime). lastRead is the last read without it, zero when
// that read failed. Called with the scanner's lock held.
func (s *Scanner) noteSighting(ctx context.Context, repo, before, commit string, lastRead, now time.Time) {
	if s.CommitTime == nil || before == "" || commit == "" || before == commit {
		return
	}
	c, cancel := context.WithTimeout(ctx, 10*time.Second)
	at, err := s.CommitTime(c, repo, commit)
	cancel()
	if err != nil || at.IsZero() {
		return
	}
	var list []Sighting
	if raw, err := s.kept().Read(keptSeen); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &list)
	}
	from := at
	if lastRead.After(from) {
		from = lastRead
	}
	lag := int64(now.Sub(from) / time.Second)
	if lag < 0 {
		lag = 0
	}
	list = append(list, Sighting{Repo: repo, Commit: commit, Committed: at.UTC(), Seen: now.UTC(), LagSeconds: lag})
	if len(list) > SeenMax {
		list = list[len(list)-SeenMax:]
	}
	if raw, err := json.Marshal(list); err == nil {
		if err := s.kept().Write(keptSeen, raw); err != nil {
			slog.Warn("catalog: keep sightings", "err", err)
		}
	}
}

var ownersZone = func() *time.Location {
	if loc, err := time.LoadLocation("America/Chicago"); err == nil {
		return loc
	}
	return time.UTC
}()

// dayOf is the date t falls on where the Owner is.
func dayOf(t time.Time) string { return t.In(ownersZone).Format("2006-01-02") }

// keepDaily writes today's point and returns the kept days, oldest first.
func (s *Scanner) keepDaily(ctx context.Context, in StatusInputs, now time.Time, walls *WallsReading, c *ClaimsReading, landing *LandingReading, checks []ClassCheck, score *ProgressPoint) []DailyPoint {
	var days []DailyPoint
	if raw, err := s.kept().Read(keptDaily); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &days)
	}
	date := dayOf(now)
	p := DailyPoint{Date: date, At: now.UTC(), OldestDays: map[string]int{}, RoundSeconds: int64(Every / time.Second), LagRule: 2, Checks: dailyChecks(checks), Score: score}
	if score != nil {
		score.Date = date
	}
	if walls != nil && walls.Measured {
		p.Walls = &DailyWalls{Rule: walls.Rule, Total: walls.Total, Anchored: walls.Anchored, Orphan: walls.Orphan,
			Stale: walls.Stale, Broken: walls.Broken, Excluded: walls.Excluded,
			Primary: walls.Primary, Complete: walls.Complete, Overdue: walls.Overdue,
			Probes: walls.Probes, Mismatch: len(walls.DeclaredMismatch), NotAWall: walls.NotAWall}
	}
	if landing != nil && landing.Measured {
		p.Landing = &DailyLanding{Rule: landing.Rule, Total: landing.TotalClauses, Exempt: landing.Exempt, Landed: landing.Landed, Unlanded: landing.Unlanded}
		if len(landing.ByDomain) > 0 {
			p.Landing.ByDomain = map[string]DomainLanding{}
			for d, sh := range landing.ByDomain {
				p.Landing.ByDomain[d] = *sh
			}
		}
	}
	p.Payload = s.dailyPayload(days, date)
	p.ServerBypass = s.dailyServerBypass(ctx, in)
	if c != nil {
		unknown := 0
		for _, n := range c.Unknown {
			unknown += n
		}
		p.Claims = &DailyClaims{Rule: c.Rule, Files: c.Files, Wide: c.Wide, Unrowed: c.Unrowed, WeakRows: c.WeakRows,
			MixedRows: c.MixedRows, MixedFiles: c.MixedFiles, Unknown: unknown}
	}
	if in.Requests != nil {
		if counts, err := in.Requests(ctx, ReadRoutes, 24*time.Hour); err == nil {
			p.Reads = map[string]int{}
			for _, r := range ReadRoutes {
				p.Reads[r] = int(math.Round(counts[r].Total))
			}
		}
	}
	var repos []string
	if raw, err := s.kept().Read(keptRepos); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &repos)
	}
	for _, r := range repos {
		if pool, _ := s.Last(r); pool != nil && pool.OldestDays != nil {
			p.OldestDays[r] = *pool.OldestDays
			if *pool.OldestDays > p.MaxOldestDays {
				p.MaxOldestDays = *pool.OldestDays
			}
		}
	}
	var seen []Sighting
	if raw, err := s.kept().Read(keptSeen); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &seen)
	}
	for _, x := range seen {
		if dayOf(x.Seen) == date {
			p.Seen++
			if x.LagSeconds > p.MaxLagSeconds {
				p.MaxLagSeconds = x.LagSeconds
			}
		}
	}
	if score != nil {
		score.KeptUp = &KeptUp{Seconds: p.MaxLagSeconds, Seen: p.Seen}
	}
	kept := days[:0:0]
	for _, d := range days {
		if d.Date < date { // a later one is a UTC day's, from before the change
			kept = append(kept, d)
		}
	}
	kept = append(kept, p)
	sort.Slice(kept, func(i, j int) bool { return kept[i].Date < kept[j].Date })
	if len(kept) > DailyDays {
		kept = kept[len(kept)-DailyDays:]
	}
	if raw, err := json.Marshal(kept); err == nil {
		if err := s.kept().Write(keptDaily, raw); err != nil {
			slog.Warn("catalog: keep daily readings", "err", err)
		}
	}
	return kept
}
