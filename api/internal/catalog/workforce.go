package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// Who works in which domain and at which workstation: the roster the scan
// kept, grouped by domain (every domain of the table, one with nobody too)
// and by workstation (the roster's accounts, a harness on a machine), each
// member with whether its thread is awake by the platform's own records.
// The page aggregates nothing and judges nothing: the read does. Read-only.

// AwakeWithin is how recent a thread's last sign must be to read awake.
const AwakeWithin = 30 * time.Minute

// workforceTTL is how long one answer is served from memory without a
// rebuild: the signs and the ledgers are read from the database per thread,
// and a page polls.
const workforceTTL = time.Minute

// workforcePartialTTL is how long an answer missing a lent input (a source
// of the signs, the ledgers or the edges not read, as after a start while
// the lineage builds cold) is served before a request rebuilds it: such an
// answer heals on the next request, not a minute later.
const workforcePartialTTL = 10 * time.Second

// workforcePartialRetries is how many rebuilds a partial answer schedules on
// its own, workforcePartialTTL apart, so a page polling once a minute finds
// the full answer at its next poll; a source down for good stops after them
// and is retried by requests.
const workforcePartialRetries = 6

// ThreadSigns are a thread's last signs in the platform's records; nil is
// not recorded. BeatsRead is false when the heartbeats were not read at
// all, so no heartbeat is "not read", not "never beat".
type ThreadSigns struct {
	LastBeat     *time.Time `json:"last_beat"`
	LastRead     *time.Time `json:"last_read"`
	LastCommit   *time.Time `json:"last_commit"`
	Unread       *int       `json:"unread"`
	OldestUnread *time.Time `json:"oldest_unread_at"`
	BeatsRead    bool       `json:"-"`
	// MailRead and CommitsRead are false when the thread's mailbox or the
	// lineage's commits were not read (so no sign there is "not read").
	MailRead    bool `json:"-"`
	CommitsRead bool `json:"-"`
}

// Doing is the newest open item of a seat's ledger line.
type Doing struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	UpdatedAt time.Time `json:"updated_at"`
}

// WorkforceInputs are what the platform lends the read; a nil input is
// listed in notes and its fields are null.
type WorkforceInputs struct {
	// Signs are the given threads' signs, read in one go; a thread left out
	// has none recorded.
	Signs func(ctx context.Context, threads []string) (map[string]ThreadSigns, error)
	// Doing is the live seats' doing, read in one go; a seat left out or
	// mapped to nil has none.
	Doing func(ctx context.Context, lines []string) (map[string]*Doing, error)
	// Edges are the uses between domains as the metrics line computes them
	// (section two of the contract), passed through as they come.
	Edges func(ctx context.Context) (json.RawMessage, time.Time, error)
	// Titles are the sessions' titles as their heartbeats reported them, by
	// bare session (local_… or a codex session id).
	Titles func(ctx context.Context) (map[string]string, error)
	// Sessions are each session key's harness sessions, newest first, by bare
	// session (local_… or a codex session id).
	Sessions func(ctx context.Context) (map[string][]SessionRef, error)
	// Sides are the side sessions: desktop threads another thread started,
	// as their heartbeats name the opener, heard within SidesWithin.
	Sides func(ctx context.Context) ([]SideSession, error)
	// Committers are the sessions that stamped a commit in the lineage's
	// window (Claude-Session), each with its last commit, by bare session.
	// One no member names is listed in unlisted, with why.
	Committers func(ctx context.Context) (map[string]time.Time, error)
	// Past gives, for the roster as it stands, the threads a sitting
	// thread's seats moved away from (as GET /catalog/seats past_threads).
	Past func(SeatsDoc) func(thread string) []string
}

// SideSession is a desktop thread another one started: Thread and OpenedBy
// are bare thread ids (local_…).
type SideSession struct {
	Thread   string
	OpenedBy string
	Title    string
}

// SidesWithin is how recently a side session must have beat to be listed.
const SidesWithin = 7 * 24 * time.Hour

// sideDepth bounds the walk from a side session up to the seat whose thread
// started it (directly or through other side sessions).
const sideDepth = 8

// Awake is whether a thread is awake: awake, asleep or unknown (no sign
// recorded), with the signs it was judged from. Reason says why it is
// unknown: no_signal (every source was read and holds nothing) or
// source_unreadable (SourcesFailed names heartbeat, mailbox or commits); null
// when awake or asleep.
type Awake struct {
	Value string `json:"value"`
	ThreadSigns
	At            time.Time `json:"at"`
	Reason        *string   `json:"reason"`
	SourcesFailed []string  `json:"sources_failed,omitempty"`
}

// WaitsOwner is what a thread waits on the Owner for: its open approval
// cards and unanswered questions, and the oldest of them.
type WaitsOwner struct {
	Cards     int        `json:"cards"`
	Questions int        `json:"questions"`
	OldestAt  *time.Time `json:"oldest_at"`
}

