package evalreadings

import (
	"math"
	"sort"
	"strings"
)

// lands: LAW-8.6 kind: answer

// Compared is a reading beside the same reading (name and labels) of the
// window just before it, of the same length. Prev is that window's value,
// Delta the change; both are null when either side has no value or the two
// were computed by different definition versions (PrevNote says which).
// PrevLabels are the earlier window's labels where they differ: a reading
// paired by its name alone carries its breakdown there (guard_blocks by_rule).
type Compared struct {
	Reading
	Prev       *float64 `json:"prev"`
	PrevStatus string   `json:"prev_status"`
	Delta      *float64 `json:"delta"`
	PrevNote   string   `json:"prev_note,omitempty"`
	// PrevMet is whether the earlier window met the target; absent when
	// either is unknown.
	PrevMet *bool `json:"prev_met,omitempty"`

	PrevLabels map[string]string `json:"prev_labels,omitempty"`
}

// readingKey names a reading by its name and sorted labels.
func readingKey(r Reading) string {
	keys := make([]string, 0, len(r.Labels))
	for k := range r.Labels {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	b.WriteString(r.Name)
	for _, k := range keys {
		b.WriteString("|" + k + "=" + r.Labels[k])
	}
	return b.String()
}

// Compare pairs each current reading with the previous window's. A name
// with one row in both windows is paired whatever its labels say: such a
// reading's labels carry that window's breakdown ("approvals_decided": "44"),
// not a dimension, and change every day. A name with several rows (one per
// wall, task or repo) pairs row by row on name and labels. A row the previous
// window does not have is "absent" there: for a labelled count that means
// none, not an unmeasured window.
func Compare(cur, prev []Reading) []Compared {
	rows := func(list []Reading) map[string]int {
		n := map[string]int{}
		for _, r := range list {
			n[r.Name]++
		}
		return n
	}
	nowRows, prevRows := rows(cur), rows(prev)
	single := func(name string) bool { return nowRows[name] == 1 && prevRows[name] == 1 }
	key := func(r Reading) string {
		if single(r.Name) {
			return r.Name
		}
		return readingKey(r)
	}
	before := make(map[string]Reading, len(prev))
	for _, r := range prev {
		before[key(r)] = r
	}
	out := make([]Compared, 0, len(cur))
	for _, r := range cur {
		c := Compared{Reading: r, PrevStatus: "absent"}
		p, ok := before[key(r)]
		if ok {
			c.PrevStatus = p.Status
			c.Prev = p.Value
			if p.Goal != nil {
				c.PrevMet = p.Goal.Met
			}
			if readingKey(p) != readingKey(r) {
				c.PrevLabels = p.Labels
			}
			switch {
			case p.Definition.Version != r.Definition.Version:
				c.PrevNote = "definition version " + p.Definition.Version + " then, " + r.Definition.Version + " now: not compared"
			case p.Value != nil && r.Value != nil:
				d := math.Round((*r.Value-*p.Value)*1000) / 1000
				c.Delta = &d
			}
		}
		out = append(out, c)
	}
	return out
}
