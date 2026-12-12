package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// The overlap read: what agent sessions changed against the map, over the
// last days. By session: how many changed files belong to another domain
// than the session's seat, and which. By domain: which sessions changed it,
// and which of them changed it in the same span of time. It records and
// judges nothing: no gate reads it (whether a crossing is wrong is the CI
// line's call, a boundary dispute the chief of staff's). Read-only.

// OverlapDays is the default window, in days back from the read.
const OverlapDays = 7

// overlapMaxDays bounds ?days=.
const overlapMaxDays = 14

// overlapTTL is how long one answer is served from memory before a rebuild:
// a commit's files are read once and kept, so a rebuild reads only the
// commits that landed since.
const overlapTTL = 10 * time.Minute

// overlapPartialTTL is the gap before a rebuild when an answer left commits
// unread (the per-build read budget, or Gitea not answering).
const overlapPartialTTL = time.Minute

// overlapEvery is the gap between the builds nobody asks for.
const overlapEvery = time.Hour

// overlapKeptMax is the oldest kept answer a restarted platform serves while
// it rebuilds: a day, so a platform down longer starts by building.
const overlapKeptMax = 24 * time.Hour

// overlapReadsPerBuild bounds the commits whose files one build reads, so a
// cold start does not ask Gitea for a week of commits at once (TD-619): the
// rest are read by the next builds, overlapPartialTTL apart.
const overlapReadsPerBuild = 150

// overlapBuildTimeout bounds one build, which runs apart from any request.
const overlapBuildTimeout = 2 * time.Minute

// OverlapCommit is one agent commit, as the lineage reads it from Gitea.
type OverlapCommit struct {
	Repo, SHA, Session, Ref string
	At                      time.Time
}

// OverlapInputs are lent by the server: the map itself gives the owners and
// the seats.
type OverlapInputs struct {
	// Commits are the agent sessions' commits of the last days.
	Commits func(days int) []OverlapCommit
	// Files are the paths one commit changes; ok false when the commit is
	// not there.
	Files func(ctx context.Context, repo, sha string) (paths []string, truncated, ok bool, err error)
	// SeatOf is the seat a session sits or sat (the roster's successions),
	// ok false when the roster holds none for it.
	SeatOf func(session string) (Seat, bool)
}

// Overlap is the read's answer.
type Overlap struct {
	ReadAt   time.Time        `json:"read_at"`
	Window   OverlapWindow    `json:"window"`
	Rule     string           `json:"rule"`
	Sessions []OverlapSession `json:"sessions"`
	Domains  []OverlapDomain  `json:"domains"`
	Totals   OverlapTotals    `json:"totals"`
	// Days are the window's Chicago days, oldest first; the first and last
	// are cut by the window.
	Days    []OverlapDay `json:"days"`
	Notes   []string     `json:"notes,omitempty"`
	partial bool
}

// OverlapWindow is the commits' time span read.
type OverlapWindow struct {
	From time.Time `json:"from"`
	To   time.Time `json:"to"`
	Days int       `json:"days"`
}

// OverlapDay is what the seated sessions' commits of one Chicago day changed;
// the files columns add up to the totals', by today's ownership table.
type OverlapDay struct {
	Day              string `json:"day"`
	Files            int    `json:"files"`
	OutOfDomainFiles int    `json:"out_of_domain_files"`
	EveryonesFiles   int    `json:"everyones_files"`
	UnperceivedFiles int    `json:"unperceived_files"`
	Sessions         int    `json:"sessions"`
	SessionsCrossing int    `json:"sessions_crossing"`
}