// SessionRef is one harness session as the thread list names it.
type SessionRef struct {
	Vendor   string    `json:"vendor"`
	Thread   string    `json:"thread"`
	LastBeat time.Time `json:"last_beat"`
	Host     string    `json:"host,omitempty"`
	Version  string    `json:"harness_version,omitempty"`
	// spawnedFrom is the thread that started it.
	spawnedFrom string
}

// Member is one seat as the workforce read shows it.
type Member struct {
	Seat  string `json:"seat"`
	Title string `json:"title,omitempty"`
	// ThreadTitle is the title the seat's thread last reported in its
	// heartbeats (the desktop sidebar's title); absent when none was reported.
	ThreadTitle string `json:"thread_title,omitempty"`
	// DisplayName is what a page names the member by: the roster's display
	// name, else its thread's title, else the roster's name, else the seat
	// id. DisplayFrom says which: roster, thread, name or seat.
	DisplayName string `json:"display_name"`
	// ReportsTo is the seat the member reports to (one at most): the roster's
	// reports_to, else the seat it works_for, else, for a side session, the
	// thread that opened it. ReportsToFrom says which: roster, works_for or
	// opener; "owner" for one at the top. Absent for a member that reports to
	// nobody here.
	ReportsTo     string `json:"reports_to,omitempty"`
	ReportsToFrom string `json:"reports_to_from,omitempty"`
	// Sessions are the harness sessions the member's thread beat from, newest
	// first, as the thread list names them (vendor, thread); absent when none.
	Sessions    []SessionRef `json:"sessions,omitempty"`
	DisplayFrom string       `json:"display_from"`
	// Standing is department for a standing seat (owner, contract, outside)
	// and task for one that ends when its job is done (temporary, side),
	// which hangs under invited_by.
	Standing string `json:"standing"`
	Kind     string `json:"kind"`
	Harness  string `json:"harness,omitempty"`
	Account  string `json:"account,omitempty"`
	Thread   string `json:"thread,omitempty"`
	Via      string `json:"via,omitempty"`
	// Addresses are how mail names this seat in from and to: its thread,
	// roster:<seat> and the seat's name.
	Addresses []string `json:"addresses"`
	Awake     Awake    `json:"awake"`
	Doing     *Doing   `json:"doing"`
	InvitedBy string   `json:"invited_by,omitempty"`
	Job       string   `json:"job,omitempty"`
	// Since is the roster's started for the seat, null when it has none.
	Since *string `json:"since"`
	// WaitsOwner is not measured yet: always null (notes say so).
	WaitsOwner *WaitsOwner `json:"waits_owner"`
}

// DomainWorkforce is one domain's people.
type DomainWorkforce struct {
	Domain string `json:"domain"`
	Name   string `json:"name,omitempty"`
	// Order is the domain's place in the table (the map's order), Tier its
	// tier there; -1 for a bucket the table does not have.
	Order        int            `json:"order"`
	Tier         int            `json:"tier"`
	Members      []Member       `json:"members"`
	Headcount    map[string]int `json:"headcount"`
	AwakeCount   int            `json:"awake_count"`
	UnknownCount int            `json:"unknown_count"`
}

// Occupant is a seat at a workstation.
type Occupant struct {
	Seat   string `json:"seat"`
	Domain string `json:"domain,omitempty"`
	Thread string `json:"thread,omitempty"`
	Awake  string `json:"awake"`
	Doing  *Doing `json:"current_job"`
}

// Workstation is one account of the roster: a harness on a machine.
type Workstation struct {
	Account   string     `json:"account"`
	Host      string     `json:"host,omitempty"`
	Harness   string     `json:"harness,omitempty"`
	Occupants []Occupant `json:"occupants"`
	// Awake is awake when any occupant is, unknown when none is known.
	Awake string `json:"awake"`
	// Capacity is how many jobs the workstation takes at once; Taken7d and
	// Delivered7d its jobs received and delivered in the last 7 days. Not
	// measured yet: the keys are always there, null (notes say so).
	Capacity    *int `json:"capacity"`
	Taken7d     *int `json:"taken_7d"`
	Delivered7d *int `json:"delivered_7d"`
}

// Workforce is GET /catalog/workforce.
type Workforce struct {
	Version int        `json:"version"`
	ReadAt  time.Time  `json:"read_at"`
	Roster  RosterFrom `json:"roster"`
	// Rule says how awake is judged.
	Rule         WorkforceRule     `json:"rule"`
	Domains      []DomainWorkforce `json:"domains"`
	Workstations []Workstation     `json:"workstations"`
	// Unlisted are the sessions that committed in the lineage's window but
	// are no member here, each with why (UnlistedSession); empty, not null,
	// when every committer is a member or the committers are not lent.
	Unlisted []UnlistedSession `json:"unlisted"`
	// Edges are section two as the metrics line computes it; null when not
	// lent. EdgesReadAt is when they were computed.
	Edges       json.RawMessage `json:"edges"`
	EdgesReadAt *time.Time      `json:"edges_read_at"`
	Notes       []string        `json:"notes"`
	// partial: a lent input was not read; the cache rebuilds it sooner.
	partial bool
}

