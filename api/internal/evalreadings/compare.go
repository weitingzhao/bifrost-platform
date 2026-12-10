package evalreadings

import (
	"math"
	"sort"
	"strconv"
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
// none, not an unmeasured window. The other way round, a labelled count only
// the previous window has follows the current rows with value 0 (stopped).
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
	return append(out, stopped(out, prev, key)...)
}

// stopped is a row of value 0 for each labelled count of the previous window
// that the current one, where the name is measured by the same definition, has
// no row for. A row one of whose labels is a number is left out: such a label
// is its window's breakdown, and the row it belongs to may only have changed.
func stopped(cur []Compared, prev []Reading, key func(Reading) string) []Compared {
	have := map[string]bool{}
	measured := map[string]Reading{}
	partly := map[string]bool{} // a count still missing part of its records: its rows are not all there
	for _, c := range cur {
		partly[c.Name] = partly[c.Name] || c.Unit == "count" && c.Status == StatusTooFew
		have[key(c.Reading)] = true
		if c.Status == StatusOK {
			measured[c.Name] = c.Reading
		}
	}
	var out []Compared
	for _, p := range prev {
		now, ok := measured[p.Name]
		if !ok || partly[p.Name] || p.Unit != "count" || p.Value == nil || *p.Value == 0 || len(p.Labels) == 0 ||
			have[key(p)] || now.Definition.Version != p.Definition.Version || breakdown(p.Labels) {
			continue
		}
		zero, delta := 0.0, -*p.Value
		c := Compared{Reading: p, Prev: p.Value, PrevStatus: p.Status, Delta: &delta}
		if p.Goal != nil {
			c.PrevMet = p.Goal.Met
		}
		c.Value, c.Status, c.Samples, c.Window, c.Goal = &zero, StatusOK, 0, now.Window, nil
		c.Note = "no record in this window; the window before had some"
		out = append(out, c)
	}
	return out
}

func breakdown(labels map[string]string) bool {
	for _, v := range labels {
		if _, err := strconv.ParseFloat(v, 64); err == nil {
			return true
		}
	}
	return false
}