// OverlapTotals sum the window.
type OverlapTotals struct {
	Commits int `json:"commits"`
	// CommitsUnread had their files not read yet: their paths count nowhere.
	CommitsUnread int `json:"commits_unread"`
	// SessionsUnseated are sessions the roster holds no seat for: their
	// files count under their domains, never as crossings.
	SessionsUnseated int `json:"sessions_unseated"`
	Sessions         int `json:"sessions"`
	SessionsCrossing int `json:"sessions_crossing"`
	// Files are the files the seated sessions changed, the crossings among
	// them; a file changed in two commits counts twice.
	Files            int `json:"files"`
	UnperceivedFiles int `json:"unperceived_files"`
	OutOfDomainFiles int `json:"out_of_domain_files"`
	// EveryonesFiles are crossings into a file every line edits
	// (everyonesFile), counted apart.
	EveryonesFiles int `json:"everyones_files"`
	// DomainsShared are domains two or more sessions changed in spans that
	// overlap.
	DomainsShared int `json:"domains_shared"`
}

// OverlapSession is one session's changes in the window.
type OverlapSession struct {
	Session string `json:"session"`
	Seat    string `json:"seat,omitempty"`
	// Domains are its seat's domain and also_domains; empty when unseated.
	Domains []string  `json:"domains,omitempty"`
	Commits int       `json:"commits"`
	Files   int       `json:"files"`
	First   time.Time `json:"first_at"`
	Last    time.Time `json:"last_at"`
	// OutOfDomain is the files of another domain only: a path whose owners
	// include one of the session's domains is not a crossing, nor a path no
	// row covers (Unperceived).
	OutOfDomain int            `json:"out_of_domain_files"`
	Everyones   int            `json:"everyones_files"`
	Unperceived int            `json:"unperceived_files"`
	Touched     []OverlapTouch `json:"touched,omitempty"`
}

// OverlapTouch is one other domain a session changed, with up to
// overlapSamples of its paths (repo:path).
type OverlapTouch struct {
	Domain  string   `json:"domain"`
	Files   int      `json:"files"`
	Samples []string `json:"samples"`
}

const overlapSamples = 5

// OverlapDomain is one domain and the sessions that changed it.
type OverlapDomain struct {
	Domain   string              `json:"domain"`
	Sessions []OverlapDomainUser `json:"sessions"`
	// Overlaps are pairs of its sessions whose spans (first to last change
	// of this domain) overlap, with the shared span.
	Overlaps []OverlapPair `json:"overlaps,omitempty"`
}

// OverlapDomainUser is a session's changes to one domain.
type OverlapDomainUser struct {
	Session string    `json:"session"`
	Seat    string    `json:"seat,omitempty"`
	Own     bool      `json:"own"`
	Files   int       `json:"files"`
	First   time.Time `json:"first_at"`
	Last    time.Time `json:"last_at"`
}

// OverlapPair is two sessions sharing a span on one domain.
type OverlapPair struct {
	A    string    `json:"a"`
	B    string    `json:"b"`
	From time.Time `json:"from"`
	To   time.Time `json:"to"`
}

const overlapRule = "Agent commits (Claude-Session trailer) of the window, each changed path's owner by the map's newest scan. " +
	"A session's domains are its seat's domain and also_domains (a thread that sat a seat before reads as that seat's). " +
	"out_of_domain_files: paths whose owners include none of them; a file every line edits (the wiring, the registers, the notes every seat reads) counts in everyones_files instead; a line's own block (by ui-blocks.json line, with its test) and its seat's own card are its own; a path no row covers is unperceived, not a crossing; an unseated session crosses nothing. " +
	"A domain's sessions overlap when the spans between their first and last change of it intersect. Record only: nothing reads it as a gate."

// overlapFiles keeps the paths of the commits read: a commit never changes.
type overlapFiles struct {
	mu    sync.Mutex
	paths map[string][]string // repo@sha -> paths
	// loaded is whether the kept paths were read; dirty the shards changed
	// since they were kept.
	loaded bool
	dirty  map[int]bool
}

func (f *overlapFiles) get(key string) ([]string, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	p, ok := f.paths[key]
	return p, ok
}

