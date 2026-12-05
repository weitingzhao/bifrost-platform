package agentthreads

import (
	"sort"
)

// ReportedSkills is the union of the skills the hosts' current sets of vendor
// name (a set renewed in the last hookSetStaleAfter), sorted; ok is false when
// the state does not read or no current set of vendor reports skills (a
// client that does not report them leaves Skills null). For the map's skill
// check (catalog StatusInputs.HarnessSkills).
func (h *Handler) ReportedSkills(vendor string) ([]string, bool) {
	st, err := h.rec.State()
	if err != nil {
		return nil, false
	}
	now := h.now().UTC()
	seen := map[string]bool{}
	reported := false
	for _, s := range st.HookSets {
		if s.Vendor != vendor || s.Skills == nil || now.Sub(s.ReportedAt) > hookSetStaleAfter {
			continue
		}
		reported = true
		for _, n := range s.Skills {
			seen[n] = true
		}
	}
	if !reported {
		return nil, false
	}
	out := make([]string, 0, len(seen))
	for n := range seen {
		out = append(out, n)
	}
	sort.Strings(out)
	return out, true
}
