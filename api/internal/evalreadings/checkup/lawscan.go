package checkup

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A law scan's raw record: one scanner run over one repository at one
// commit, the places it found that break the clauses it checks
// (POST /api/v1/readings/law-scan). The scanner gives the places; the
// evaluation readings law_scan_<scan> count them.
const (
	LawScanType   = "law.scan.recorded"
	LawScanStream = "law-scan"
	LawScanRef    = "/api/v1/bus/events?type=law.scan.recorded"
)

// LawScans are the scanners that report (infra scripts/laws/): debt_scan,
// origin_scan, label_scan, clause_refs, residual_scan's words and
// owner_law (its owner_law.drift); and the ZONE-2 counts of bifrost-platform
// scripts/ui-blocks/scan.py.
var LawScans = []string{"debt", "origin", "label", "clause_refs", "words", "owner_law", "ui_skill_ungenerated", "ui_api_direct", "ui_api_imports", "ui_layer_inverted", "ui_layer_unset", "ui_layer_order", "ui_hardcoded_ids", "ui_block_lacks", "ui_block_asks_guessed", "ui_block_standard", "ui_widgets_outside", "ui_trade_widgets", "ui_routes_no_block", "ui_events_unseen", "ui_events_off_register", "ui_readings_no_block", "ui_routes_no_tool", "ui_blocks_no_summary", "ui_skills_dangling", "ui_code_copied", "ui_api_copied", "ui_page_logic", "ui_ledger_counts"}

// Limits of a law scan record.
const (
	MaxLawScanRecords = 2000
	maxScanFile       = 300
	maxScanKind       = 60
	maxScanRef        = 120
	maxLawScanBody    = 1 << 20
)

var clauseR = regexp.MustCompile(`^(DAO|CORE|LAW|ZONE)-[0-9]+(\.[0-9]{1,2})?$`)

// LawScanRecord is one place a scanner found: file relative to the
// repository root, line (0 when the finding is the whole file), the clause
// it breaks, the scanner's own kind and the reference text it found (a card
// number, an issue id). Commit is the commit that added the line (from git
// blame) and Session that commit's Claude-Session trailer; both optional.
type LawScanRecord struct {
	File    string `json:"file"`
	Line    int    `json:"line"`
	Clause  string `json:"clause"`
	Kind    string `json:"kind"`
	Ref     string `json:"ref"`
	Commit  string `json:"commit"`
	Session string `json:"session"`
}

// LawScanReport is one scanner run as the scanner states it. Count is the
// full number of places; Records holds them, the first MaxLawScanRecords
// when there are more (Truncated says so and must agree). Since and Until
// are the span of commits a flow scan (origin, label) read, [since, until),
// RFC 3339; both or neither, and only on a flow scan. Of, when sent, is the
// number of things the scan looked at, count of them the places found
// (Brief spec 5a: a layer reads wired of all); it is never below count.
type LawScanReport struct {
	Scan      string          `json:"scan"`
	Rule      string          `json:"rule"`
	Repo      string          `json:"repo"`
	Commit    string          `json:"commit"`
	CheckedAt string          `json:"checked_at"`
	Session   string          `json:"session"`
	Count     *int            `json:"count"`
	Of        *int            `json:"of,omitempty"`
	Records   []LawScanRecord `json:"records"`
	Truncated bool            `json:"truncated"`
	Since     string          `json:"since,omitempty"`
	Until     string          `json:"until,omitempty"`
}

// LawFlowScans are the scans that read a span of commits, not main's head.
var LawFlowScans = map[string]bool{"origin": true, "label": true}

func clean(s string, max int) (string, bool) {
	s = strings.TrimSpace(s)
	return s, len(s) <= max && strings.IndexFunc(s, unicode.IsControl) < 0
}