func (f *overlapFiles) put(key string, p []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.paths == nil {
		f.paths = map[string][]string{}
	}
	f.paths[key] = p
	f.touch(key)
}

// keep drops the commits no longer in the window.
func (f *overlapFiles) keep(live map[string]bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for k := range f.paths {
		if !live[k] {
			delete(f.paths, k)
			f.touch(k)
		}
	}
}

// overlap computes the read over the last days, reading the files of at most
// budget commits not read before.
func (s *Scanner) overlap(ctx context.Context, in OverlapInputs, days int, files *overlapFiles, budget int) Overlap {
	now := s.now().UTC()
	out := Overlap{ReadAt: now, Window: OverlapWindow{From: now.Add(-time.Duration(days) * 24 * time.Hour), To: now, Days: days}, Rule: overlapRule,
		Sessions: []OverlapSession{}, Domains: []OverlapDomain{}, Days: []OverlapDay{}}
	if in.Commits == nil || in.Files == nil {
		out.Notes = append(out.Notes, "the commits or their files are not lent to the map: nothing to read")
		out.partial = true
		return out
	}
	// Each commit once: a landed ready/ commit and its copy on main share a
	// sha only when the landing kept it, so the key is repo@sha.
	seen := map[string]bool{}
	var commits []OverlapCommit
	for _, c := range in.Commits(days) {
		k := c.Repo + "@" + c.SHA
		if c.Session == "" || seen[k] || c.At.Before(out.Window.From) {
			continue
		}
		seen[k] = true
		commits = append(commits, c)
	}
	if budget > 0 {
		files.load(s.kept())
		defer files.store(s.kept())
		// Only a build prunes: a request for a shorter window must not drop
		// the files the default window still needs.
		files.keep(seen)
	}
	sort.Slice(commits, func(i, j int) bool { return commits[i].At.Before(commits[j].At) })

	owners := map[string]func(string) Owner{}
	ownerOf := func(repo string) func(string) Owner {
		if f, ok := owners[repo]; ok {
			return f
		}
		f, err := s.OwnerLookup(repo)
		if err != nil {
			f = nil
		}
		owners[repo] = f
		return f
	}

	type sessAcc struct {
		OverlapSession
		touched map[string]*OverlapTouch
	}
	type domAcc struct {
		users map[string]*OverlapDomainUser
	}
	blockLines := s.blockFiles()
	type dayAcc struct {
		OverlapDay
		sessions, crossing map[string]bool
	}
	byDay := map[string]*dayAcc{}
	sess := map[string]*sessAcc{}
	doms := map[string]*domAcc{}
	unreadRepos := map[string]bool{}
	failed := 0
	for _, c := range commits {
		out.Totals.Commits++
		k := c.Repo + "@" + c.SHA
		paths, ok := files.get(k)
		if !ok {
			if budget <= 0 || ctx.Err() != nil {
				out.Totals.CommitsUnread++
				continue
			}
			budget--
			p, _, found, err := in.Files(ctx, c.Repo, c.SHA)
			if err != nil {
				failed++
				out.Totals.CommitsUnread++
				continue
			}
			if !found {
				p = nil
			}
			files.put(k, p)
			paths = p
		}
		a := sess[c.Session]
		if a == nil {
			a = &sessAcc{OverlapSession: OverlapSession{Session: c.Session, First: c.At.UTC()}, touched: map[string]*OverlapTouch{}}
			if in.SeatOf != nil {
				if st, ok := in.SeatOf(c.Session); ok {
					a.Seat = st.Seat
					if st.Domain != "" {
						a.Domains = append([]string{st.Domain}, st.AlsoDomains...)
					}
				}
			}
			sess[c.Session] = a
		}
		a.Commits++
		a.Last = c.At.UTC()
		of := ownerOf(c.Repo)
		if of == nil {
			unreadRepos[c.Repo] = true
			continue
		}
		d := &dayAcc{} // an unseated session's files count on no day
		if a.Seat != "" {
			day := dayOf(c.At)
			if d = byDay[day]; d == nil {
				d = &dayAcc{OverlapDay: OverlapDay{Day: day}, sessions: map[string]bool{}, crossing: map[string]bool{}}
				byDay[day] = d
			}
			d.sessions[c.Session] = true
		}
		for _, p := range paths {
			a.Files++
			d.Files++
			o := of(p)
			if !o.Perceived || len(o.Domains) == 0 {
				a.Unperceived++
				d.UnperceivedFiles++
				continue
			}
			own := len(a.Domains) == 0 || ownPart(a.Seat, c.Repo, p, blockLines)
			for _, d := range o.Domains {
				for _, m := range a.Domains {
					if d == m {
						own = true
					}
				}
			}
			for _, d := range o.Domains {
				da := doms[d]
				if da == nil {
					da = &domAcc{users: map[string]*OverlapDomainUser{}}
					doms[d] = da
				}
				u := da.users[c.Session]
				if u == nil {
					u = &OverlapDomainUser{Session: c.Session, Seat: a.Seat, Own: own, First: c.At.UTC()}
					da.users[c.Session] = u
				}
				u.Files++
				u.Last = c.At.UTC()
			}
			if own {
				continue
			}
			if everyonesFile(p) {
				a.Everyones++
				d.EveryonesFiles++
				continue
			}
			a.OutOfDomain++
			d.OutOfDomainFiles++
			d.crossing[c.Session] = true
			t := a.touched[o.Domains[0]]
			if t == nil {
				t = &OverlapTouch{Domain: o.Domains[0]}
				a.touched[o.Domains[0]] = t
			}
			t.Files++
			if len(t.Samples) < overlapSamples {
				t.Samples = append(t.Samples, c.Repo+":"+p)
			}
		}
	}

	for _, a := range sess {
		for _, t := range a.touched {
			a.Touched = append(a.Touched, *t)
		}
		sort.Slice(a.Touched, func(i, j int) bool {
			if a.Touched[i].Files != a.Touched[j].Files {
				return a.Touched[i].Files > a.Touched[j].Files
			}
			return a.Touched[i].Domain < a.Touched[j].Domain
		})
		out.Sessions = append(out.Sessions, a.OverlapSession)
		out.Totals.Sessions++
		if a.Seat == "" {
			out.Totals.SessionsUnseated++
		}
		if a.OutOfDomain > 0 {
			out.Totals.SessionsCrossing++
		}
		out.Totals.OutOfDomainFiles += a.OutOfDomain
		out.Totals.EveryonesFiles += a.Everyones
	}
	sort.Slice(out.Sessions, func(i, j int) bool {
		if out.Sessions[i].OutOfDomain != out.Sessions[j].OutOfDomain {
			return out.Sessions[i].OutOfDomain > out.Sessions[j].OutOfDomain
		}
		return out.Sessions[i].Session < out.Sessions[j].Session
	})

	for _, d := range byDay {
		d.Sessions, d.SessionsCrossing = len(d.sessions), len(d.crossing)
		out.Days = append(out.Days, d.OverlapDay)
		out.Totals.Files += d.Files
		out.Totals.UnperceivedFiles += d.UnperceivedFiles
	}
	sort.Slice(out.Days, func(i, j int) bool { return out.Days[i].Day < out.Days[j].Day })

	for d, da := range doms {
		od := OverlapDomain{Domain: d}
		for _, u := range da.users {
			od.Sessions = append(od.Sessions, *u)
		}
		sort.Slice(od.Sessions, func(i, j int) bool { return od.Sessions[i].First.Before(od.Sessions[j].First) })
		od.Overlaps = overlapPairs(od.Sessions)
		if len(od.Overlaps) > 0 {
			out.Totals.DomainsShared++
		}
		out.Domains = append(out.Domains, od)
	}
	sort.Slice(out.Domains, func(i, j int) bool {
		if len(out.Domains[i].Overlaps) != len(out.Domains[j].Overlaps) {
			return len(out.Domains[i].Overlaps) > len(out.Domains[j].Overlaps)
		}
		return out.Domains[i].Domain < out.Domains[j].Domain
	})

	if out.Totals.CommitsUnread > 0 {
		out.partial = true
		out.Notes = append(out.Notes, fmt.Sprintf("%d commits' files not read yet (%d failed, the rest past this build's budget of %d): the next build reads them", out.Totals.CommitsUnread, failed, overlapReadsPerBuild))
	}
	if len(unreadRepos) > 0 {
		var rs []string
		for r := range unreadRepos {
			rs = append(rs, r)
		}
		sort.Strings(rs)
		out.Notes = append(out.Notes, "no owner table kept for "+strings.Join(rs, ", ")+": their files count nowhere")
	}
	return out
}