// WorkforceRule is how awake is judged.
type WorkforceRule struct {
	AwakeWithinMinutes int    `json:"awake_within_minutes"`
	Say                string `json:"say"`
}

// WorkforceRoute is GET /catalog/workforce.
type WorkforceRoute struct {
	Scanner *Scanner
	In      WorkforceInputs
	cache   *workforceCache
}

type workforceCache struct {
	mu       sync.Mutex
	at       time.Time
	doc      Workforce
	partial  bool
	retries  int           // rebuilds scheduled since the last full answer
	retry    time.Duration // the gap before a scheduled rebuild; workforcePartialTTL when 0
	have     bool
	building chan struct{} // closed when the build in flight ends; nil when none runs
}

// workforceBuildTimeout bounds one build, which runs apart from any request.
const workforceBuildTimeout = 2 * time.Minute

// NewWorkforceRoute serves the workforce read from memory. An answer younger
// than workforceTTL is served as is; an older one is served at once while one
// rebuild runs in the background, so a page waits for a build only when
// there has never been one since the process started (read_at says how old
// an answer is). Nothing builds at start itself, which would share the
// database with whatever else starts; Warm builds the first one a little
// later.
func NewWorkforceRoute(s *Scanner, in WorkforceInputs) WorkforceRoute {
	return WorkforceRoute{Scanner: s, In: in, cache: &workforceCache{}}
}

// WorkforceWarmAfter is how long after a start the first build runs on its
// own: late enough not to share the database with the start itself, early
// enough that the first page after a rollout finds an answer in memory
// instead of waiting inputWait for the cold ledgers (5 s on PROD 12-05).
const WorkforceWarmAfter = 20 * time.Second

// Warm schedules one build after d unless a request has built one by then.
func (rt WorkforceRoute) Warm(d time.Duration) {
	if rt.cache == nil {
		return
	}
	time.AfterFunc(d, func() {
		c := rt.cache
		c.mu.Lock()
		if !c.have {
			rt.startBuildLocked()
		}
		c.mu.Unlock()
	})
}

// startBuildLocked starts one build unless one runs; cache.mu is held.
func (rt WorkforceRoute) startBuildLocked() chan struct{} {
	c := rt.cache
	if c.building != nil {
		return c.building
	}
	done := make(chan struct{})
	c.building = done
	go func() {
		defer safego.Recover("catalog.workforce.build")
		defer func() {
			c.mu.Lock()
			c.building = nil
			c.mu.Unlock()
			close(done)
		}()
		ctx, cancel := context.WithTimeout(context.Background(), workforceBuildTimeout)
		defer cancel()
		at := rt.Scanner.now()
		doc := rt.Scanner.Workforce(ctx, rt.In)
		c.mu.Lock()
		c.at, c.doc, c.have, c.partial = at, doc, true, doc.partial
		if !doc.partial {
			c.retries = 0
		} else if c.retries < workforcePartialRetries {
			c.retries++
			gap := c.retry
			if gap <= 0 {
				gap = workforcePartialTTL
			}
			time.AfterFunc(gap, func() {
				c.mu.Lock()
				rt.startBuildLocked()
				c.mu.Unlock()
			})
		}
		c.mu.Unlock()
	}()
	return done
}

