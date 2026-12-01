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
type Compared struct {
	Reading
	Prev       *float64 `json:"prev"`
	PrevStatus string   `json:"prev_status"`
	Delta      *float64 `json:"delta"`
	PrevNote   string   `json:"prev_note,omitempty"`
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

// Compare pairs each current reading with the previous window's. A reading
// the previous window does not have is "absent" there: for a labelled count
// (one row per wall or task) that means none, not an unmeasured window.
func Compare(cur, prev []Reading) []Compared {
	before := make(map[string]Reading, len(prev))
	for _, r := range prev {
		before[readingKey(r)] = r
	}
	out := make([]Compared, 0, len(cur))
	for _, r := range cur {
		c := Compared{Reading: r, PrevStatus: "absent"}
		p, ok := before[readingKey(r)]
		if ok {
			c.PrevStatus = p.Status
			c.Prev = p.Value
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
