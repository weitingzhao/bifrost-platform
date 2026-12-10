package evalreadings

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// MapCheckDefinitionVersion is the version of the map_check_<class> readings.
const MapCheckDefinitionVersion = "1"

// MapCheckClasses are the map's classes read as map_check_<class> (the
// class's dashes become underscores). A class is added here when a ledger
// standard binds it; the map keeps every measured class each day already.
var MapCheckClasses = []string{"ui-block"}

// mapCheckStates are the label values of state, in order: the count of live
// things the registry lacks, and of registered things not live.
var mapCheckStates = []string{"not_registered", "not_live"}

// MapCheckName is the reading of a class.
func MapCheckName(class string) string {
	return "map_check_" + strings.ReplaceAll(class, "-", "_")
}

// mapCheckNames are the readings MapCheckClasses give.
func mapCheckNames() []string {
	out := make([]string, 0, len(MapCheckClasses))
	for _, c := range MapCheckClasses {
		out = append(out, MapCheckName(c))
	}
	return out
}

// checkPoint is one day of the map's kept class checks (catalog DailyPoint
// checks; catalog.DailyCheck).
type checkPoint struct {
	Date   string
	At     time.Time
	Checks map[string]struct {
		Registered    int `json:"registered"`
		Live          int `json:"live"`
		NotRegistered int `json:"not_registered"`
		NotLive       int `json:"not_live"`
		Problems      int `json:"problems"`
	}
	// OnMap and Reviewed are the day's scores (catalog.ProgressPoint); nil
	// when not measured that day.
	OnMap, Reviewed *goodOf
}

type goodOf struct {
	Good int `json:"good"`
	Of   int `json:"of"`
}