func (rt WorkforceRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if rt.cache == nil {
		writeJSON(w, http.StatusOK, rt.Scanner.Workforce(r.Context(), rt.In))
		return
	}
	now := rt.Scanner.now()
	c := rt.cache
	c.mu.Lock()
	if c.have {
		doc := c.doc
		ttl := workforceTTL
		if c.partial {
			ttl = workforcePartialTTL
		}
		if now.Sub(c.at) >= ttl || c.at.After(now) {
			rt.startBuildLocked()
		}
		c.mu.Unlock()
		writeJSON(w, http.StatusOK, doc)
		return
	}
	done := rt.startBuildLocked()
	c.mu.Unlock()
	select {
	case <-done:
	case <-r.Context().Done():
		return
	}
	c.mu.Lock()
	doc, have := c.doc, c.have
	c.mu.Unlock()
	if !have {
		http.Error(w, "the workforce read is not built yet", http.StatusServiceUnavailable)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

// awakeOf judges a thread's signs at now.
// signsOfMember is a member's lent signs. A seat with no thread has no
// source to read, so it reads as every source read and nothing there
// (no_signal): it must not read as source_unreadable, nor keep the whole
// answer partial and rebuilding.
func signsOfMember(thread string, signsOf map[string]ThreadSigns) ThreadSigns {
	if thread == "" {
		return ThreadSigns{BeatsRead: true, MailRead: true, CommitsRead: true}
	}
	return signsOf[thread]
}

func awakeOf(s ThreadSigns, now time.Time) Awake {
	a := Awake{Value: "unknown", ThreadSigns: s, At: now.UTC()}
	var last *time.Time
	for _, t := range []*time.Time{s.LastBeat, s.LastRead, s.LastCommit} {
		if t != nil && (last == nil || t.After(*last)) {
			last = t
		}
	}
	switch {
	case last == nil:
		var failed []string
		if !s.BeatsRead {
			failed = append(failed, "heartbeat")
		}
		if !s.MailRead {
			failed = append(failed, "mailbox")
		}
		if !s.CommitsRead {
			failed = append(failed, "commits")
		}
		reason := "no_signal"
		if len(failed) > 0 {
			reason, a.SourcesFailed = "source_unreadable", failed
		}
		a.Reason = &reason
	case now.Sub(*last) <= AwakeWithin:
		a.Value = "awake"
	default:
		a.Value = "asleep"
	}
	return a
}

// Workforce computes the read from the kept roster and the lent signs.
func (s *Scanner) Workforce(ctx context.Context, in WorkforceInputs) Workforce {
	now := s.now()
	doc := s.seatsDoc()
	out := Workforce{Version: Version, ReadAt: now.UTC(), Roster: RosterFrom{Repo: doc.Repo, Commit: doc.Commit, Path: doc.Path, At: doc.At},
		Rule: WorkforceRule{AwakeWithinMinutes: int(AwakeWithin / time.Minute),
			Say: "awake: the newest of the thread's last heartbeat, last read of its mail and last commit is within the window; asleep: older; unknown: none recorded"},
		Domains: []DomainWorkforce{}, Workstations: []Workstation{}, Unlisted: []UnlistedSession{}, Notes: []string{}}
	if doc.Note != "" {
		out.Notes = append(out.Notes, doc.Note)
	}
	if in.Signs == nil {
		out.Notes = append(out.Notes, "the threads' signs are not lent: every member reads unknown")
	}
	if in.Doing == nil {
		out.Notes = append(out.Notes, "the ledgers are not lent: doing is null")
	}
	out.Notes = append(out.Notes, "waits_owner is not measured yet: null",
		"a workstation's capacity, taken_7d and delivered_7d are not measured yet: null")
	beatsNoted := false
	extra := s.rosterExtras()
	sides, unplaced := s.sidesOf(ctx, in, doc, extra, &out)
	unlisted := s.unlistedCommitters(ctx, in, doc, sides, unplaced, &out)
	// The lent inputs are read side by side: the page waits for the slowest,
	// not for their sum.
	var (
		wg          sync.WaitGroup
		signsOf     map[string]ThreadSigns
		signsErr    error
		doingOf     map[string]*Doing
		doingErr    error
		titles      map[string]string
		titlesErr   error
		sessions    map[string][]SessionRef
		sessionsErr error
		edges       edgesRead
	)
	// The ledgers and the edges are each waited for at most inputWait: they
	// may wait on a cold build of another domain (the ledger's evidence reads
	// the lineage's commits, about 30 s after a start); past it this answer
	// says so and the next rebuild reads them.
	doingLate, edgesLate := false, false
	if in.Doing != nil {
		wg.Add(1)
		var lines []string
		for _, st := range doc.Seats {
			if st.Ended == "" {
				lines = append(lines, st.Seat)
			}
		}
		go func() {
			defer wg.Done()
			defer safego.Recover("catalog.workforce.doing")
			doingOf, doingErr, doingLate = within(ctx, s.inputWait(), func(ctx context.Context) (map[string]*Doing, error) {
				return in.Doing(ctx, lines)
			})
		}()
	}
	if in.Edges != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer safego.Recover("catalog.workforce.edges")
			var r edgesRead
			r, _, edgesLate = within(ctx, s.inputWait(), func(ctx context.Context) (edgesRead, error) {
				var x edgesRead
				x.raw, x.at, x.err = in.Edges(ctx)
				return x, nil
			})
			edges = r
		}()
	}
	if in.Sessions != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer safego.Recover("catalog.workforce.sessions")
			sessions, sessionsErr = in.Sessions(ctx)
		}()
	}
	if in.Titles != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer safego.Recover("catalog.workforce.titles")
			titles, titlesErr = in.Titles(ctx)
		}()
	}
	if in.Signs != nil {
		wg.Add(1)
		var threads []string
		for _, st := range doc.Seats {
			if st.Ended == "" && st.Thread != "" {
				threads = append(threads, mailThread(st.Thread))
			}
		}
		for _, sd := range sides {
			threads = append(threads, sd.m.Thread)
		}
		for _, u := range unlisted {
			threads = append(threads, u.Thread)
		}
		go func() {
			defer wg.Done()
			defer safego.Recover("catalog.workforce.signs")
			signsOf, signsErr = in.Signs(ctx, threads)
		}()
	}
	wg.Wait()
	if in.Titles == nil {
		out.Notes = append(out.Notes, "the threads' titles are not lent: thread_title is absent")
	} else if titlesErr != nil {
		out.Notes = append(out.Notes, "the threads' titles were not read: "+titlesErr.Error())
	}
	if in.Sessions == nil {
		out.Notes = append(out.Notes, "the threads' sessions are not lent: sessions is absent")
	} else if sessionsErr != nil {
		out.Notes = append(out.Notes, "the threads' sessions were not read: "+sessionsErr.Error())
	}
	if doingLate {
		out.Notes = append(out.Notes, fmt.Sprintf("the ledgers were not read within %s: doing is null until the next rebuild", s.inputWait()))
	} else if doingErr != nil {
		out.Notes = append(out.Notes, "the ledgers were not read: doing is null: "+doingErr.Error())
	}
	if edgesLate {
		out.Notes = append(out.Notes, fmt.Sprintf("the edges were not read within %s: edges is null until the next rebuild", s.inputWait()))
	}
	if signsErr != nil {
		out.Notes = append(out.Notes, "the threads' signs were not read: "+signsErr.Error())
	}
	out.partial = out.partial || doingLate || doingErr != nil || edgesLate || signsErr != nil
	byDomain := map[string]*DomainWorkforce{}
	domainOf := func(id, name string) *DomainWorkforce {
		if d, ok := byDomain[id]; ok {
			return d
		}
		d := &DomainWorkforce{Domain: id, Name: name, Order: -1, Tier: -1, Members: []Member{}, Headcount: map[string]int{}}
		byDomain[id] = d
		return d
	}
	var table []contractDomain
	if k, ok := s.keptSections(); ok {
		_ = json.Unmarshal(k.Domains, &table)
	}
	for i, td := range table {
		d := domainOf(td.ID, td.Name)
		d.Order, d.Tier = i, td.Tier
	}
	domainOfSeat := map[string]string{}
	for _, st := range doc.Seats {
		domainOfSeat[st.Seat] = st.Domain
	}
	byAccount := map[string][]Occupant{}
	for _, st := range doc.Seats {
		if st.Ended != "" {
			continue
		}
		m := Member{Seat: st.Seat, Title: st.Name, Kind: st.Kind, Harness: st.Harness, Account: st.Account, Thread: mailThread(st.Thread), Via: st.Via,
			InvitedBy: st.InvitedBy, Job: extra[st.Seat].Job}
		m.Addresses = addressesOf(m.Thread, st.Seat, st.Name)
		if st.Started != "" {
			since := st.Started
			m.Since = &since
		}
		signs := signsOfMember(m.Thread, signsOf)
		if sg, ok := signsOf[m.Thread]; ok {
			if !sg.BeatsRead && !beatsNoted {
				out.Notes, beatsNoted = append(out.Notes, "heartbeats are not read: awake is judged from mail reads and commits"), true
			}
		}
		m.Awake = awakeOf(signs, now)
		if in.Signs != nil && !(signs.BeatsRead && signs.MailRead && signs.CommitsRead) {
			out.partial = true
		}
		m.Doing = doingOf[st.Seat]
		m.ThreadTitle = titles[strings.TrimPrefix(m.Thread, "thread:")]
		m.DisplayName, m.DisplayFrom = displayOf(st.Title, m.ThreadTitle, st.Name, st.Seat)
		m.Sessions = sessions[strings.TrimPrefix(m.Thread, "thread:")]
		m.Standing = standingOf(m.Kind)
		// A temporary seat with no domain of its own works in the domain of
		// the seat it works for; a seat with neither is in the outside bucket.
		dom := st.Domain
		if dom == "" {
			dom = domainOfSeat[extra[st.Seat].WorksFor]
		}
		if dom == "" {
			dom = "outside"
		}
		d := domainOf(dom, doc.Domains[dom])
		d.Members = append(d.Members, m)
		d.Headcount[orUnknown(m.Harness)]++
		switch m.Awake.Value {
		case "awake":
			d.AwakeCount++
		case "unknown":
			d.UnknownCount++
		}
		for _, d := range append([]string{st.Domain}, st.AlsoDomains...) {
			if d != "" && d != st.Domain {
				also := domainOf(d, doc.Domains[d])
				also.Members = append(also.Members, m)
			}
		}
		if m.Account != "" {
			byAccount[m.Account] = append(byAccount[m.Account], Occupant{Seat: m.Seat, Domain: dom, Thread: m.Thread, Awake: m.Awake.Value, Doing: m.Doing})
		}
	}
	for _, sd := range sides {
		m := sd.m
		signs := signsOfMember(m.Thread, signsOf)
		m.Awake = awakeOf(signs, now)
		if in.Signs != nil && !(signs.BeatsRead && signs.MailRead && signs.CommitsRead) {
			out.partial = true
		}
		if t := titles[m.Seat]; t != "" {
			m.ThreadTitle = t
		} else {
			m.ThreadTitle = m.Title
		}
		m.DisplayName, m.DisplayFrom = displayOf("", m.ThreadTitle, "", m.Seat)
		m.Sessions = sessions[m.Seat]
		m.Standing = standingOf(m.Kind)
		d := domainOf(sd.dom, doc.Domains[sd.dom])
		d.Members = append(d.Members, m)
		d.Headcount[orUnknown(m.Harness)]++
		switch m.Awake.Value {
		case "awake":
			d.AwakeCount++
		case "unknown":
			d.UnknownCount++
		}
		if m.Account != "" {
			byAccount[m.Account] = append(byAccount[m.Account], Occupant{Seat: m.Seat, Domain: sd.dom, Thread: m.Thread, Awake: m.Awake.Value})
		}
	}
	for _, u := range unlisted {
		u.Awake = awakeOf(signsOfMember(u.Thread, signsOf), now)
		u.ThreadTitle = titles[u.Session]
		u.Sessions = sessions[u.Session]
		out.Unlisted = append(out.Unlisted, u)
	}
	for _, d := range byDomain {
		sort.Slice(d.Members, func(i, j int) bool { return d.Members[i].Seat < d.Members[j].Seat })
		out.Domains = append(out.Domains, *d)
	}
	sort.Slice(out.Domains, func(i, j int) bool {
		a, b := out.Domains[i], out.Domains[j]
		if (a.Order < 0) != (b.Order < 0) {
			return a.Order >= 0
		}
		if a.Order != b.Order {
			return a.Order < b.Order
		}
		return a.Domain < b.Domain
	})
	for _, a := range rosterAccounts(doc.Roster) {
		ws := Workstation{Account: a.ID, Host: a.Host, Harness: a.Harness, Occupants: byAccount[a.ID], Awake: "unknown"}
		if ws.Occupants == nil {
			ws.Occupants = []Occupant{}
		}
		for _, o := range ws.Occupants {
			if o.Awake == "awake" {
				ws.Awake = "awake"
			} else if o.Awake == "asleep" && ws.Awake == "unknown" {
				ws.Awake = "asleep"
			}
		}
		out.Workstations = append(out.Workstations, ws)
	}
	if in.Edges == nil {
		out.Notes = append(out.Notes, "the edges between domains are not lent yet (the metrics line computes them): edges is null")
	} else if edges.err == nil && edges.raw != nil {
		out.Edges = compactEdges(edges.raw)
		if !edges.at.IsZero() {
			at := edges.at.UTC()
			out.EdgesReadAt = &at
		}
	} else if edges.err != nil {
		out.Notes = append(out.Notes, "the edges were not read: "+edges.err.Error())
	}
	reportsTo(&out, extra)
	return out
}

