// Package checkup records how much of a repository one audit check read
// (checkup.coverage.recorded). A checker posts one raw record per (check
// item, repository): what it says it read and what it left out and why. The
// denominator is not taken from the checker: at ingest the platform lists
// the tree of repo@commit itself, counts the files the exclusions leave
// (should), and stores the catalog universe's entry for the repository, so
// a reading over a closed window never needs Gitea or the catalog again and
// keeps its value.
//
//	POST /api/v1/readings/checkup-coverage   one record (201 recorded;
//	                                          200 already recorded, see Record;
//	                                          503 tree or universe not readable,
//	                                          nothing recorded: post again)
//
// The fields the platform computes carry the prefix platform_.
package checkup

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/gitread"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

// Type is the registered event type; Stream the ledger stream of all records.
const (
	Type   = "checkup.coverage.recorded"
	Stream = "checkup-coverage"
	Ref    = "/api/v1/bus/events?type=checkup.coverage.recorded"
)

// Items are the audit checks that report coverage.
var Items = []string{"residual", "comments", "walls", "homes", "claims", "landing"}

// Limits of a record.
const (
	MaxExcluded = 50
	maxRule     = 120
	maxGlob     = 200
	maxWhy      = 200
	maxBody     = 16 << 10
)

var (
	sessionR = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,80}$`)
	repoR    = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,100}$`)
	commitR  = regexp.MustCompile(`^[0-9a-f]{40}$`)
	sha256R  = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// Excluded is a set of files the checker left out on purpose: glob is
// relative to the repository root (`**/` is zero or more directories, `**`
// elsewhere any characters including `/`, `*` any characters but `/`, `?`
// one character but `/`), why is the reason.
type Excluded struct {
	Glob string `json:"glob"`
	Why  string `json:"why"`
}

// Report is one record as the checker states it. FilesSHA256 is the sha256
// (hex) of the paths the checker enumerated, sorted and joined by "\n";
// Read how many files it read.
type Report struct {
	Item        string     `json:"item"`
	Rule        string     `json:"rule"`
	Repo        string     `json:"repo"`
	Commit      string     `json:"commit"`
	FilesSHA256 string     `json:"files_sha256"`
	Read        *int       `json:"read"`
	Excluded    []Excluded `json:"excluded"`
	CheckedAt   string     `json:"checked_at"`
	Session     string     `json:"session"`
}

// Tree is repo@commit as the platform lists it: its files (the catalog's
// definition) and their FilesSHA256.
type Tree struct {
	Files       []string
	FilesSHA256 string
}

// Listing reads every entry of the tree of repo@commit (gitread.Trees.Listing).
type Listing func(ctx context.Context, repo, commit string) (map[string]gitread.TreeEntry, error)

// TreeOf is the Tree lookup over a listing: the files as the catalog counts
// them (gitread.FilePaths, blobs only) and their gitread.FilesSHA256. Only
// the listing is read, no file contents. lister is asked on each call and
// errs when this platform reads no Git server.
func TreeOf(lister func() (Listing, error)) func(ctx context.Context, repo, commit string) (Tree, error) {
	return func(ctx context.Context, repo, commit string) (Tree, error) {
		list, err := lister()
		if err != nil {
			return Tree{}, err
		}
		listing, err := list(ctx, repo, commit)
		if err != nil {
			return Tree{}, err
		}
		files := gitread.FilePaths(listing)
		return Tree{Files: files, FilesSHA256: gitread.FilesSHA256(files)}, nil
	}
}

// UniverseRepo is one repository of the catalog universe.
type UniverseRepo struct {
	Repo   string
	Commit string
}