// overlapPairs are the pairs of sessions (sorted by first change) whose spans
// intersect; a span of one instant intersects one that holds it.
func overlapPairs(us []OverlapDomainUser) []OverlapPair {
	var out []OverlapPair
	for i := 0; i < len(us); i++ {
		for j := i + 1; j < len(us); j++ {
			a, b := us[i], us[j]
			from, to := b.First, a.Last
			if b.Last.Before(to) {
				to = b.Last
			}
			if from.After(to) {
				continue
			}
			out = append(out, OverlapPair{A: a.Session, B: b.Session, From: from, To: to})
		}
	}
	return out
}

// OverlapRoute serves GET /catalog/overlap from memory: an answer younger
// than overlapTTL (overlapPartialTTL when commits were left unread) is
// served as is; an older one is served at once while one rebuild runs
// behind it. ?days= (1..14, default 7) answers another window from the
// same kept files, built on the request. ?session= and ?domain= keep one
// session's or one domain's rows.
type OverlapRoute struct {
	Scanner *Scanner
	In      OverlapInputs
	cache   *overlapCache
}

type overlapCache struct {
	mu       sync.Mutex
	at       time.Time
	doc      Overlap
	have     bool
	building chan struct{}
	files    overlapFiles
}

// NewOverlapRoute serves the overlap read from memory.
func NewOverlapRoute(s *Scanner, in OverlapInputs) OverlapRoute {
	return OverlapRoute{Scanner: s, In: in, cache: &overlapCache{}}
}