// OwnerSeat is the reports_to of a member at the top: it reports to the
// Owner, who sits no seat.
const OwnerSeat = "owner"

// reportsTo sets each member's reports_to: the roster's, else its
// works_for, else a side session's opener. A line that names no member of
// this answer, or that would close a loop, is left out with a note.
func reportsTo(out *Workforce, extra map[string]rosterExtra) {
	type up struct{ to, from string }
	ups := map[string]up{}
	known := map[string]bool{}
	for _, d := range out.Domains {
		for _, m := range d.Members {
			known[m.Seat] = true
			switch x := extra[m.Seat]; {
			case m.Kind == "side":
				if m.InvitedBy != "" {
					ups[m.Seat] = up{m.InvitedBy, "opener"}
				}
			case x.ReportsTo != "":
				ups[m.Seat] = up{x.ReportsTo, "roster"}
			case x.WorksFor != "":
				ups[m.Seat] = up{x.WorksFor, "works_for"}
			}
		}
	}
	unknown, loops := 0, 0
	for seat, u := range ups {
		if u.to == OwnerSeat {
			continue
		}
		if !known[u.to] || u.to == seat {
			delete(ups, seat)
			unknown++
		}
	}
	// A member is on a loop when walking up from it comes back to it; every
	// member on a loop is cut, so the answer does not hang on map order.
	var onLoop []string
	for seat := range ups {
		at := seat
		for n := 0; n <= len(ups); n++ {
			u, ok := ups[at]
			if !ok {
				break
			}
			if at = u.to; at == seat {
				onLoop = append(onLoop, seat)
				break
			}
		}
	}
	for _, seat := range onLoop {
		delete(ups, seat)
	}
	loops = len(onLoop)
	for i := range out.Domains {
		for j := range out.Domains[i].Members {
			m := &out.Domains[i].Members[j]
			if u, ok := ups[m.Seat]; ok {
				m.ReportsTo, m.ReportsToFrom = u.to, u.from
			}
		}
	}
	if unknown > 0 || loops > 0 {
		out.Notes = append(out.Notes, fmt.Sprintf("reports_to: %d lines name no member of this read, %d are on a loop; those members report to nobody here", unknown, loops))
	}
}