// Body is the checker's part of the event body, or why it is refused.
func Body(r Report) (map[string]any, error) {
	item := strings.TrimSpace(r.Item)
	known := false
	for _, it := range Items {
		known = known || it == item
	}
	if !known {
		return nil, fmt.Errorf("item is one of %s", strings.Join(Items, ", "))
	}
	rule := strings.TrimSpace(r.Rule)
	if rule == "" || len(rule) > maxRule || strings.IndexFunc(rule, unicode.IsControl) >= 0 {
		return nil, fmt.Errorf("rule is the check's script or rule version, 1 to %d characters, no control characters", maxRule)
	}
	repo := strings.TrimSpace(r.Repo)
	if !repoR.MatchString(repo) || strings.Trim(repo, ".") == "" {
		return nil, fmt.Errorf("repo is a repository name, letters, digits and _.- only")
	}
	commit := strings.TrimSpace(r.Commit)
	if !commitR.MatchString(commit) {
		return nil, fmt.Errorf("commit is the full 40-character lower-case hex commit id")
	}
	files := strings.ToLower(strings.TrimSpace(r.FilesSHA256))
	if !sha256R.MatchString(files) {
		return nil, fmt.Errorf("files_sha256 is 64 hex characters: sha256 of the enumerated paths, sorted, one per line")
	}
	if r.Read == nil || *r.Read < 0 {
		return nil, fmt.Errorf("read is the number of files read, 0 or more")
	}
	if len(r.Excluded) > MaxExcluded {
		return nil, fmt.Errorf("excluded has at most %d globs", MaxExcluded)
	}
	excluded := make([]any, 0, len(r.Excluded))
	for i, x := range r.Excluded {
		g, why := strings.TrimSpace(x.Glob), strings.TrimSpace(x.Why)
		if err := checkGlob(g); err != nil {
			return nil, fmt.Errorf("excluded[%d].glob: %v", i, err)
		}
		if why == "" || len(why) > maxWhy || strings.IndexFunc(why, unicode.IsControl) >= 0 {
			return nil, fmt.Errorf("excluded[%d].why is the reason, 1 to %d characters", i, maxWhy)
		}
		excluded = append(excluded, map[string]any{"glob": g, "why": why})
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
	out := map[string]any{
		"subject": item + "/" + repo, "item": item, "rule": rule, "repo": repo, "commit": commit,
		"files_sha256": files, "read": *r.Read, "checked_at": at.UTC().Format(time.RFC3339Nano),
		"session": s, "ref": Ref, "change": "recorded",
	}
	if len(excluded) > 0 {
		out["excluded"] = excluded
	}
	return out, nil
}

// checkGlob refuses a glob that is not a relative path pattern.
func checkGlob(g string) error {
	if g == "" || len(g) > maxGlob {
		return fmt.Errorf("1 to %d characters", maxGlob)
	}
	if strings.HasPrefix(g, "/") || strings.IndexFunc(g, unicode.IsControl) >= 0 {
		return fmt.Errorf("relative to the repository root")
	}
	for _, seg := range strings.Split(g, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return fmt.Errorf("no empty, . or .. segment")
		}
	}
	return nil
}

// globRegexp turns a glob into an anchored regular expression, the same
// syntax the checkers use: "**/" is zero or more directories, "**" anywhere
// else is any characters including "/", "*" is any characters but "/", "?"
// is one character but "/"; every other character is itself.
func globRegexp(glob string) *regexp.Regexp {
	var b strings.Builder
	b.WriteString("^")
	for i := 0; i < len(glob); {
		switch {
		case strings.HasPrefix(glob[i:], "**/"):
			b.WriteString("(?:.*/)?")
			i += 3
		case strings.HasPrefix(glob[i:], "**"):
			b.WriteString(".*")
			i += 2
		case glob[i] == '*':
			b.WriteString("[^/]*")
			i++
		case glob[i] == '?':
			b.WriteString("[^/]")
			i++
		default:
			_, n := utf8.DecodeRuneInString(glob[i:])
			b.WriteString(regexp.QuoteMeta(glob[i : i+n]))
			i += n
		}
	}
	b.WriteString("$")
	return regexp.MustCompile(b.String())
}

// Match says whether the file path name (relative to the repository root)
// matches glob; see globRegexp for the syntax.
func Match(glob, name string) bool { return globRegexp(glob).MatchString(name) }

// Should is the number of files not matched by any excluded glob.
func Should(files []string, excluded []Excluded) int {
	res := make([]*regexp.Regexp, 0, len(excluded))
	for _, x := range excluded {
		res = append(res, globRegexp(strings.TrimSpace(x.Glob)))
	}
	n := 0
	for _, f := range files {
		out := false
		for _, re := range res {
			if re.MatchString(f) {
				out = true
				break
			}
		}
		if !out {
			n++
		}
	}
	return n
}

// Platform adds what the platform computed to body: the tree's file count
// and digest, should, and the universe's entry for the repository with the
// universe's repository names.
func Platform(body map[string]any, r Report, t Tree, universe []UniverseRepo) {
	body["platform_tree_files"] = len(t.Files)
	body["platform_tree_files_sha256"] = t.FilesSHA256
	body["platform_should"] = Should(t.Files, r.Excluded)
	names := make([]string, 0, len(universe))
	for _, u := range universe {
		names = append(names, u.Repo)
		if u.Repo == body["repo"] && u.Commit != "" {
			body["platform_universe_commit"] = u.Commit
		}
	}
	sort.Strings(names)
	repos := make([]any, len(names))
	for i, n := range names {
		repos[i] = n
	}
	body["platform_universe_repos"] = repos
}