// Warm schedules a build after d, and one each overlapEvery from then, unless
// a request has built one as young: S21 reads it with no one asking.
func (rt OverlapRoute) Warm(d time.Duration) {
	time.AfterFunc(d, func() {
		c := rt.cache
		c.mu.Lock()
		if !c.have || rt.Scanner.now().Sub(c.at) >= overlapEvery {
			rt.startBuildLocked()
		}
		c.mu.Unlock()
		rt.Warm(overlapEvery)
	})
}

func (rt OverlapRoute) startBuildLocked() chan struct{} {
	c := rt.cache
	if c.building != nil {
		return c.building
	}
	done := make(chan struct{})
	c.building = done
	go func() {
		defer safego.Recover("catalog.overlap.build")
		defer func() {
			c.mu.Lock()
			c.building = nil
			c.mu.Unlock()
			close(done)
		}()
		ctx, cancel := context.WithTimeout(context.Background(), overlapBuildTimeout)
		defer cancel()
		doc := rt.Scanner.overlap(ctx, rt.In, OverlapDays, &c.files, overlapReadsPerBuild)
		c.mu.Lock()
		c.at, c.doc, c.have = doc.ReadAt, doc, true
		c.mu.Unlock()
		if !doc.partial {
			rt.Scanner.keepOverlapSum(doc)
			rt.Scanner.keepOverlapDoc(doc)
		} else {
			time.AfterFunc(overlapPartialTTL, func() {
				c.mu.Lock()
				rt.startBuildLocked()
				c.mu.Unlock()
			})
		}
	}()
	return done
}