type edgesRead struct {
	raw json.RawMessage
	at  time.Time
	err error
}

// compactEdges says once what every reading of the edges repeats: the
// window, each reading name's definition and note, and the provenance go to
// the top (window, definitions, notes, provenance) and leave the readings
// that carry the same; a reading that differs keeps its own. Nothing is
// dropped. Each reading repeats about 1.2 KB of them, and 243 readings
// were 300 KB of the 400 KB answer (2026-12-03). raw is returned as it is
// when it does not read.
func compactEdges(raw json.RawMessage) json.RawMessage {
	var doc map[string]json.RawMessage
	if json.Unmarshal(raw, &doc) != nil {
		return raw
	}
	var readings []map[string]json.RawMessage
	if json.Unmarshal(doc["readings"], &readings) != nil || len(readings) == 0 {
		return raw
	}
	same := func(a, b json.RawMessage) bool { return a != nil && b != nil && string(a) == string(b) }
	defs, notes := map[string]json.RawMessage{}, map[string]json.RawMessage{}
	prov := readings[0]["provenance"]
	for _, r := range readings {
		var name string
		_ = json.Unmarshal(r["name"], &name)
		if _, ok := defs[name]; !ok && r["definition"] != nil {
			defs[name] = r["definition"]
		}
		if _, ok := notes[name]; !ok && r["note"] != nil {
			notes[name] = r["note"]
		}
		if !same(r["provenance"], prov) {
			prov = nil
		}
	}
	for _, r := range readings {
		var name string
		_ = json.Unmarshal(r["name"], &name)
		if same(r["window"], doc["window"]) {
			delete(r, "window")
		}
		if same(r["definition"], defs[name]) {
			delete(r, "definition")
		}
		if same(r["note"], notes[name]) {
			delete(r, "note")
		}
		if prov != nil {
			delete(r, "provenance")
		}
	}
	put := func(k string, v any) {
		if b, err := json.Marshal(v); err == nil {
			doc[k] = b
		}
	}
	put("readings", readings)
	put("definitions", defs)
	put("notes", notes)
	if prov != nil {
		doc["provenance"] = prov
	}
	out, err := json.Marshal(doc)
	if err != nil {
		return raw
	}
	return out
}