// Record appends one complete body (Body plus Platform) as the writer; the
// event's id is returned, or 0 with true when a record with the same item,
// repo, commit, rule and checked_at is already on the stream (a checker that
// posts again after a lost reply appends nothing).
func Record(ctx context.Context, db eventlog.DB, w actor.Writer, body map[string]any) (int64, bool, error) {
	var id int64
	var dup bool
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, false); err != nil {
			return err
		}
		if err := eventlog.LockStream(ctx, tx, Stream); err != nil {
			return err
		}
		same := map[string]string{}
		for _, k := range []string{"item", "repo", "commit", "rule", "checked_at"} {
			same[k], _ = body[k].(string)
		}
		var err error
		if dup, err = eventlog.Has(ctx, tx, Stream, Type, same); err != nil || dup {
			return err
		}
		a, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: Stream, Type: Type, Actor: w.Actor, Body: body})
		id = a.EventID
		return err
	})
	return id, dup, err
}

// API is the routes' dependencies (checkup-coverage and law-scan): the
// ledger (nil while it is not connected), who the request writes as, the
// tree of repo@commit and the catalog universe. Tree and Universe returning an error answer 503.
type API struct {
	DB       func() eventlog.DB
	Who      func(*http.Request) (actor.Writer, error)
	Tree     func(ctx context.Context, repo, commit string) (Tree, error)
	Universe func(ctx context.Context) ([]UniverseRepo, error)
	// Record defaults to the package's Record; tests replace it.
	Record func(ctx context.Context, db eventlog.DB, w actor.Writer, body map[string]any) (int64, bool, error)
	// RecordLawScan defaults to the package's RecordLawScan; tests replace it.
	RecordLawScan func(ctx context.Context, db eventlog.DB, w actor.Writer, body map[string]any) (int64, bool, error)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// UnavailableError is a Submit error on the platform's side: no ledger, no
// tree or universe reader, or one that failed. Nothing was recorded; the
// route answers it 503. Any other Submit error is the report's (400).
type UnavailableError struct{ Msg string }

func (e UnavailableError) Error() string { return e.Msg }

// Submit records one report as who: the report's body, the platform's count
// of the repository at that commit and the catalog universe, appended once
// (dup is true when the same item, repo, commit, rule and checked_at is
// already on the stream). The route and in-process checkers (the catalog's
// own coverage items) both go through it. It does not register who: a
// service writer must already be an actor.
func (a API) Submit(ctx context.Context, who actor.Writer, rep Report) (id int64, dup bool, err error) {
	id, dup, _, err = a.submit(ctx, who, rep)
	return id, dup, err
}

func (a API) submit(ctx context.Context, who actor.Writer, rep Report) (int64, bool, map[string]any, error) {
	var db eventlog.DB
	if a.DB != nil {
		db = a.DB()
	}
	if db == nil {
		return 0, false, nil, UnavailableError{"the ledger is not connected"}
	}
	body, err := Body(rep)
	if err != nil {
		return 0, false, nil, err
	}
	if a.Tree == nil || a.Universe == nil {
		return 0, false, nil, UnavailableError{"this platform does not read repository trees or the catalog universe"}
	}
	tree, err := a.Tree(ctx, body["repo"].(string), body["commit"].(string))
	if err != nil {
		return 0, false, nil, UnavailableError{"the tree of the commit is not readable, nothing recorded: " + err.Error()}
	}
	universe, err := a.Universe(ctx)
	if err != nil {
		return 0, false, nil, UnavailableError{"the catalog universe is not readable, nothing recorded: " + err.Error()}
	}
	Platform(body, rep, tree, universe)
	record := a.Record
	if record == nil {
		record = Record
	}
	id, dup, err := record(ctx, db, who, body)
	return id, dup, body, err
}

// tooLarge says the body passed http.MaxBytesReader's cap: the request is
// answered 413, so the refusal is counted as the wall's (wall.refused).
func tooLarge(err error) bool {
	var big *http.MaxBytesError
	return errors.As(err, &big)
}

// wall: checkup.record law: LAW-8 二 reviewed: 2026-12-02 guards: a coverage reading recorded under no known writer (the readout could not attribute it), or a body past maxBody held in memory and written to the ledger revoke: when the route's auth refuses an unknown writer before the handler and the body cap moves to the router
// HandleRecord is POST /readings/checkup-coverage.
func (a API) HandleRecord(w http.ResponseWriter, r *http.Request) {
	if a.DB == nil || a.DB() == nil || a.Who == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the ledger is not connected"})
		return
	}
	var rep Report
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&rep); err != nil {
		if tooLarge(err) {
			wallrefusal.Mark(r.Context(), "checkup.record")
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body is {item, rule, repo, commit, files_sha256, read, excluded?, checked_at, session?}: " + err.Error()})
		return
	}
	if _, err := Body(rep); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	who, err := a.Who(r)
	if err != nil {
		wallrefusal.Mark(r.Context(), "checkup.record")
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	id, dup, body, err := a.submit(r.Context(), who, rep)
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
		writeJSON(w, http.StatusOK, map[string]any{"type": Type, "already_recorded": true})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"event": id, "type": Type, "by": who.Actor,
		"should": body["platform_should"], "tree_files": body["platform_tree_files"]})
}
