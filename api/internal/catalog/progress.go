package catalog

import (
	"encoding/json"
	"log/slog"
	"time"
)

// GoodOf is how many of a set are as they should be.
type GoodOf struct {
	Good int `json:"good"`
	Of   int `json:"of"`
}

// ProgressPoint is one kept day's score of the map's cards (DailyPoint), apart
// from the rest of the day so a card reads a small part (m_01M9E5KAA5). A
// score nil was not measured that day.
type ProgressPoint struct {
	Date string `json:"date"`
	// DomainsGood: the domains whose overall light is good, of all.
	DomainsGood *GoodOf `json:"domains_good"`
	// OnMap: the files of the table's repository on the map, of all.
	OnMap *GoodOf `json:"on_map"`
	// Reviewed: the entries off the map somebody reviewed, of all.
	Reviewed *GoodOf `json:"reviewed"`
}

// score sets p's scores from this round's status.
func (s *Scanner) score(p *ProgressPoint, st *Status) {
	if len(st.Domains) > 0 {
		g := GoodOf{Of: len(st.Domains)}
		for _, d := range st.Domains {
			if d.Overall == Good {
				g.Good++
			}
		}
		p.DomainsGood = &g
	}
	k, ok := s.keptSections()
	if !ok {
		return
	}
	if pool, _ := s.Last(k.Repo); pool != nil && pool.Measured {
		p.OnMap = &GoodOf{Good: pool.OnMap, Of: pool.Total}
		p.Reviewed = &GoodOf{Good: len(pool.Entries) - pool.Unreviewed, Of: len(pool.Entries)}
	}
}

// progressOf is the kept days that have a score, oldest first; never nil.
func progressOf(days []DailyPoint) []ProgressPoint {
	out := []ProgressPoint{}
	for _, d := range days {
		if d.Score != nil {
			out = append(out, *d.Score)
		}
	}
	return out
}

const keptShort = "short-workloads"

// settleFor is how long a workload has been seen short of replicas before an
// alive light counts it: a restart seen by one scan round is over by the
// next, a fault is still there.
const settleFor = Every / 2

// settling returns health with the workloads first seen short less than
// settleFor ago marked Settling, and keeps when each short one was first seen.
func (s *Scanner) settling(health map[string]Health) map[string]Health {
	since := map[string]time.Time{}
	if raw, err := s.kept().Read(keptShort); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &since)
	}
	now, next, out := s.now(), map[string]time.Time{}, make(map[string]Health, len(health))
	for key, h := range health {
		if h.Judged && h.Ready < h.Desired {
			at, ok := since[key]
			if !ok {
				at = now
			}
			next[key] = at
			h.Settling = now.Sub(at) < settleFor
		}
		out[key] = h
	}
	if raw, err := json.Marshal(next); err == nil {
		if err := s.kept().Write(keptShort, raw); err != nil {
			slog.Warn("catalog: keep the workloads short of replicas", "err", err)
		}
	}
	return out
}