// mailThread is a roster session as the mailbox names its actor: a bare
// session of another harness gets the thread: prefix too.
func mailThread(t string) string {
	if t == "" || strings.HasPrefix(t, "thread:") {
		return t
	}
	return "thread:" + t
}

func orUnknown(s string) string {
	if s == "" {
		return "unknown"
	}
	return s
}

type rosterAccount struct {
	ID      string `json:"id"`
	Host    string `json:"host"`
	Harness string `json:"harness"`
}

// rosterAccounts are the roster's accounts section as written, in order.
func rosterAccounts(roster map[string]any) []rosterAccount {
	raw, err := json.Marshal(roster["accounts"])
	if err != nil {
		return nil
	}
	var out []rosterAccount
	_ = json.Unmarshal(raw, &out)
	keep := out[:0]
	for _, a := range out {
		if a.ID != "" {
			keep = append(keep, a)
		}
	}
	return keep
}

// addressesOf are the ways mail names a seat, without repeats.
func addressesOf(thread, seat, name string) []string {
	out := []string{}
	for _, a := range []string{thread, "roster:" + seat, seat, name} {
		if a == "" || a == "roster:" {
			continue
		}
		dup := false
		for _, b := range out {
			dup = dup || a == b
		}
		if !dup {
			out = append(out, a)
		}
	}
	return out
}

type rosterExtra struct {
	Job       string
	WorksFor  string
	ReportsTo string
}

// rosterExtras are the roster fields the served seat leaves out (a
// temporary seat's job and the seat it works for), as written.
func (s *Scanner) rosterExtras() map[string]rosterExtra {
	out := map[string]rosterExtra{}
	raw, err := s.kept().Read(keptRosterRaw)
	if err != nil || raw == nil {
		return out
	}
	var w struct {
		Roster map[string][]map[string]any `json:"roster"`
	}
	if json.Unmarshal(raw, &w) != nil {
		return out
	}
	for _, sec := range []string{"seats", "temporary", "outside_seats"} {
		for _, row := range w.Roster[sec] {
			id, _ := row["id"].(string)
			if id == "" {
				continue
			}
			job, _ := row["job"].(string)
			wf, _ := row["works_for"].(string)
			rt, _ := row["reports_to"].(string)
			out[id] = rosterExtra{Job: job, WorksFor: wf, ReportsTo: strings.TrimSpace(rt)}
		}
	}
	return out
}

// RosterFrom is where the roster was read and when.
type RosterFrom struct {
	Repo   string    `json:"repo,omitempty"`
	Commit string    `json:"commit,omitempty"`
	Path   string    `json:"path,omitempty"`
	At     time.Time `json:"at,omitempty"`
}

// side is a side session placed under the seat its thread descends from.
type side struct {
	m   Member
	dom string
}

// seatDomain is the domain a seat's members are listed in: its own, else
// the domain of the seat it works for, else "outside".
func seatDomain(st Seat, extra map[string]rosterExtra, domainOfSeat map[string]string) string {
	if st.Domain != "" {
		return st.Domain
	}
	if d := domainOfSeat[extra[st.Seat].WorksFor]; d != "" {
		return d
	}
	return "outside"
}

