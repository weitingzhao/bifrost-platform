package catalog

import (
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"time"
)

// A checkup the map does not run reports its coverage of the universe here
// (POST /api/v1/catalog/checkup), one repository per report: the commit it
// read, how many files it read, and what it left out and why. The map
// keeps the last report per item and repository and puts it in the matrix.

const keptCheckupPrefix = "checkup-"

// MaxCheckupBytes bounds a report's body.
const MaxCheckupBytes = 256 << 10

var checkupItemRe = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)

// builtinItems are the rows the map fills itself; a report cannot claim one.
var builtinItems = map[string]bool{"walls": true, "landing": true, "homes": true, "claims": true}

// CheckupExcluded is a part of the repository a checkup left out.
type CheckupExcluded struct {
	Path  string `json:"path"` // a path or glob
	Why   string `json:"why"`
	Files int    `json:"files"`
}

// CheckupReport is one checkup's coverage of one repository.
type CheckupReport struct {
	Item     string            `json:"item"`
	Rule     string            `json:"rule"`
	Repo     string            `json:"repo"`
	Commit   string            `json:"commit"`
	Read     int               `json:"read"`
	Excluded []CheckupExcluded `json:"excluded"`
	At       time.Time         `json:"at"`
	By       string            `json:"by,omitempty"`
}

// CheckupRoute is POST /api/v1/catalog/checkup. By names the caller (the
// platform fills it from the request's principal; nil leaves it empty).
type CheckupRoute struct {
	Scanner *Scanner
	By      func(*http.Request) string
}

func (rt CheckupRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, MaxCheckupBytes+1))
	if err != nil || len(raw) > MaxCheckupBytes {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the body does not read, or is over 256 KiB"})
		return
	}
	var c CheckupReport
	if err := json.Unmarshal(raw, &c); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the body is not a checkup report: " + err.Error()})
		return
	}
	u := rt.Scanner.universe()
	var in *UniverseRepo
	for i := range u.Repos {
		if u.Repos[i].Repo == c.Repo {
			in = &u.Repos[i]
		}
	}
	switch {
	case !checkupItemRe.MatchString(c.Item):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "item is a short lower-case name"})
		return
	case builtinItems[c.Item]:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": c.Item + " is measured by the map itself"})
		return
	case !reportedItem(c.Item):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "item " + c.Item + " is not a checkup the map takes reports for (ReportedItems)"})
		return
	case in == nil:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "repository " + c.Repo + " is not in the universe (GET /api/v1/catalog/universe)"})
		return
	case c.Commit == "" || c.Rule == "" || c.Read < 0:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "commit, rule and read are required"})
		return
	}
	n := c.Read
	for _, e := range c.Excluded {
		if e.Why == "" || e.Files < 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "each exclusion says why and how many files"})
			return
		}
		n += e.Files
	}
	if c.Commit == in.Commit && n > in.Files {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "read and excluded exceed the repository's files at that commit"})
		return
	}
	c.At = rt.Scanner.now().UTC()
	if rt.By != nil {
		c.By = rt.By(r)
	}
	out, _ := json.Marshal(c)
	if err := rt.Scanner.kept().Write(keptCheckupPrefix+c.Item+"-"+c.Repo, out); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "the report was not kept: " + err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"kept": true, "fresh": c.Commit == in.Commit, "universe_commit": in.Commit})
}

// reportedRow is an item's row from its kept reports.
func (s *Scanner) reportedRow(item string, u UniverseDoc) CoverageRow {
	row := CoverageRow{Item: item, Cells: []CoverageCell{}}
	for _, x := range u.Repos {
		raw, err := s.kept().Read(keptCheckupPrefix + item + "-" + x.Repo)
		var c CheckupReport
		if err != nil || raw == nil || json.Unmarshal(raw, &c) != nil {
			row.Cells = append(row.Cells, CoverageCell{Repo: x.Repo, Should: x.Files, Unaccounted: x.Files, Note: "no report"})
			continue
		}
		row.Measured = true
		excl := map[string]int{}
		n := c.Read
		for _, e := range c.Excluded {
			excl[e.Path+": "+e.Why] += e.Files
			n += e.Files
		}
		cell := CoverageCell{Repo: x.Repo, Commit: c.Commit, Should: x.Files, Read: c.Read, Excluded: excl, Rule: c.Rule,
			Unaccounted: x.Files - n, Fresh: c.Commit == x.Commit, Note: "reported " + c.At.Format(time.RFC3339)}
		cell.Complete = cell.Unaccounted == 0
		if cell.Complete && cell.Fresh {
			row.Good++
		}
		row.Cells = append(row.Cells, cell)
	}
	if !row.Measured {
		row.Note = "not measured: no report over POST /api/v1/catalog/checkup"
	}
	return row
}

// ReportedItems are the checkups that report here; a new one is added to
// this list, so its row shows before its first report.
var ReportedItems = []string{"residual", "comments"}

func reportedItem(item string) bool {
	for _, i := range ReportedItems {
		if i == item {
			return true
		}
	}
	return false
}