// LawScanBody is the scanner's part of the event body, or why it is refused.
func LawScanBody(r LawScanReport) (map[string]any, error) {
	scan := strings.TrimSpace(r.Scan)
	known := false
	for _, s := range LawScans {
		known = known || s == scan
	}
	if !known {
		return nil, fmt.Errorf("scan is one of %s", strings.Join(LawScans, ", "))
	}
	rule, ok := clean(r.Rule, maxRule)
	if !ok || rule == "" {
		return nil, fmt.Errorf("rule is the scanner's definition version, 1 to %d characters, no control characters", maxRule)
	}
	repo := strings.TrimSpace(r.Repo)
	if !repoR.MatchString(repo) || strings.Trim(repo, ".") == "" {
		return nil, fmt.Errorf("repo is a repository name, letters, digits and _.- only")
	}
	commit := strings.TrimSpace(r.Commit)
	if !commitR.MatchString(commit) {
		return nil, fmt.Errorf("commit is the full 40-character lower-case hex commit id")
	}
	at, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(r.CheckedAt))
	if err != nil {
		return nil, fmt.Errorf("checked_at is an RFC 3339 time")
	}
	s := strings.TrimSpace(r.Session)
	if s == "" {
		s = "-"
	}
	if s != "-" && !sessionR.MatchString(s) {
		return nil, fmt.Errorf("session is the session id, letters, digits and _.:- only")
	}
	if r.Count == nil || *r.Count < 0 {
		return nil, fmt.Errorf("count is the number of places found, 0 or more")
	}
	count := *r.Count
	if r.Of != nil && *r.Of < count {
		return nil, fmt.Errorf("of is the number of things the scan looked at, never below count")
	}
	if len(r.Records) > MaxLawScanRecords {
		return nil, fmt.Errorf("records holds at most %d places; send the first %d with truncated true", MaxLawScanRecords, MaxLawScanRecords)
	}
	want := count
	if want > MaxLawScanRecords {
		want = MaxLawScanRecords
	}
	if len(r.Records) != want {
		return nil, fmt.Errorf("records holds every place (%d) or, past %d, the first %d; got %d", count, MaxLawScanRecords, MaxLawScanRecords, len(r.Records))
	}
	if r.Truncated != (count > len(r.Records)) {
		return nil, fmt.Errorf("truncated is true exactly when count is more than the records sent")
	}
	var since, until time.Time
	if r.Since != "" || r.Until != "" {
		if !LawFlowScans[scan] {
			return nil, fmt.Errorf("since and until are sent only by origin and label, which read a span of commits")
		}
		var e1, e2 error
		since, e1 = time.Parse(time.RFC3339, strings.TrimSpace(r.Since))
		until, e2 = time.Parse(time.RFC3339, strings.TrimSpace(r.Until))
		if e1 != nil || e2 != nil || !since.Before(until) {
			return nil, fmt.Errorf("since and until are both RFC 3339 times, since before until (the span read, [since, until))")
		}
	}
	recs := make([]any, 0, len(r.Records))
	for i, x := range r.Records {
		file, ok := clean(x.File, maxScanFile)
		if !ok || file == "" || strings.HasPrefix(file, "/") || strings.Contains(file, "..") {
			return nil, fmt.Errorf("records[%d].file is a path relative to the repository root, 1 to %d characters", i, maxScanFile)
		}
		if x.Line < 0 {
			return nil, fmt.Errorf("records[%d].line is 0 or more", i)
		}
		rec := map[string]any{"file": file, "line": x.Line}
		if c := strings.TrimSpace(x.Clause); c != "" {
			if !clauseR.MatchString(c) {
				return nil, fmt.Errorf("records[%d].clause is a clause id such as LAW-9.7", i)
			}
			rec["clause"] = c
		}
		kind, ok := clean(x.Kind, maxScanKind)
		if !ok {
			return nil, fmt.Errorf("records[%d].kind is at most %d characters", i, maxScanKind)
		}
		if kind != "" {
			rec["kind"] = kind
		}
		ref, ok := clean(x.Ref, maxScanRef)
		if !ok {
			return nil, fmt.Errorf("records[%d].ref is at most %d characters", i, maxScanRef)
		}
		if ref != "" {
			rec["ref"] = ref
		}
		if c := strings.TrimSpace(x.Commit); c != "" {
			if !commitR.MatchString(c) {
				return nil, fmt.Errorf("records[%d].commit is the full 40-character lower-case hex id of the commit that added the line", i)
			}
			rec["commit"] = c
		}
		if ss := strings.TrimSpace(x.Session); ss != "" {
			if !sessionR.MatchString(ss) {
				return nil, fmt.Errorf("records[%d].session is that commit's Claude-Session, letters, digits and _.:- only", i)
			}
			rec["session"] = ss
		}
		recs = append(recs, rec)
	}
	body := map[string]any{
		"subject": scan + "/" + repo, "scan": scan, "rule": rule, "repo": repo, "commit": commit,
		"checked_at": at.UTC().Format(time.RFC3339Nano), "session": s,
		"count": count, "records": recs, "ref": LawScanRef, "change": "recorded",
	}
	if r.Of != nil {
		body["of"] = *r.Of
	}
	if !since.IsZero() {
		body["since"], body["until"] = since.UTC().Format(time.RFC3339), until.UTC().Format(time.RFC3339)
	}
	return body, nil
}

