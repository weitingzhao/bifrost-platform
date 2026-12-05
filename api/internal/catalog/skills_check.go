package catalog

import (
	"context"
	"sort"
)

// skillCheck compares the skills main gives Claude (the services manifest of
// the roster's repository) with the skills the hosts' Claude sessions report
// in their heartbeats (StatusInputs.HarnessSkills): not_live are on main and
// reported by no current host, not_registered are reported and not on main
// (a skill kept on one machine only). Hand-written block entries inside the
// skills are not counted here: law_scan_ui_skill_ungenerated counts them.
func (s *Scanner) skillCheck(ctx context.Context, in StatusInputs) ClassCheck {
	c := ClassCheck{Class: "skill", NotRegistered: []string{}, NotLive: []string{}}
	m := s.servicesManifest()
	if m == nil {
		c.Note = "the roster's repository has not been scanned yet"
		return c
	}
	if in.HarnessSkills == nil {
		c.Note = "the hosts' reported skills are not readable on this platform"
		return c
	}
	live, ok := in.HarnessSkills(ctx)
	if !ok {
		c.Note = "no current Claude host reports its skills"
		return c
	}
	main := map[string]bool{}
	for _, n := range m.Claude.Skills {
		main[n] = true
	}
	reported := map[string]bool{}
	for _, n := range live {
		reported[n] = true
		if !main[n] {
			c.NotRegistered = append(c.NotRegistered, n)
		}
	}
	for _, n := range m.Claude.Skills {
		if !reported[n] {
			c.NotLive = append(c.NotLive, n)
		}
	}
	sort.Strings(c.NotRegistered)
	sort.Strings(c.NotLive)
	c.Registered, c.Live, c.Measured = len(main), len(reported), true
	c.Note = "main at " + m.Commit + "; live: the union of the skills the hosts' Claude heartbeats reported in the last 30 days"
	return c
}