// checkPoints reads the days the map kept, oldest first, from its status
// document (GET /catalog/status, field daily).
func checkPoints(raw []byte) ([]checkPoint, error) {
	var doc struct {
		Daily []struct {
			Date   string                     `json:"date"`
			At     time.Time                  `json:"at"`
			Checks map[string]json.RawMessage `json:"checks"`
			Score  struct {
				OnMap    *goodOf `json:"on_map"`
				Reviewed *goodOf `json:"reviewed"`
			} `json:"score"`
		} `json:"daily"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	out := make([]checkPoint, 0, len(doc.Daily))
	for _, d := range doc.Daily {
		p := checkPoint{Date: d.Date, At: d.At, OnMap: d.Score.OnMap, Reviewed: d.Score.Reviewed}
		if len(d.Checks) > 0 {
			b, _ := json.Marshal(d.Checks)
			if err := json.Unmarshal(b, &p.Checks); err != nil {
				return nil, err
			}
		}
		out = append(out, p)
	}
	return out, nil
}

// lastPoint is the last daily point the map took inside the window; nil with
// the reason when there is none.
func lastPoint(ps []checkPoint, w Window) (*checkPoint, string) {
	var end *checkPoint
	for i := range ps {
		if !ps[i].At.Before(w.To) {
			break
		}
		end = &ps[i]
	}
	if end == nil {
		return nil, "the map kept no daily point before the window's end"
	}
	if end.At.Before(w.From) {
		// A map that stopped keeping points must not pass an old day off as this window's.
		return nil, fmt.Sprintf("the map's last point (%s) is before the window", end.Date)
	}
	return end, ""
}

// mapCheckReadings: map_check_<class> for each of MapCheckClasses, one row
// per state, from the last daily point the map took inside the window.
// The counts are the map's as it kept them that day, never recounted here; a
// point that did not measure the class (or no point) reads unmeasured.
func (s ledgerSource) mapCheckReadings(w Window) []Reading {
	const src = "the map's status document (GET /api/v1/catalog/status), daily[].checks: one point per Chicago day, the day's last round"
	d := def(src, "state=not_registered: live things of the class the registry lacks; state=not_live: registered things not live; both counted by the map at the last point taken inside the window; none there reads unmeasured (catalog.ClassCheck)")
	d.Version, d.Code = MapCheckDefinitionVersion, "api/internal/evalreadings/mapcheck.go"
	rows := func(class, note string, p *checkPoint) []Reading {
		out := make([]Reading, 0, len(mapCheckStates))
		for _, st := range mapCheckStates {
			r := Reading{Name: MapCheckName(class), Labels: map[string]string{"class": class, "state": st}, Unit: "count", Window: w, Definition: d, Note: note}
			if p != nil {
				c := p.Checks[class]
				n := c.NotRegistered
				if st == "not_live" {
					n = c.NotLive
				}
				v := float64(n)
				r.Value, r.Samples = &v, 1
			}
			out = append(out, finish(r, false))
		}
		return out
	}
	none := func(note string) []Reading {
		var out []Reading
		for _, c := range MapCheckClasses {
			out = append(out, rows(c, note, nil)...)
		}
		return out
	}
	if s.mapStatus == nil {
		return none("the map's status is not readable on this platform")
	}
	raw, err := s.mapStatus()
	if err != nil || raw == nil {
		return none("the map has kept no status yet")
	}
	ps, err := checkPoints(raw)
	if err != nil {
		return none("the map's status does not read: " + err.Error())
	}
	end, note := lastPoint(ps, w)
	if end == nil {
		return none(note)
	}
	var out []Reading
	for _, class := range MapCheckClasses {
		c, ok := end.Checks[class]
		if !ok {
			out = append(out, rows(class, fmt.Sprintf("the map's point of %s did not measure class %s", end.Date, class), nil)...)
			continue
		}
		note := fmt.Sprintf("registered %d, live %d, problems %d; point of %s (taken %s)", c.Registered, c.Live, c.Problems, end.Date, end.At.UTC().Format(time.RFC3339))
		out = append(out, rows(class, note, end)...)
	}
	return out
}

// mapScoreReadings: map_off_map, the files of the map's repository it does
// not cover, and map_unreviewed, the entries off the map nobody reviewed,
// from the last daily point inside the window. No entry to review reads 0;
// no file at all is a day not measured.
func (s ledgerSource) mapScoreReadings(w Window) []Reading {
	const src = "the map's status document (GET /api/v1/catalog/status), daily[].score: one point per Chicago day, the day's last round"
	row := func(name, rule string, note string, g *goodOf) Reading {
		d := def(src, rule+", at the last point taken inside the window; none there reads unmeasured (catalog.ProgressPoint)")
		d.Code = "api/internal/evalreadings/mapcheck.go"
		r := Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: note}
		if g != nil {
			r.Value, r.Samples = count(g.Of-g.Good), 1
		}
		return finish(r, false)
	}
	var p checkPoint
	note := "the map's status is not readable on this platform"
	if s.mapStatus != nil {
		raw, err := s.mapStatus()
		ps, perr := checkPoints(raw)
		switch {
		case err != nil || raw == nil:
			note = "the map has kept no status yet"
		case perr != nil:
			note = "the map's status does not read: " + perr.Error()
		default:
			var end *checkPoint
			if end, note = lastPoint(ps, w); end != nil {
				p, note = *end, fmt.Sprintf("point of %s (taken %s)", end.Date, end.At.UTC().Format(time.RFC3339))
			}
		}
	}
	if p.OnMap != nil && p.OnMap.Of == 0 {
		p.OnMap = nil
	}
	noted := func(g *goodOf) string {
		if g == nil && p.Date != "" {
			return note + " did not measure it"
		}
		if g != nil {
			return fmt.Sprintf("%d of %d; %s", g.Good, g.Of, note)
		}
		return note
	}
	return []Reading{
		row("map_off_map", "on_map of - good: files of the map's repository it does not cover", noted(p.OnMap), p.OnMap),
		row("map_unreviewed", "reviewed of - good: entries off the map nobody reviewed, 0 when there is none to review", noted(p.Reviewed), p.Reviewed),
	}
}