// RecordLawScan appends one complete law scan body as the writer; 0 with
// true when the same scan, repo, commit, rule and checked_at is already on
// the stream (a scanner posting again after a lost reply appends nothing).
func RecordLawScan(ctx context.Context, db eventlog.DB, w actor.Writer, body map[string]any) (int64, bool, error) {
	var id int64
	var dup bool
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, false); err != nil {
			return err
		}
		if err := eventlog.LockStream(ctx, tx, LawScanStream); err != nil {
			return err
		}
		same := map[string]string{}
		for _, k := range []string{"scan", "repo", "commit", "rule", "checked_at"} {
			same[k], _ = body[k].(string)
		}
		var err error
		if dup, err = eventlog.Has(ctx, tx, LawScanStream, LawScanType, same); err != nil || dup {
			return err
		}
		a, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: LawScanStream, Type: LawScanType, Actor: w.Actor, Body: body})
		id = a.EventID
		return err
	})
	return id, dup, err
}

// SubmitLawScan records one law scan report as who, with the universe's
// commit of the repository beside it (platform_universe_commit, absent when
// the universe does not hold the repository). It does not register who.
func (a API) SubmitLawScan(ctx context.Context, who actor.Writer, rep LawScanReport) (int64, bool, error) {
	var db eventlog.DB
	if a.DB != nil {
		db = a.DB()
	}
	if db == nil {
		return 0, false, UnavailableError{"the ledger is not connected"}
	}
	body, err := LawScanBody(rep)
	if err != nil {
		return 0, false, err
	}
	if a.Universe == nil {
		return 0, false, UnavailableError{"this platform does not read the catalog universe"}
	}
	universe, err := a.Universe(ctx)
	if err != nil {
		return 0, false, UnavailableError{"the catalog universe is not readable, nothing recorded: " + err.Error()}
	}
	for _, u := range universe {
		if u.Repo == body["repo"] && u.Commit != "" {
			body["platform_universe_commit"] = u.Commit
		}
	}
	record := a.RecordLawScan
	if record == nil {
		record = RecordLawScan
	}
	return record(ctx, db, who, body)
}

// The 413 and 403 are input checks of a ledger write, as HandleRecord's.
// not-a-wall: input checks of a ledger write (oversized body, unknown writer the route's writers middleware already refuses); they hold no one's work
// HandleLawScan is POST /readings/law-scan.
func (a API) HandleLawScan(w http.ResponseWriter, r *http.Request) {
	if a.DB == nil || a.DB() == nil || a.Who == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the ledger is not connected"})
		return
	}
	var rep LawScanReport
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxLawScanBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&rep); err != nil {
		if tooLarge(err) {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body is {scan, rule, repo, commit, checked_at, session?, count, of?, records: [{file, line, clause?, kind?, ref?, commit?, session?}], truncated?}: " + err.Error()})
		return
	}
	if _, err := LawScanBody(rep); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	who, err := a.Who(r)
	if err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	id, dup, err := a.SubmitLawScan(r.Context(), who, rep)
	var down UnavailableError
	if errors.As(err, &down) {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": down.Msg})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if dup {
		writeJSON(w, http.StatusOK, map[string]any{"type": LawScanType, "already_recorded": true})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"event": id, "type": LawScanType, "by": who.Actor, "count": *rep.Count})
}
