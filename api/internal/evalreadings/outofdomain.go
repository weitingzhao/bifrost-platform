package evalreadings

import (
	"context"
	"fmt"
	"path"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// OutOfDomainDefinitionVersion is the line_out_of_domain readings' version.
const OutOfDomainDefinitionVersion = "2"

// AgentCommit is one commit an agent thread made, on main or on a branch,
// as the lineage domain reads it from Gitea (repo, sha, session, when).
type AgentCommit struct {
	Repo, SHA, Session, Ref string
	At                      time.Time
	// Work is the ledger work ids its Work trailer names (hint adoption).
	Work []string
}

// AgentCommits are the agent threads' commits of the last days; ok is false
// while they are not read yet (a process just started), and it does not wait.
type AgentCommits func(days int) (commits []AgentCommit, ok bool)

// commitsUnread is the note of a reading left without a value while the
// agent commits are not read. A cold lineage build takes about 30 seconds,
// a readout's whole budget, and a readout that waited for it took 27 of them
// (2026-12-10 17:57 CT).
const commitsUnread = "the agents' commits are still being read after a start: no value until they are"

// readCommits is the agent commits of the last 90 days: one look-back for
// every reading, since lineage caches a build per days value and the ledger's
// evidence keeps that one warm. When they are not read the readout is partial,
// so it is computed again soon.
func (s ledgerSource) readCommits() ([]AgentCommit, bool) {
	cs, ok := s.agentCommits(commitDays)
	if !ok && s.ctx != nil {
		if st := statsOf(s.ctx); st != nil {
			st.commitsUnread.Store(true)
		}
	}
	return cs, ok
}

const commitDays = 90

// CommitFiles are the paths one commit changes (a rename gives both); ok is
// false when the commit is not there, truncated true when the list may be
// cut short. The server lends it (the delivery domain's Gitea read).
type CommitFiles func(ctx context.Context, repo, sha string) (paths []string, truncated, ok bool, err error)

// commitPaths is one commit's changed paths as read.
type commitPaths struct {
	paths     []string
	truncated bool
}

// PathOwner is who owns a path of a repository, as the map answers GET
// /catalog/owner: the domains the row names, and whether any row covers it.
type PathOwner func(repo, path string) (domains []string, perceived bool, err error)

// pathOwnerTTL is how long MemoPathOwner reuses one repository's owner
// tables before reading the map's newest scan again.
const pathOwnerTTL = 10 * time.Minute

// MemoPathOwner is a PathOwner over lookup (one repository's owner answer:
// a path's domains and whether a row covers it), reading each repository
// once per pathOwnerTTL, and asking lookup's answer for each path once: a
// readout asks for the same paths of a few repositories thousands of times,
// and the map searches its whole table for each (2026-12-09: 18 to 27
// seconds of a 7-day readout, past its budget). A failed read is not kept.
func MemoPathOwner(lookup func(repo string) (func(path string) ([]string, bool), error), now func() time.Time) PathOwner {
	type owned struct {
		domains   []string
		perceived bool
	}
	type entry struct {
		at    time.Time
		of    func(path string) ([]string, bool)
		paths *sync.Map // path -> owned
	}
	var mu sync.Mutex
	memo := map[string]entry{}
	return func(repo, path string) ([]string, bool, error) {
		mu.Lock()
		e, ok := memo[repo]
		mu.Unlock()
		if !ok || now().Sub(e.at) > pathOwnerTTL {
			of, err := lookup(repo)
			if err != nil {
				return nil, false, err
			}
			e = entry{at: now(), of: of, paths: &sync.Map{}}
			mu.Lock()
			memo[repo] = e
			mu.Unlock()
		}
		if v, ok := e.paths.Load(path); ok {
			o := v.(owned)
			return o.domains, o.perceived, nil
		}
		d, perceived := e.of(path)
		e.paths.Store(path, owned{d, perceived})
		return d, perceived, nil
	}
}

// SeatDomains are a session's domains from the roster, its own first and
// then its also_domains; nil when the roster holds no seat for it.
type SeatDomains func(session string) []string

// Path classes: the main value counts code and config; tests and docs that
// touch another domain are mostly reads and are kept apart.
const (
	classCode   = "code"
	classConfig = "config"
	classTest   = "test"
	classDoc    = "doc"
)

func pathClass(p string) string {
	base := path.Base(p)
	switch {
	case strings.HasSuffix(base, "_test.go"), strings.Contains(p, "/testdata/"), strings.HasPrefix(p, "testdata/"),
		strings.Contains(base, ".test."), strings.Contains(base, ".spec."), strings.HasPrefix(base, "test_"),
		strings.Contains(p, "/tests/"), strings.HasPrefix(p, "tests/"), strings.Contains(p, "/rule-tests/"):
		return classTest
	case strings.HasSuffix(base, ".md"), strings.HasPrefix(p, "docs/"), strings.Contains(p, "/docs/"):
		return classDoc
	}
	switch path.Ext(base) {
	case ".yaml", ".yml", ".json", ".toml", ".ini", ".conf", ".cfg":
		return classConfig
	}
	return classCode
}

// commitFilesCache holds repo@sha -> paths: a commit does not change.
var commitFilesCache sync.Map

// commitFilesReading marks the commits being read, so readouts at once do
// not read the same commit from Gitea twice.
var commitFilesReading sync.Map

// filesOf reads each commit's paths, sharing the process's commitReadSlots
// with the trailers' reads (incident 2026-12-05 09:00 CT), waiting no longer
// than the readout's commit budget (sessionWait); reads go on in the
// background and fill the cache for the next readout; a commit another
// readout is already reading is left to it. unread counts commits not read
// in time.
func filesOf(ctx context.Context, read CommitFiles, commits [][2]string) (map[[2]string]commitPaths, int) {
	out := make(map[[2]string]commitPaths, len(commits))
	var todo [][2]string
	for _, c := range commits {
		if v, ok := commitFilesCache.Load(c[0] + "@" + c[1]); ok {
			out[c] = v.(commitPaths)
			continue
		}
		todo = append(todo, c)
	}
	if len(todo) == 0 || read == nil {
		return out, len(todo)
	}
	done := make(chan struct{})
	safego.Go("evalreadings.commitFiles", func() {
		defer close(done)
		bg, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		var wg sync.WaitGroup
		slots := commitReadSlots
		for _, c := range todo {
			key := c[0] + "@" + c[1]
			if _, busy := commitFilesReading.LoadOrStore(key, true); busy {
				continue
			}
			wg.Add(1)
			slots <- struct{}{}
			safego.Go("evalreadings.commitFile", func() {
				defer wg.Done()
				defer func() { <-slots }()
				defer commitFilesReading.Delete(key)
				paths, cut, ok, err := read(bg, c[0], c[1])
				if err == nil && ok {
					commitFilesCache.Store(c[0]+"@"+c[1], commitPaths{paths: paths, truncated: cut})
				}
			})
		}
		wg.Wait()
	})
	timer := time.NewTimer(max(sessionWait(ctx), 0))
	defer timer.Stop()
	select {
	case <-done:
	case <-timer.C:
	case <-ctx.Done():
	}
	unread := 0
	for _, c := range todo {
		if v, ok := commitFilesCache.Load(c[0] + "@" + c[1]); ok {
			out[c] = v.(commitPaths)
		} else {
			unread++
		}
	}
	if st := statsOf(ctx); st != nil {
		st.unread.Add(int64(unread))
	}
	return out, unread
}

// outOfDomainReadings: line_out_of_domain, the times in the window a commit
// changed a path owned only by domains other than its author's (by the
// author's domain and the touched domain, code and config paths);
// line_out_of_domain_test_doc the same for test and doc paths; and
// line_out_of_domain_commits, the commits with at least one code or config
// crossing, by the author's domain. Only seen, never refused.
func (s ledgerSource) outOfDomainReadings(w Window) []Reading {
	src := "agent commits as lineage reads them from Gitea (main and branches; Claude-Session trailer), each commit's changed paths (Gitea, through delivery), each path's owner (the map, GET /catalog/owner over config/domain-ownership.json) and the seat roster (domain and also_domains)"
	mk := func(name, rule string) Definition {
		d := def(src, rule)
		d.Version, d.Code, d.bySeat = OutOfDomainDefinitionVersion, "api/internal/evalreadings/outofdomain.go", true
		return d
	}
	cross := "commits whose time is in the window; a path crosses when the map covers it and none of its owning domains is one of the author seat's domains (its own or also_domains); each (commit, touched domain) counts once"
	dMain := mk("line_out_of_domain", cross+"; code and config paths; labels domain (the author's) and touched")
	dMinor := mk("line_out_of_domain_test_doc", cross+"; test and doc paths only (mostly reads, kept out of the main value)")
	dCommits := mk("line_out_of_domain_commits", "commits in the window with at least one code or config crossing, by the author's domain")
	dShared := mk("line_out_of_domain_shared", "commits whose time is in the window; a code or config path the map gives several owners, one of them the author's: each other owner of it counts once per commit (not a crossing, counted apart)")
	dUnknown := mk("line_out_of_domain_unknown_commits", "agent commits in the window by sessions the roster does not hold (not judged)")
	none := func(note string) []Reading {
		return []Reading{
			finish(Reading{Name: "line_out_of_domain", Unit: "count", Window: w, Definition: dMain, Note: note}, false),
			finish(Reading{Name: "line_out_of_domain_test_doc", Unit: "count", Window: w, Definition: dMinor, Note: note}, false),
			finish(Reading{Name: "line_out_of_domain_commits", Unit: "count", Window: w, Definition: dCommits, Note: note}, false),
			finish(Reading{Name: "line_out_of_domain_shared", Unit: "count", Window: w, Definition: dShared, Note: note}, false),
			finish(Reading{Name: "line_out_of_domain_unknown_commits", Unit: "count", Window: w, Definition: dUnknown, Note: note}, false),
		}
	}
	switch {
	case s.agentCommits == nil:
		return none("the agent commits (lineage) are not lent to the readout on this platform")
	case s.commitFiles == nil:
		return none("a commit's changed paths are not readable on this platform (no Gitea read of a commit's files is lent)")
	case s.pathOwner == nil:
		return none("the map's path owners are not lent to the readout on this platform")
	case s.seatDomains == nil:
		return none("the seat roster is not lent to the readout on this platform")
	}
	const days = commitDays
	if time.Since(w.From) > days*24*time.Hour {
		return none("the window starts more than 90 days back; the look-back of agent commits is 90 days")
	}
	type commit struct {
		key     [2]string
		domains []string
	}
	commits, ok := s.readCommits()
	if !ok {
		return none(commitsUnread)
	}
	var list []commit
	strangers := 0
	seen := map[[2]string]bool{}
	// Each session once: the roster is read and parsed whole for every ask
	// (2026-12-09, PROD: 21 seconds of a 7-day readout, an ask a commit).
	seats := map[string][]string{}
	for _, c := range commits {
		if c.At.IsZero() || !in(c.At, w) || c.Repo == "" || c.SHA == "" {
			continue
		}
		k := [2]string{c.Repo, c.SHA}
		if seen[k] {
			continue
		}
		seen[k] = true
		ds, asked := seats[c.Session]
		if !asked {
			ds = s.seatDomains(c.Session)
			seats[c.Session] = ds
		}
		if len(ds) == 0 {
			strangers++
			continue
		}
		list = append(list, commit{key: k, domains: ds})
	}
	if len(list) == 0 && strangers == 0 {
		r := none("no agent commit in the window")
		for i := range r {
			measuredZero(&r[i])
		}
		return r
	}
	keys := make([][2]string, len(list))
	for i, c := range list {
		keys[i] = c.key
	}
	ctx := s.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	files, unread := filesOf(ctx, s.commitFiles, keys)
	type key struct{ domain, touched string }
	mainN, minorN, sharedN, commitsN := map[key]int{}, map[key]int{}, map[key]int{}, map[string]int{}
	unperceived, ownerErrs, cut := 0, 0, 0
	for _, c := range list {
		read, ok := files[c.key]
		if !ok {
			continue
		}
		if read.truncated {
			cut++
		}
		paths := read.paths
		mine := map[string]bool{}
		for _, d := range c.domains {
			mine[d] = true
		}
		author := c.domains[0]
		hitMain, hitMinor, hitShared := map[string]bool{}, map[string]bool{}, map[string]bool{}
		for _, p := range paths {
			owners, perceived, err := s.pathOwner(c.key[0], p)
			if err != nil {
				ownerErrs++
				continue
			}
			if !perceived || len(owners) == 0 {
				unperceived++
				continue
			}
			own := false
			for _, o := range owners {
				if mine[o] {
					own = true
					break
				}
			}
			cl := pathClass(p)
			if own {
				// A shared row with the author among its owners: not a
				// crossing, but counted apart (code and config only).
				if cl == classCode || cl == classConfig {
					for _, o := range owners {
						if !mine[o] {
							hitShared[o] = true
						}
					}
				}
				continue
			}
			for _, o := range owners {
				if cl == classCode || cl == classConfig {
					hitMain[o] = true
				} else {
					hitMinor[o] = true
				}
			}
		}
		for o := range hitMain {
			mainN[key{author, o}]++
		}
		for o := range hitMinor {
			minorN[key{author, o}]++
		}
		for o := range hitShared {
			sharedN[key{author, o}]++
		}
		if len(hitMain) > 0 {
			commitsN[author]++
		}
	}
	var notes []string
	if strangers > 0 {
		notes = append(notes, fmt.Sprintf("%d commits by sessions the roster does not hold are not judged (unknown)", strangers))
	}
	if unread > 0 {
		notes = append(notes, fmt.Sprintf("the changed paths of %d of %d commits are still being read: no value until all are read, so a window reads the same whenever it is asked", unread, len(list)))
	}
	if unperceived > 0 {
		notes = append(notes, fmt.Sprintf("%d changed paths have no owner on the map and are not judged", unperceived))
	}
	if cut > 0 {
		notes = append(notes, fmt.Sprintf("the path lists of %d commits may be cut short (Gitea lists at most so many): crossings in the paths left off are missing", cut))
	}
	if ownerErrs > 0 {
		notes = append(notes, fmt.Sprintf("%d paths' owners could not be read", ownerErrs))
	}
	notes = append(notes, "work done for another seat's request_work order is not told apart yet: an order names no executor session and no paths")
	note := strings.Join(notes, "; ")
	judged := len(list) - unread
	emit := func(name string, d Definition, m map[key]int) []Reading {
		if len(m) == 0 {
			r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: note}, false)
			if judged > 0 {
				measuredZero(&r)
			}
			return []Reading{r}
		}
		ks := make([]key, 0, len(m))
		for k := range m {
			ks = append(ks, k)
		}
		sort.Slice(ks, func(i, j int) bool {
			if ks[i].domain != ks[j].domain {
				return ks[i].domain < ks[j].domain
			}
			return ks[i].touched < ks[j].touched
		})
		out := make([]Reading, 0, len(ks))
		for _, k := range ks {
			out = append(out, finish(Reading{Name: name, Labels: map[string]string{"domain": k.domain, "touched": k.touched}, Value: count(m[k]), Unit: "count",
				Samples: m[k], Window: w, Definition: d, Note: note}, false))
		}
		return out
	}
	out := emit("line_out_of_domain", dMain, mainN)
	out = append(out, emit("line_out_of_domain_test_doc", dMinor, minorN)...)
	out = append(out, emit("line_out_of_domain_shared", dShared, sharedN)...)
	u := finish(Reading{Name: "line_out_of_domain_unknown_commits", Value: count(strangers), Unit: "count", Samples: strangers, Window: w, Definition: dUnknown, Note: note}, false)
	measuredZero(&u)
	out = append(out, u)
	if len(commitsN) == 0 {
		r := finish(Reading{Name: "line_out_of_domain_commits", Unit: "count", Window: w, Definition: dCommits, Note: note}, false)
		if judged > 0 {
			measuredZero(&r)
		}
		return partial(append(out, r), unread)
	}
	ds := make([]string, 0, len(commitsN))
	for d := range commitsN {
		ds = append(ds, d)
	}
	sort.Strings(ds)
	for _, d := range ds {
		out = append(out, finish(Reading{Name: "line_out_of_domain_commits", Labels: map[string]string{"domain": d}, Value: count(commitsN[d]), Unit: "count",
			Samples: commitsN[d], Window: w, Definition: dCommits, Note: note}, false))
	}
	return partial(out, unread)
}

// partial: while some commits' paths or messages are unread, the readings that need them
// are a part of the window, not its value; they read too_few until all are
// read. The unknown commits need no paths and keep their value.
func partial(rs []Reading, unread int) []Reading {
	if unread == 0 {
		return rs
	}
	for i := range rs {
		if rs[i].Name != "line_out_of_domain_unknown_commits" {
			rs[i].Status, rs[i].Value = StatusTooFew, nil
		}
	}
	return rs
}
