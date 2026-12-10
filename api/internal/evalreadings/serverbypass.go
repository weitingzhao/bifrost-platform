package evalreadings

import (
	"encoding/json"
	"fmt"
	"sort"
	"time"
)

// ServerBypassDefinitionVersion is server_assembly_bypass's version.
const ServerBypassDefinitionVersion = "2"

// bypassPoint is one day of the map's server bypass count (catalog
// DailyServerBypass inside DailyPoint, TD-604): the production imports of
// the server package that are neither the base domain's nor an entry
// package (*/assembly), by the imported package's domain.
type bypassPoint struct {
	Date     string
	At       time.Time
	Rule     int            `json:"rule"`
	Package  string         `json:"package"`
	Total    int            `json:"total"`
	ByDomain map[string]int `json:"by_domain"`
}

// bypassPoints reads the days the map kept with a server_bypass count,
// oldest first. Points kept before the map counted it have no field and
// are left out.
func bypassPoints(raw []byte) ([]bypassPoint, error) {
	var doc struct {
		Daily []struct {
			Date   string          `json:"date"`
			At     time.Time       `json:"at"`
			Bypass json.RawMessage `json:"server_bypass"`
		} `json:"daily"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	var out []bypassPoint
	for _, d := range doc.Daily {
		if len(d.Bypass) == 0 || string(d.Bypass) == "null" {
			continue
		}
		var p bypassPoint
		if err := json.Unmarshal(d.Bypass, &p); err != nil {
			return nil, err
		}
		p.Date, p.At = d.Date, d.At
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At.Before(out[j].At) })
	return out, nil
}

// serverBypassReadings: server_assembly_bypass, the map's count at the last
// point taken before the window's end. One row without labels is the
// total; one row per domain (labels.domain) splits it. Lower is better,
// the end is 0. A window with no such point before its end, or whose last
// point is from before the window (the map stopped keeping them), is
// unmeasured, not 0 and not an older day's count.
func (s ledgerSource) serverBypassReadings(w Window) []Reading {
	const src = "the map's status document (GET /api/v1/catalog/status), daily[].server_bypass: one point per Chicago day, the day's last round"
	d := def(src, "at the last point taken inside the window (a window whose last point is older reads unmeasured): the row without labels is total, the server package's production imports that are neither the base domain's nor */assembly nor the server itself; each domain row is by_domain[domain], the imported package's domain (unknown: no row in the ownership table). Lower is better; the end is 0")
	d.Version, d.Code = ServerBypassDefinitionVersion, "api/internal/evalreadings/serverbypass.go"
	none := func(note string) []Reading {
		return []Reading{finish(Reading{Name: "server_assembly_bypass", Unit: "count", Window: w, Definition: d, Note: note}, false)}
	}
	if s.mapStatus == nil {
		return none("the map's status is not readable on this platform")
	}
	raw, err := s.mapStatus()
	if err != nil || raw == nil {
		return none("the map has kept no status yet")
	}
	ps, err := bypassPoints(raw)
	if err != nil {
		return none("the map's status does not read: " + err.Error())
	}
	var end bypassPoint
	ok := false
	for _, p := range ps {
		if !p.At.Before(w.To) {
			break
		}
		end, ok = p, true
	}
	if !ok {
		return none("the map kept no server_bypass point before the window's end: it keeps one from the release that added it")
	}
	if end.At.Before(w.From) {
		return none(fmt.Sprintf("the map's last server_bypass point (%s) is before the window: no point was kept in it", end.Date))
	}
	at := fmt.Sprintf("point of %s (rule %d, package %s, taken %s)", end.Date, end.Rule, end.Package, end.At.UTC().Format(time.RFC3339))
	total := float64(end.Total)
	out := []Reading{finish(Reading{Name: "server_assembly_bypass", Value: &total, Unit: "count", Samples: 1, Window: w, Definition: d,
		Note: fmt.Sprintf("%d imports around the entries over %d domains; %s", end.Total, len(end.ByDomain), at)}, false)}
	domains := make([]string, 0, len(end.ByDomain))
	for dom := range end.ByDomain {
		domains = append(domains, dom)
	}
	sort.Strings(domains)
	for _, dom := range domains {
		v := float64(end.ByDomain[dom])
		out = append(out, finish(Reading{Name: "server_assembly_bypass", Labels: map[string]string{"domain": dom}, Value: &v, Unit: "count",
			Samples: 1, Window: w, Definition: d, Note: at}, false))
	}
	return out
}