// sidesOf places the lent side sessions: each under the seat whose thread
// started it, directly or through other side sessions, as kind "side" with
// invited_by the member that started it (a seat id, or the opener's thread
// id when the opener is itself a side session) and the root seat's domain
// and account. A side session that reaches no seat, or whose thread is a
// seat's, is left out and counted in notes.
func (s *Scanner) sidesOf(ctx context.Context, in WorkforceInputs, doc SeatsDoc, extra map[string]rosterExtra, out *Workforce) ([]side, map[string]string) {
	unplacedBy := map[string]string{}
	if in.Sides == nil {
		out.Notes = append(out.Notes, "side sessions are not lent: a seat's side sessions are not listed")
		return nil, unplacedBy
	}
	lent, err := in.Sides(ctx)
	if err != nil {
		out.Notes = append(out.Notes, "side sessions were not read: "+err.Error())
		return nil, unplacedBy
	}
	domainOfSeat := map[string]string{}
	for _, st := range doc.Seats {
		domainOfSeat[st.Seat] = st.Domain
	}
	seatOf := map[string]Seat{}
	// endedSeat: the thread of a seat the roster has ended. It is no member,
	// not even as the side session of the seat that opened it: listed as one,
	// an ended temporary seat stayed on Crew and line-alive while the
	// mailboxes counted it off the roster (ui-pm-r6, Bus interface line,
	// 12-08).
	endedSeat := map[string]bool{}
	for _, st := range doc.Seats {
		th := strings.TrimPrefix(st.Thread, "thread:")
		switch {
		case th == "" || st.Via != "":
		case st.Ended == "":
			seatOf[th] = st
		default:
			endedSeat[th] = true
		}
	}
	openedBy := map[string]SideSession{}
	for _, sd := range lent {
		if sd.Thread != "" && sd.OpenedBy != "" && sd.Thread != sd.OpenedBy {
			openedBy[sd.Thread] = sd
		}
	}
	var placed []side
	unplaced := 0
	for _, sd := range lent {
		if _, isSeat := seatOf[sd.Thread]; isSeat || endedSeat[sd.Thread] || openedBy[sd.Thread].Thread == "" {
			continue
		}
		at, root, found := sd.OpenedBy, Seat{}, false
		for i := 0; i < sideDepth && at != ""; i++ {
			if st, ok := seatOf[at]; ok {
				root, found = st, true
				break
			}
			at = openedBy[at].OpenedBy
		}
		if !found {
			unplaced++
			unplacedBy[sd.Thread] = sd.OpenedBy
			continue
		}
		inviter := sd.OpenedBy
		if st, ok := seatOf[sd.OpenedBy]; ok {
			inviter = st.Seat
		}
		th := mailThread(sd.Thread)
		m := Member{Seat: sd.Thread, Title: sd.Title, Kind: "side", Harness: root.Harness, Account: root.Account, Thread: th,
			InvitedBy: inviter, Addresses: addressesOf(th, "", "")}
		placed = append(placed, side{m: m, dom: seatDomain(root, extra, domainOfSeat)})
	}
	out.Notes = append(out.Notes, fmt.Sprintf("side sessions: threads a seat's thread started, directly or through other side sessions, as their heartbeats name the opener, heard in the last %d days; %d listed, %d reach no seat", int(SidesWithin/(24*time.Hour)), len(placed), unplaced))
	return placed, unplacedBy
}

// displayOf picks the name a page shows: the roster's display name, the
// thread's title, the roster's name, the seat id, the first one written.
func displayOf(roster, thread, name, seat string) (string, string) {
	switch {
	case strings.TrimSpace(roster) != "":
		return strings.TrimSpace(roster), "roster"
	case strings.TrimSpace(thread) != "":
		return strings.TrimSpace(thread), "thread"
	case strings.TrimSpace(name) != "":
		return strings.TrimSpace(name), "name"
	}
	return seat, "seat"
}

// standingOf is department for a standing kind of seat and task for one that
// ends with its job.
func standingOf(kind string) string {
	switch kind {
	case "temporary", "side":
		return "task"
	}
	return "department"
}

// inputWait is how long one build waits for a lent input that may wait on
// another domain's cold build.
const inputWait = 5 * time.Second

func (s *Scanner) inputWait() time.Duration {
	if s.InputWait > 0 {
		return s.InputWait
	}
	return inputWait
}

// within runs f and waits for it at most d (or until ctx ends); late says
// it did not answer in time, and its answer, when it comes, is dropped.
func within[T any](ctx context.Context, d time.Duration, f func(context.Context) (T, error)) (v T, err error, late bool) {
	type answer struct {
		v   T
		err error
	}
	got := make(chan answer, 1)
	go func() {
		defer safego.Recover("catalog.workforce.within")
		x, e := f(ctx)
		got <- answer{x, e}
	}()
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case a := <-got:
		return a.v, a.err, false
	case <-t.C:
	case <-ctx.Done():
	}
	return v, nil, true
}