// loadKeptLocked fills an empty cache with the last whole answer kept, so
// the first request after a restart is served at once, while a rebuild runs
// behind it, instead of waiting for the build (21 slow or failed in 7 days
// on PROD, m_01M9MPY3FB). An answer older than overlapKeptMax is not used.
func (rt OverlapRoute) loadKeptLocked() {
	c := rt.cache
	raw, err := rt.Scanner.kept().Read(keptOverlapDoc)
	if err != nil || raw == nil {
		return
	}
	var doc Overlap
	if json.Unmarshal(raw, &doc) != nil || doc.ReadAt.IsZero() || rt.Scanner.now().Sub(doc.ReadAt) > overlapKeptMax {
		return
	}
	c.at, c.doc, c.have = doc.ReadAt, doc, true
}

// Latest is the newest answer in memory (ok false before the first build);
// the Status page's Domains block reads its totals.
func (rt OverlapRoute) Latest() (Overlap, bool) {
	c := rt.cache
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.doc, c.have
}

func (rt OverlapRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var doc Overlap
	if v := q.Get("days"); v != "" && v != strconv.Itoa(OverlapDays) {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > overlapMaxDays {
			http.Error(w, fmt.Sprintf("days is 1 to %d", overlapMaxDays), http.StatusBadRequest)
			return
		}
		// Another window: only the files already kept are counted, so the
		// request reads nothing from Gitea.
		doc = rt.Scanner.overlap(r.Context(), rt.In, n, &rt.cache.files, 0)
	} else {
		now := rt.Scanner.now()
		c := rt.cache
		c.mu.Lock()
		if !c.have {
			rt.loadKeptLocked()
		}
		if c.have {
			doc = c.doc
			ttl := overlapTTL
			if doc.partial {
				ttl = overlapPartialTTL
			}
			if now.Sub(c.at) >= ttl || c.at.After(now) {
				rt.startBuildLocked()
			}
			c.mu.Unlock()
		} else {
			done := rt.startBuildLocked()
			c.mu.Unlock()
			select {
			case <-done:
			case <-r.Context().Done():
				return
			}
			var have bool
			c.mu.Lock()
			doc, have = c.doc, c.have
			c.mu.Unlock()
			if !have {
				http.Error(w, "the overlap read is not built yet", http.StatusServiceUnavailable)
				return
			}
		}
	}
	writeJSON(w, http.StatusOK, filterOverlap(doc, q.Get("session"), q.Get("domain")))
}

// filterOverlap keeps one session's and one domain's rows; totals stay the
// whole window's.
func filterOverlap(doc Overlap, session, domain string) Overlap {
	session = strings.TrimPrefix(session, "thread:")
	if session != "" {
		var ss []OverlapSession
		for _, s := range doc.Sessions {
			if s.Session == session {
				ss = append(ss, s)
			}
		}
		doc.Sessions = ss
		var ds []OverlapDomain
		for _, d := range doc.Domains {
			for _, u := range d.Sessions {
				if u.Session == session {
					ds = append(ds, d)
					break
				}
			}
		}
		doc.Domains = ds
	}
	if domain != "" {
		var ds []OverlapDomain
		for _, d := range doc.Domains {
			if d.Domain == domain {
				ds = append(ds, d)
			}
		}
		doc.Domains = ds
		if session == "" {
			var ss []OverlapSession
			for _, s := range doc.Sessions {
				for _, d := range ds {
					for _, u := range d.Sessions {
						if u.Session == s.Session {
							ss = append(ss, s)
						}
					}
				}
			}
			doc.Sessions = ss
		}
	}
	if doc.Sessions == nil {
		doc.Sessions = []OverlapSession{}
	}
	if doc.Domains == nil {
		doc.Domains = []OverlapDomain{}
	}
	return doc
}
