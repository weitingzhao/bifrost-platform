package evalreadings

import (
	"context"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// LawScanPlacesVersion is the version of GET /readings/law-scan/places. 2:
// places a stock record of the night as law_scan_<scan> version 4 does.
const LawScanPlacesVersion = "2"

// LawScanPlace is one place a law scanner found: where it is, what it breaks
// (target), which domain the map gives the path (owner; "unknown" when no row
// covers it or the map could not be read), the record's ref when it has one
// (for ui_ scans target is the kind and ref names what lacks it, e.g.
// "foundation: GET /api/v1/hosts/{host}/desired"; owner, by file, cannot tell
// routes or events apart when one file lists them all) and the commit that
// added the line when the scanner named one.
type LawScanPlace struct {
	Repo   string `json:"repo"`
	File   string `json:"file"`
	Line   int    `json:"line"`
	Target string `json:"target"`
	Ref    string `json:"ref,omitempty"`
	Owner  string `json:"owner"`
	Commit string `json:"commit,omitempty"`
}

// LawScanPlacesRepo is the record a repository's places come from: its
// count, how many places it listed (at most checkup.MaxLawScanRecords) and
// whether it listed fewer than it counted.
type LawScanPlacesRepo struct {
	Repo      string    `json:"repo"`
	Commit    string    `json:"commit"`
	Rule      string    `json:"rule"`
	CheckedAt time.Time `json:"checked_at"`
	Count     int       `json:"count"`
	Listed    int       `json:"listed"`
	Truncated bool      `json:"truncated"`
	OwnerNote string    `json:"owner_note,omitempty"`
}

// LawScanPlaces is the answer of GET /readings/law-scan/places.
type LawScanPlaces struct {
	Scan       string              `json:"scan"`
	Version    string              `json:"definition_version"`
	Definition string              `json:"definition"`
	Window     Window              `json:"window"`
	Status     string              `json:"status"`
	Note       string              `json:"note,omitempty"`
	Repos      []LawScanPlacesRepo `json:"repos"`
	Places     []LawScanPlace      `json:"places"`
}

const lawScanPlacesDefinition = "The places behind law_scan_<scan> for the same window: per repository the latest law.scan.recorded by checked_at (a record naming its span is placed by since; a stock scan checked in the first 3 hours after Chicago midnight is placed in the day before), one row per place it listed. Sum of repos[].count equals the reading's value; a record lists at most 2000 places, so repos[].truncated says when places hold fewer than count. target: clause for clause_refs and words, ref for debt, kind for ui_ scans, else ref and then kind. ref: the record's ref, left out when it has none. owner: the domains the map's path owner rows give the file (comma-separated), unknown when none covers it."

// lawScanTarget is what one place breaks, by scan.
func lawScanTarget(scan string, rec map[string]any) string {
	pick := func(keys ...string) string {
		for _, k := range keys {
			if v := str(rec, k); v != "" {
				return v
			}
		}
		return ""
	}
	switch {
	case scan == "clause_refs" || scan == "words":
		return pick("clause", "ref", "kind")
	case scan == "debt":
		return pick("ref", "kind", "clause")
	case strings.HasPrefix(scan, "ui_"):
		return pick("kind", "ref", "clause")
	}
	return pick("ref", "kind", "clause")
}

// lawScanPlaces lists the places of scan (one repository when repo is set)
// from rows, the law.scan.recorded rows posted from w.From on.
func lawScanPlaces(rows []eventlog.Row, scan, repo string, w Window, owner PathOwner) LawScanPlaces {
	out := LawScanPlaces{Scan: scan, Version: LawScanPlacesVersion, Definition: lawScanPlacesDefinition,
		Window: w, Repos: []LawScanPlacesRepo{}, Places: []LawScanPlace{}}
	latest, _ := latestLawScans(rows, w)
	repos := make([]string, 0, len(latest[scan]))
	for r := range latest[scan] {
		if repo == "" || r == repo {
			repos = append(repos, r)
		}
	}
	sort.Strings(repos)
	if len(repos) == 0 {
		out.Status = StatusUnmeasured
		out.Note = "no law.scan.recorded for this scan" + map[bool]string{true: " and repository", false: ""}[repo != ""] + " in the window (placed by since, else checked_at, a stock checked in the first 3 hours of a day in the day before)"
		return out
	}
	out.Status = StatusOK
	for _, r := range repos {
		rc := latest[scan][r]
		n, _ := num(rc.body, "count")
		recs, _ := rc.body["records"].([]any)
		row := LawScanPlacesRepo{Repo: r, Commit: str(rc.body, "commit"), Rule: str(rc.body, "rule"), CheckedAt: rc.at,
			Count: n, Listed: len(recs), Truncated: n > len(recs)}
		var ownerErr error
		for _, x := range recs {
			rec, ok := x.(map[string]any)
			if !ok {
				continue
			}
			line, _ := num(rec, "line")
			p := LawScanPlace{Repo: r, File: str(rec, "file"), Line: line, Target: lawScanTarget(scan, rec),
				Ref: str(rec, "ref"), Owner: "unknown", Commit: str(rec, "commit")}
			if owner != nil && ownerErr == nil {
				d, perceived, err := owner(r, p.File)
				if err != nil {
					ownerErr = err
				} else if perceived && len(d) > 0 {
					p.Owner = strings.Join(d, ",")
				}
			}
			out.Places = append(out.Places, p)
		}
		if ownerErr != nil {
			row.OwnerNote = "the map's path owner for this repository could not be read: " + ownerErr.Error()
		} else if owner == nil {
			row.OwnerNote = "no path owner wired"
		}
		out.Repos = append(out.Repos, row)
	}
	return out
}

// LawScanPlacesHandler serves GET /api/v1/readings/law-scan/places?scan=&repo=&days=&to=:
// the places behind law_scan_<scan> over the same window as GET
// /readings/evaluation (days 1 to 31, default 1; to a day that has ended,
// default yesterday in the Owner's zone).
func LawScanPlacesHandler(db func() eventlog.DB, owner PathOwner, now func() time.Time) http.HandlerFunc {
	if now == nil {
		now = time.Now
	}
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		scan := q.Get("scan")
		if !slices.Contains(lawScans, scan) {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "scan is one of the law scanners", "scans": lawScans})
			return
		}
		days := 1
		if v := q.Get("days"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < 1 || n > 31 {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "days is 1 to 31"})
				return
			}
			days = n
		}
		end := now()
		if v := q.Get("to"); v != "" {
			day, err := time.ParseInLocation("2006-01-02", v, Zone)
			if err != nil || !day.Before(ClosedWindow(now(), 1).From.Add(time.Nanosecond)) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "to is a day that has ended, YYYY-MM-DD in " + Zone.String()})
				return
			}
			end = day.AddDate(0, 0, 1)
		}
		win := ClosedWindow(end, days)
		var conn eventlog.DB
		if db != nil {
			conn = db()
		}
		if conn == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the event ledger is not connected"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
		defer cancel()
		rows, err := readTx(ctx, conn, func(tx pgx.Tx) ([]eventlog.Row, error) {
			return eventlog.OfType(ctx, tx, "law.scan.recorded", win.From, farFuture)
		})
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "law.scan.recorded: " + err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, lawScanPlaces(rows, scan, q.Get("repo"), win, owner))
	}
}
