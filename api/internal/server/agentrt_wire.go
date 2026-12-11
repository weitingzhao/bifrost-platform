package server

import (
	"context"
	"errors"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/runtimedb"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/schemawatch"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actionrecord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/gitread"
	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	lawassembly "github.com/weitingzhao/bifrost-platform/api/internal/law/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
)

// agentRuntime is the agent runtime as this process runs it.
type agentRuntime struct {
	api  *agentrtAPI
	stop func()
	// env is AGENTRT_ENV: whose runtime this platform runs.
	env string
	// schema is what the platform last read of the database's agentrt
	// schema (TD-411, agentrt/schemawatch); nil without AGENTRT_DSN.
	schema *schemawatch.Watch
	// evidenceCI is the ledger answering "did CI pass" (evidence_gate.go);
	// nil in a process with no delivery service: then CI is not read.
	evidenceCI deliveryassembly.DeliveryCIReader
	// late is the runtime's database as it connects: its routes are ready
	// once it is (/health says agentrt_ready); nil without AGENTRT_DSN.
	late *runtimedb.Late
	// fullCI is the controller's daily full CI once the workers process
	// has wired it (verification/assembly), for the gauge /metrics serves; nil in a
	// process that runs no controller, or where the loop is off.
	fullCI atomic.Pointer[verificationassembly.FullCIFullCI]
}

// stepRead is one commit's release-step read in flight; done closes when
// it ends, err set before.
type stepRead struct {
	done chan struct{}
	err  error
	at   time.Time
}

// A failed release-step read is kept this long before the commit is read
// again, and at most releaseStepInFlight reads run at once. 事故 2026-12-05:
// every ledger read restarted every failed read, about 5000 Gitea
// single-commit reads a minute from STG and PROD, Gitea timed out and the
// lineage lost its release records.
// A read waits for its slot up to releaseStepQueue and then has
// releaseStepRead for Gitea: the wait does not eat the read's time. PROD
// 2026-12-06 21:29 CT: after a release about 700 governance commits queued
// behind 4 slots under one 30 s bound, 309 failed "context deadline
// exceeded" while waiting, were kept failed 3 minutes, and each page read a
// different few: line counts moved by one and items_unread between 10 and
// 12 (10-cockpit/S21), and 10-cockpit/I44 read "on STG, not on PROD".
const (
	releaseStepRetry    = 3 * time.Minute
	releaseStepInFlight = 4
	releaseStepQueue    = 10 * time.Minute
	releaseStepRead     = 30 * time.Second
)

// errLineageBuilding is what the ledger reads while the commit lineage has
// no build yet (a new process): its items read commits not read yet.
var errLineageBuilding = errors.New("the commit lineage is still being built after a restart")

// lineageWarmWindows are the lineage windows built at start, in this order.
// A window read on a page is listed here, or its first read after a start
// waits a cold build (TestLineageWarmCoversConsoleWindow).
var lineageWarmWindows = []int{90, 14, 2}

// wireAgentRuntime connects the agent runtime (design v5 §5.2) when
// AGENTRT_DSN is set (a libpq connection string without the password; the
// password comes from AGENTRT_DB_PASSWORD, which the Deployment fills from
// the Secret agentrt-db-runtime): a pool, refused unless it is the runtime role of
// AGENTRT_ENV on that environment's database; the routes; and in the workers
// process the controller loops. Without it the routes answer 503 and nothing
// runs, so the code ships before the database is wired into the Deployment.
//
// The controller reads approvals, questions, CI verdicts and deployments from the
// platform's own stores (agentRuntimeSources); a record it cannot read leaves
// the rule atoms on it unknown, so nothing is judged done on facts it cannot
// see.
func (s *Server) wireAgentRuntime(role config.Role) {
	rt := &agentRuntime{api: &agentrtAPI{Logf: func(format string, args ...any) {
		slog.Warn("agentrt", "detail", fmt.Sprintf(format, args...))
	}, Ask: s.questionRuntime.Ask(), Anchor: deliveryassembly.PolicyRuleAnchors(),
		DiskFloor: deliveryassembly.ViewDiskFloorFromEnv(), MailWake: s.mailWake}, env: strings.TrimSpace(os.Getenv("AGENTRT_ENV"))}
	s.agentRuntime = rt
	// The memory store's view of the roster (LAW-18 六): the ownership
	// table's domains and each seated thread's domains, from the map's last
	// kept read; a seat that ended seats no one.
	// The reporting lines mail to team:<seat> and up follows: the map's
	// workforce reports_to, read from the roster alone (nothing lent).
	lines := &coordassembly.CoordReportingLines{Read: func(ctx context.Context) map[string]string {
		out := map[string]string{}
		for _, d := range s.catalogScanner().Workforce(ctx, catalog.WorkforceInputs{}).Domains {
			for _, m := range d.Members {
				if m.ReportsTo != "" {
					out[m.Seat] = m.ReportsTo
				}
			}
		}
		return out
	}}
	// The roster's history, for the seats' successions: Gitea's API and the
	// map's reading of one version of the roster.
	s.seatSucc.Parse = catalog.RosterThreads
	if s.delivery != nil {
		s.unitTreesOf()
		s.seatSucc.Get = s.unitTrees.Get
	}
	rt.api.Roster = func() coordassembly.CoordRoster {
		doc := s.catalogScanner().Seats()
		ro := coordassembly.CoordRoster{Domains: map[string]bool{}, Seats: map[string][]string{}, Addresses: map[string]string{},
			SeatIDs: map[string]string{}, SeatTitles: map[string]string{}, ThreadSeats: map[string][]string{}, ReportsTo: lines.Get()}
		for id := range doc.Domains {
			ro.Domains[id] = true
		}
		for _, st := range doc.Seats {
			if st.Thread != "" && st.Domain != "" && st.Ended == "" {
				ro.Seats[st.Thread] = append(append(ro.Seats[st.Thread], st.Domain), st.AlsoDomains...)
			}
			// Mail to roster:<seat>: the thread the map gives it (a liaison's when no one sits it).
			if st.Ended == "" {
				ro.SeatIDs[st.Seat] = st.Seat
				if st.Title != "" {
					ro.SeatTitles[st.Seat] = st.Title
				}
				if st.Name != "" {
					ro.SeatIDs[st.Name] = st.Seat
				}
			}
			if st.Thread != "" && st.Ended == "" {
				ro.ThreadSeats[st.Thread] = append(ro.ThreadSeats[st.Thread], st.Seat)
				ro.Addresses[st.Seat] = st.Thread
				if st.Name != "" {
					ro.Addresses[st.Name] = st.Thread
				}
			}
		}
		ro.Known = len(ro.Domains) > 0 && len(ro.Seats) > 0
		// Mail and tasks follow a seat to its new session: the successions
		// read from the roster's history on Gitea (coord.SuccessionReader).
		seatNow, sitting := doc.SittingNow()
		ro.Successors = s.seatSucc.Successors(coordassembly.CoordRosterRef{Repo: doc.Repo, Commit: doc.Commit, Path: doc.Path, Now: seatNow, Sitting: sitting})
		ro.DeskOwners, ro.LineMates = map[string]string{}, coordassembly.CoordLineMates{}
		for _, st := range doc.Seats {
			// A line's threads, as the ledger's writers (ledger.WritableLines):
			// who sits a seat, and a temporary visit for the seat it works for.
			if st.Thread != "" && st.Ended == "" && st.Via != "liaison" {
				ro.LineMates[st.Thread] = append(ro.LineMates[st.Thread], st.Seat)
				if st.Kind == "temporary" && st.WorksFor != "" {
					ro.LineMates[st.Thread] = append(ro.LineMates[st.Thread], st.WorksFor)
				}
			}
			if st.Harness == "script" && st.Ended == "" && st.Thread != "" && ro.Addresses[st.WorksFor] != "" {
				ro.DeskOwners[st.Thread] = ro.Addresses[st.WorksFor]
			}
		}
		return ro
	}
	// The stall and team watches' inputs (coord.ActivityOf, coord.LinesOpenOf):
	// a thread's signs of life are its mailbox, its heartbeats and its
	// commits of the last 14 days (not waited for: in a new process they are
	// unread while the lineage builds. Waited for, 3 seconds each time a read
	// asked, they took a new pod's first team-idle past its caller's 10
	// seconds, 2026-12-09); a
	// team is the thread list's side sessions; an opener's ledger is the
	// open items of the seats it sits.
	rt.api.Activity = coordassembly.CoordActivityOf(func(ctx context.Context, threads []string) (map[string]time.Time, error) {
		return coordassembly.CoordMailSigns(ctx, rt.api.DB, threads)
	}, func(ctx context.Context) (map[string]time.Time, error) {
		if s.agentThreads == nil {
			return nil, errors.New("the thread list is not wired")
		}
		return s.agentThreads.LastBeats(ctx)
	}, func(ctx context.Context) (map[string]time.Time, bool) {
		if s.lineage == nil {
			return nil, false
		}
		cs, ok := s.lineage.CachedCommits(14)
		if !ok {
			return nil, false
		}
		last := map[string]time.Time{}
		for _, c := range cs {
			if c.Session != "" && c.At.After(last[c.Session]) {
				last[c.Session] = c.At
			}
		}
		return last, true
	})
	// Who waits on CI: the sessions' commits, from the same build.
	rt.api.Commits = func(ctx context.Context) ([]coordassembly.CoordSessionCommit, bool) {
		if s.lineage == nil {
			return nil, false
		}
		cs, ok := s.lineage.CachedCommits(14)
		if !ok {
			return nil, false
		}
		out := make([]coordassembly.CoordSessionCommit, 0, len(cs))
		for _, c := range cs {
			if c.Session != "" {
				out = append(out, coordassembly.CoordSessionCommit{Session: c.Session, SHA: c.SHA})
			}
		}
		return out, true
	}
	rt.api.Sides = func(ctx context.Context, since time.Time) ([]coordassembly.CoordSide, bool) {
		if s.agentThreads == nil {
			return nil, false
		}
		sp, err := s.agentThreads.Spawned(ctx, since)
		if err != nil {
			return nil, false
		}
		out := make([]coordassembly.CoordSide, 0, len(sp))
		for _, x := range sp {
			out = append(out, coordassembly.CoordSide{Thread: x.Sidebar, OpenedBy: x.SpawnedFrom, LastBeat: x.LastBeat})
		}
		return out, true
	}
	rt.api.LinesOpen = coordassembly.CoordLinesOpenOf(func() map[string][]string {
		out := map[string][]string{}
		for _, st := range s.catalogScanner().Seats().Seats {
			if st.Ended == "" && st.Via != "liaison" && st.Thread != "" && st.Seat != "" {
				out[st.Thread] = append(out[st.Thread], st.Seat)
			}
		}
		return out
	}, func(ctx context.Context, lines []string) (map[string]coordassembly.CoordLineOpen, error) {
		ds, err := ownerassembly.LedgerRoutes{Host: host{rt.api}, Evidence: rt.api.LedgerEvidence}.Doings(ctx, lines)
		if err != nil {
			return nil, err
		}
		out := map[string]coordassembly.CoordLineOpen{}
		for line, d := range ds {
			if d != nil {
				out[line] = coordassembly.CoordLineOpen{Line: line, Open: d.Open, Newest: d.ID + " " + d.Title}
			}
		}
		return out, nil
	})
	// The lines' ledgers: a writer sits the seats the roster gives its thread,
	// and those of the senders of the open tasks it carries out (an unread
	// task mailbox only narrows the write to the roster's lines); an item's
	// state reads the lineage's commits and the audit's conclusions.
	rt.api.LedgerSeats = func(actorID string) []string {
		var rows []ownerassembly.LedgerRosterSeat
		for _, st := range s.catalogScanner().Seats().Seats {
			rows = append(rows, ownerassembly.LedgerRosterSeat{Seat: st.Seat, Thread: st.Thread, Kind: st.Kind, WorksFor: st.WorksFor, Ended: st.Ended})
		}
		var senders []string
		if db := rt.api.DB; db != nil && strings.HasPrefix(actorID, "thread:") {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			got, err := coordassembly.CoordOpenTasksExecutedBy(ctx, db, actorID, time.Now())
			cancel()
			if err != nil {
				slog.Warn("ledger: open tasks of the writer not read", "actor", actorID, "err", err)
			}
			senders = got
		}
		return ownerassembly.LedgerWritableLines(rows, actorID, senders)
	}
	// A line owns the debts of its seat's domains (the roster's domain_id and
	// also_domain_ids). The debt file's copy is the map's (catalog-index class
	// tech-debt); until the map has read it, the reads say not measured.
	rt.api.LedgerDebt.Source = func(context.Context) (ownerassembly.LedgerDebtSource, bool, error) {
		raw, commit, at, ok := s.catalogScanner().TechDebt()
		if !ok {
			return ownerassembly.LedgerDebtSource{}, false, nil
		}
		src := ownerassembly.LedgerDebtSource{Text: raw, Repo: "bifrost-trade-infra", Path: "agent-config/TECH_DEBT.md", Commit: commit, At: at}
		if ages, head, ok := s.catalogScanner().TechDebtAges(); ok {
			src.Ages, src.AgesHead = map[string]ownerassembly.LedgerDebtAge{}, head
			for id, a := range ages {
				src.Ages[id] = ownerassembly.LedgerDebtAge{Commit: a.Commit, At: a.At}
			}
		}
		return src, true, nil
	}
	rt.api.LedgerDebt.Domains = func() map[string][]string {
		out := map[string][]string{}
		for _, st := range s.catalogScanner().Seats().Seats {
			if st.Ended != "" {
				continue
			}
			if st.Domain != "" {
				out[st.Seat] = append(out[st.Seat], st.Domain)
			}
			out[st.Seat] = append(out[st.Seat], st.AlsoDomains...)
		}
		return out
	}
	var releaseSteps, releaseStepReads, releaseStepFailed sync.Map
	releaseStepSlots := make(chan struct{}, releaseStepInFlight)
	var reach *ownerassembly.LedgerGitopsReach
	if argo := s.deliveryA.ArgoApps(); s.delivery != nil && argo != nil {
		apps := func(ctx context.Context) []ownerassembly.LedgerSyncedApp {
			var out []ownerassembly.LedgerSyncedApp
			for _, a := range argo(ctx) {
				out = append(out, ownerassembly.LedgerSyncedApp{Prod: a.Prod, AutomatedSync: a.AutomatedSync, SourceRepo: a.SourceRepo, SourcePath: a.SourcePath, Revision: a.Revision})
			}
			return out
		}
		reach = ownerassembly.LedgerNewGitopsReach(apps, s.delivery.PolicyFacts().PathCommits, s.delivery.IsAncestor)
		reach.Files(s.delivery.PolicyFacts().FileAt)
		// What PROD runs of research and the plugins, as delivery's released
		// read answers it (5-approvals/I13; delivery's choice a,
		// m_01M94XJTJCNMCERGYZN4PHZ51A): a row with a reason, or none, is
		// not known.
		reach.Running(func(ctx context.Context, repo string) (ownerassembly.LedgerProdRunning, error) {
			world := s.headWorldOf()
			if world == nil {
				return ownerassembly.LedgerProdRunning{}, errors.New("delivery is not connected")
			}
			rows, err := deliveryassembly.HeadRunningNow(ctx, world, deliveryassembly.HeadRecordsOf(s.releases), repo)
			if err != nil {
				return ownerassembly.LedgerProdRunning{}, err
			}
			for _, r := range rows {
				if r.Environment != "prod" || r.Reason != "" || r.Commits[repo] == "" {
					continue
				}
				// Since is zero for a row read from the workload's image; the
				// read's own time is not when PROD began to run it.
				return ownerassembly.LedgerProdRunning{Commit: r.Commits[repo], At: r.Since, Known: true}, nil
			}
			return ownerassembly.LedgerProdRunning{}, nil
		})
	}
	// Every commit the lineage keeps (an item may name one made without its
	// trailer), with its first PROD release and, for a manifest that takes
	// effect by apply_manifest, the direct apply of its plan that succeeded
	// (apply run apply-plan-<sha8>-…; the action record), before the gitops
	// reach; with the apply runs the reach reads.
	raw := func(ctx context.Context) ([]ownerassembly.LedgerCommit, []ownerassembly.LedgerManifestApply, error) {
		if s.lineage == nil {
			return nil, nil, nil
		}
		applied := map[string]actionrecord.Record{}
		var applies []ownerassembly.LedgerManifestApply
		if db := s.recordDB(); db != nil {
			recs, _, err := actionrecord.List(ctx, db, actionrecord.Filter{Action: "apply_manifest", Since: time.Now().AddDate(0, 0, -90), Limit: 1000})
			if err != nil {
				// Without the applies every applied manifest would read
				// "not on PROD": the page reads them not read instead.
				return nil, nil, fmt.Errorf("the apply records were not read: %w", err)
			}
			for _, r := range recs {
				run, ok := strings.CutPrefix(r.CheckResult, "apply run apply-plan-")
				run, okEnd := strings.CutSuffix(run, " succeeded")
				parts := strings.Split(run, "-")
				sha := parts[0]
				if ok && okEnd && r.Outcome == actionrecord.OutcomeDone && len(sha) >= 7 {
					if prev, seen := applied[sha]; !seen || r.At.Before(prev.At) {
						applied[sha] = r
					}
					// apply-plan-<sha8>-<plan unix>-<apply unix>; the target
					// is "<path> · <n> objects".
					a := ownerassembly.LedgerManifestApply{Rev: sha, At: r.At, Run: "apply-plan-" + run}
					a.Path, _, _ = strings.Cut(r.Target, " · ")
					a.PlanAt = r.At
					if len(parts) >= 2 {
						if sec, err := strconv.ParseInt(parts[1], 10, 64); err == nil {
							a.PlanAt = time.Unix(sec, 0).UTC()
						}
					}
					applies = append(applies, a)
				}
			}
		}
		kept, built := s.lineage.CachedCommits(90)
		if !built {
			return nil, nil, errLineageBuilding
		}
		// A build that missed a repository's main or every release record
		// would count those items undelivered: the page reads them not
		// read instead (lineage.Handler.Unread).
		if why := s.lineage.Unread(90); why != "" {
			return nil, nil, fmt.Errorf("the commit lineage was not read whole: %s", why)
		}
		// A repository with no STG release among the kept commits reaches
		// STG without a release record (engine, infra manifests): its
		// commits' STG is not read (ledger.Stages.STGUnread).
		stgRead := map[string]bool{}
		for _, c := range kept {
			for _, reach := range c.Reached {
				if reach.Env == "stg" {
					stgRead[c.Repo] = true
				}
			}
		}
		var out []ownerassembly.LedgerCommit
		for _, c := range kept {
			lc := ownerassembly.LedgerCommit{Repo: c.Repo, SHA: c.SHA, At: c.At, Work: c.Work, Landed: c.Landed, ChangeID: c.ChangeID, LandedSHA: c.LandedSHA, Subject: c.Subject, Session: c.Session, MainUnread: c.MainUnread, StgUnread: !stgRead[c.Repo]}
			for _, reach := range c.Reached {
				if reach.Env == "prod" && (lc.ProdAt.IsZero() || reach.At.Before(lc.ProdAt)) {
					lc.ProdAt = reach.At
				}
				if reach.Env == "stg" && (lc.StgAt.IsZero() || reach.At.Before(lc.StgAt)) {
					lc.StgAt = reach.At
				}
			}
			for sha, r := range applied {
				if c.Landed && strings.HasPrefix(c.SHA, sha) {
					lc.AppliedAt, lc.ApplyRun = r.At, strings.TrimSuffix(strings.TrimPrefix(r.CheckResult, "apply run "), " succeeded")
				}
			}
			out = append(out, lc)
		}
		return out, applies, nil
	}
	// The roster's seats, and every seat's last status, read once per ledger
	// page (ledger PageMemo): each read of the roster decodes all its cards,
	// and a page asks once per item and per line.
	pageSeats := func(ctx context.Context) []catalog.Seat {
		v, paged, _ := ownerassembly.LedgerPageMemo(ctx, "seats", func() (any, error) { return s.catalogScanner().Seats().Seats, nil })
		if !paged {
			return s.catalogScanner().Seats().Seats
		}
		return v.([]catalog.Seat)
	}
	lineThread := func(ctx context.Context, line string) string {
		th := ""
		for _, st := range pageSeats(ctx) {
			if st.Seat == line && st.Thread != "" && st.Ended == "" {
				th = st.Thread
			}
		}
		return th
	}
	conclusions := &ownerassembly.PlanConclusionCache{}
	rt.api.LedgerEvidence = ownerassembly.LedgerEvidence{
		// The task letters to or from the line's thread that name a Work id
		// (request_work writes it as a context entry "work: <id>").
		Tasks: func(ctx context.Context, line string) ([]ownerassembly.LedgerTaskLetter, error) {
			db, th := rt.api.DB, lineThread(ctx, line)
			if db == nil || th == "" {
				return nil, nil
			}
			ro := rt.api.Roster()
			tasks, err := coordassembly.CoordReadTasks(ctx, db, th, false, time.Now(), ro.Successors, ro.LineMates)
			if err != nil {
				return nil, err
			}
			var out []ownerassembly.LedgerTaskLetter
			for _, t := range tasks {
				for _, c := range t.Spec.Context {
					if k, work, ok := strings.Cut(c, ":"); ok && strings.EqualFold(strings.TrimSpace(k), "work") {
						out = append(out, ownerassembly.LedgerTaskLetter{ID: t.ID, From: t.From, To: t.To, Work: strings.TrimSpace(work),
							At: t.At, ReadAt: t.ReadAt, DeliveredAt: t.DeliveredAt, Open: t.Open(), Judged: t.Verdict != "", Own: ro.Successors.Same(t.To, th)})
						break
					}
				}
			}
			return out, nil
		},
		Raw:   raw,
		Reach: func() *ownerassembly.LedgerGitopsReach { return reach },
		Commits: func(ctx context.Context) ([]ownerassembly.LedgerCommit, error) {
			out, applies, err := raw(ctx)
			if err != nil {
				return nil, err
			}
			// Engine commits and infra manifests reach PROD without a
			// release record (ledger.GitopsReach).
			reach.ApplyWith(ctx, out, applies)
			return out, nil
		},
		// Whether a commit takes effect by a release, from the paths it
		// changes (Gitea's single-commit read). A commit's paths never change,
		// so a settled answer is kept; a failed read is asked again after
		// releaseStepRetry, and at most releaseStepInFlight run at once.
		ReleaseStep: func(ctx context.Context, repo, sha string) (string, error) {
			if s.delivery == nil {
				return "", errors.New("delivery is not wired")
			}
			key := repo + "@" + sha
			if v, ok := releaseSteps.Load(key); ok {
				return v.(string), nil
			}
			if v, ok := releaseStepFailed.Load(key); ok {
				if f := v.(*stepRead); time.Since(f.at) < releaseStepRetry {
					return "", f.err
				}
				releaseStepFailed.Delete(key)
			}
			// The read goes on without the page (its own bound) and fills
			// the cache; the page waits only as long as its context allows
			// (the ledger's page budget). One read per commit at a time.
			// PROD 2026-12-05: the first read of a line after a release made
			// one Gitea call per governance commit in turn, 16 s.
			f := &stepRead{done: make(chan struct{})}
			if got, loaded := releaseStepReads.LoadOrStore(key, f); loaded {
				f = got.(*stepRead)
			} else {
				safego.Go("ledger-release-step", func() {
					defer releaseStepReads.Delete(key)
					defer close(f.done)
					defer func() {
						if f.err != nil {
							f.at = time.Now()
							releaseStepFailed.Store(key, f)
						}
					}()
					qctx, qcancel := context.WithTimeout(context.Background(), releaseStepQueue)
					defer qcancel()
					select {
					case releaseStepSlots <- struct{}{}:
						defer func() { <-releaseStepSlots }()
					case <-qctx.Done():
						f.err = qctx.Err()
						return
					}
					rctx, cancel := context.WithTimeout(context.Background(), releaseStepRead)
					defer cancel()
					files, truncated, found, err := s.delivery.PolicyFacts().CommitFiles(rctx, repo, sha)
					switch {
					case err != nil:
						f.err = err
					case !found:
						f.err = errors.New("commit not found")
					default:
						step, ok := ownerassembly.LedgerReleaseStepOf(repo, files, truncated)
						if !ok {
							f.err = errors.New("its paths do not settle it")
							return
						}
						if step == ownerassembly.LedgerStepRelease {
							same, err := ownerassembly.LedgerSameManifests(rctx, s.delivery.PolicyFacts(), repo, sha, ownerassembly.LedgerManifestsToCompare(repo, files, truncated))
							if err != nil {
								f.err = err
								return
							}
							if same {
								step = ownerassembly.LedgerStepNone
							}
						}
						releaseSteps.Store(key, step)
					}
				})
			}
			select {
			case <-f.done:
				if f.err != nil {
					return "", f.err
				}
				v, _ := releaseSteps.Load(key)
				step, _ := v.(string)
				return step, nil
			case <-ctx.Done():
				return "", ctx.Err()
			}
		},
		// The card or question an item waits on, from their own records: an
		// approval is open while pending, a question while open.
		Request: func(ctx context.Context, kind, ref string) (ownerassembly.LedgerRequestState, bool, error) {
			switch kind {
			case "approval":
				if s.approvals == nil {
					return ownerassembly.LedgerRequestState{}, false, errors.New("approvals not wired")
				}
				a, ok, err := s.approvals.Lookup(ref)
				if err != nil || !ok {
					return ownerassembly.LedgerRequestState{}, false, err
				}
				at := a.DecidedAt
				if at.IsZero() {
					at = a.CreatedAt
				}
				return ownerassembly.LedgerRequestState{Number: a.Number, Status: a.Status, Open: a.Status == "pending", At: at}, true, nil
			case "question":
				if s.questionRuntime == nil || s.questionRuntime.Svc == nil {
					return ownerassembly.LedgerRequestState{}, false, errors.New("questions not wired")
				}
				q, ok, err := s.questionRuntime.Svc.Lookup(ref)
				if err != nil || !ok {
					return ownerassembly.LedgerRequestState{}, false, err
				}
				return ownerassembly.LedgerRequestState{Number: q.Number, Status: q.Status, Open: q.Status == "open"}, true, nil
			}
			return ownerassembly.LedgerRequestState{}, false, nil
		},
		// A line's liveness from the platform's own records: its thread's
		// last commit (the lineage), last read of its mailbox, last status.
		Live: func(ctx context.Context, line string) (ownerassembly.LedgerLiveness, error) {
			var l ownerassembly.LedgerLiveness
			l.Thread = lineThread(ctx, line)
			if l.Thread == "" {
				return l, nil
			}
			if s.lineage != nil {
				session := strings.TrimPrefix(l.Thread, "thread:")
				kept, _ := s.lineage.CachedCommits(90) // the window Commits reads: one build, not two
				for _, c := range kept {
					if c.Session == session && (l.LastCommitAt == nil || c.At.After(*l.LastCommitAt)) {
						at := c.At
						l.LastCommitAt = &at
					}
				}
			}
			db := rt.api.DB
			if db == nil {
				return l, nil
			}
			now := time.Now()
			// A page with many lines reads every mailbox in one query: a
			// mailbox's read times have no index, so each is a scan of the
			// letters.
			mails, paged, err := ownerassembly.LedgerPageMemo(ctx, "mail", func() (any, error) { return coordassembly.CoordReadAllMail(ctx, db) })
			if paged && err == nil {
				mail := mails.(map[string]coordassembly.CoordRecipientMail)[l.Thread]
				l.Unread, l.LastMailReadAt = mail.Unread, mail.LastReadAt
			} else if !paged {
				if mail, err := coordassembly.CoordReadRecipientMail(ctx, db, l.Thread, "", now); err == nil {
					l.Unread, l.LastMailReadAt = mail.Unread, mail.LastReadAt
				}
			}
			statuses := func() (any, error) {
				sts, err := coordassembly.CoordSeatStatuses(ctx, db, now.AddDate(0, 0, -30))
				last := map[string]time.Time{}
				for _, st := range sts { // one per seat, its latest
					last[st.Seat] = st.At
				}
				return last, err
			}
			v, paged, err := ownerassembly.LedgerPageMemo(ctx, "statuses", statuses)
			if !paged {
				v, err = statuses()
			}
			if at, ok := v.(map[string]time.Time)[l.Thread]; err == nil && ok {
				l.LastStatusAt = &at
			}
			return l, nil
		},
		Reading: func(ctx context.Context, r ownerassembly.LedgerReadingRef) (float64, bool, error) {
			if r.Source == "evaluation" {
				if s.evalLatest == nil {
					return 0, false, nil
				}
				return s.evalLatest(ctx, r.Name, r.Labels)
			}
			if s.approvals == nil {
				return 0, false, nil
			}
			return ownerassembly.LedgerApprovalsReading(s.approvals.Observations, ownerassembly.PlanBriefZone)(ctx, r)
		},
		ReadingBefore: func(ctx context.Context, r ownerassembly.LedgerReadingRef) (time.Time, *ownerassembly.LedgerReadingPoint, error) {
			if r.Source == "evaluation" {
				loc, err := time.LoadLocation(ownerassembly.PlanBriefZone)
				if err != nil {
					return time.Time{}, nil, err
				}
				at, before := ownerassembly.LedgerDayEnds(time.Now(), loc)
				if s.evalBefore == nil {
					return at, nil, nil
				}
				v, ok, err := s.evalBefore(ctx, r.Name, r.Labels)
				if err != nil || !ok {
					return at, nil, err
				}
				return at, &ownerassembly.LedgerReadingPoint{Value: v, At: before}, nil
			}
			if s.approvals == nil {
				return time.Time{}, nil, nil
			}
			return ownerassembly.LedgerApprovalsReadingBefore(s.approvals.Observations, ownerassembly.PlanBriefZone)(ctx, r)
		},
		Audit: func(ctx context.Context, item string) (ownerassembly.LedgerVerdict, bool, error) {
			db := rt.api.DB
			if db == nil {
				return ownerassembly.LedgerVerdict{}, false, nil
			}
			// The audit line's own items are concluded by the plan line's
			// seats (no line judges itself); every other line's by the audit.
			line, _, _ := strings.Cut(item, "/")
			seats := pageSeats(ctx)
			judge := ""
			for _, st := range seats {
				if st.Seat == line && st.Domain == ownerassembly.PlanAuditDomain {
					judge = "plan"
				}
			}
			var who []string
			if judge != "" {
				for _, st := range seats {
					if st.Thread != "" && st.Ended == "" && (st.Domain == judge || slices.Contains(st.AlsoDomains, judge)) {
						who = append(who, st.Thread)
					}
				}
			}
			// A page reads every conclusion once, per judge, and looks the
			// item up (ledger PageMemo); a read outside a page asks per item.
			if v, paged, err := ownerassembly.LedgerPageMemo(ctx, "audit:"+judge, func() (any, error) {
				if judge == "" {
					return conclusions.Newest(ctx, db, "ledger_item")
				}
				return conclusions.NewestBy(ctx, db, "ledger_item", who)
			}); paged {
				if err != nil {
					return ownerassembly.LedgerVerdict{}, false, err
				}
				c, found := v.(map[string]ownerassembly.PlanConclusion)[item]
				return ownerassembly.LedgerVerdict{Verdict: c.Verdict, At: c.At, Ref: c.Artifact}, found, nil
			}
			if judge == "" {
				c, ok, err := ownerassembly.PlanNewestConclusion(ctx, db, "ledger_item", item)
				return ownerassembly.LedgerVerdict{Verdict: c.Verdict, At: c.At, Ref: c.Artifact}, ok, err
			}
			c, ok, err := ownerassembly.PlanNewestConclusionBy(ctx, db, "ledger_item", item, who)
			return ownerassembly.LedgerVerdict{Verdict: c.Verdict, At: c.At, Ref: c.Artifact}, ok, err
		},
	}
	// A new process starts with an empty lineage cache, kept per window. Build
	// the windows that are read in the background at start, one after another
	// so a start reads the repositories once at a time: 90 days (the ledger
	// and liveness; until built they read commits as not read yet,
	// CachedCommits), 14 (the workforce's commit signs) and 2 (the Console's
	// live activity, which waited 16.3 s on a cold build on PROD 12-05).
	if s.lineage != nil && role.RunsAPI() {
		safego.Go("ledger-lineage-warm", func() {
			for _, days := range lineageWarmWindows {
				s.lineage.Commits(days)
			}
		})
	}
	rt.evidenceCI = s.wireEvidenceGate()
	if s.releases != nil && s.releases.Service() != nil {
		rt.api.ProductionDelivery = func(ctx context.Context) deliveryassembly.ViewDeliveryProduction {
			return deliveryassembly.DeployProductionEvidence(ctx, s.releases.Service())
		}
	}
	if s.delivery != nil {
		s.delivery.ReadConfigurationMainThrough(func(gitea deliveryassembly.DeliveryMainHeadReader) deliveryassembly.DeliveryMainHeadReader {
			return func(ctx context.Context, repo string) (string, error) {
				return s.mainOf("config-boundaries", gitea)(ctx, repo)
			}
		})
		rt.api.ConfigurationBoundaries = s.delivery.ConfigurationBoundaries
		rt.api.CommitReach = func(ctx context.Context, repo, commit string) deliveryassembly.ViewCommitReach {
			return deliveryassembly.HeadCommitReach(ctx, s.headWorldOf(), deliveryassembly.HeadRecordsOf(s.releases), repo, commit, s.delivery.IsAncestor)
		}
	}
	if s.approvals != nil {
		s.approvals.Assessment = s.assessmentReader(ownerassembly.AssessApproval)
	}
	s.wireQuestionAssessments()
	dsn := strings.TrimSpace(os.Getenv("AGENTRT_DSN"))
	if dsn == "" {
		slog.Info("agentrt: AGENTRT_DSN is not set; its routes answer 503")
		return
	}
	rt.schema = &schemawatch.Watch{}
	// The routes answer 503 until the database is connected; the platform
	// keeps connecting in the background, so a refusal at start (a new pod
	// the network policy does not know yet, a database restarting) heals by
	// itself instead of leaving the runtime off until the next restart.
	late := &runtimedb.Late{}
	rt.api.DB, rt.api.Back, rt.late = late, late.Back, late
	s.wireThreadInbox(late)
	if s.approvals != nil {
		s.approvals.OwnerAsleep = func(ctx context.Context) (bool, time.Time) {
			p, err := lawassembly.OwnerPresenceSince(ctx, late, time.Now().Add(-48*time.Hour))
			if err != nil || !p.Asleep || p.Since == nil {
				return false, time.Time{}
			}
			return true, *p.Since
		}
	}
	s.wireWindowNotices(late)
	if s.delivery != nil && role.RunsWorkers() {
		s.delivery.EnableWindowQueueAdvance()
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	env := strings.TrimSpace(os.Getenv("AGENTRT_ENV"))
	// STG's card-auto-answer rule answers the runtime's cards within
	// seconds: there the question store takes them past its quotas (TD-393).
	s.questionRuntime.TakeCardsByRule(env == "stg")
	safego.Go("agentrt-connect", func() {
		defer close(done)
		pool := runtimedb.Connect(ctx, dsn, env)
		if pool == nil {
			return
		}
		// The routes open, and /health says agentrt_ready, with the moment
		// they did already recorded: the API's readers count a host's silence
		// from no earlier (review 528 A1b).
		late.Open(pool, time.Now())
		// The seats the token table names that the platform registers
		// itself (coordassembly.CoordEnsureSeats): the coordinator's proposer seat.
		if seats, err := coordassembly.CoordEnsureSeats(ctx, pool, s.auth.Seats()); err != nil {
			slog.Error("agentrt: a configured seat could not be registered", "err", err)
		} else if len(seats) > 0 {
			slog.Info("agentrt: seats registered", "seats", seats)
		}
		// Both processes say whether the database has this binary's
		// migrations (TD-411), in their health and their log.
		rt.schema.Announce = schemawatch.AnnounceMigrations(pool)
		safego.Go("agentrt-schema", func() { rt.schema.Run(ctx, pool) })
		if s.releases != nil {
			deliveryassembly.BindReleaseTable(s.releases.Service(), pool)
		}
		// The approval cards and the questions as rows beside their ConfigMaps (TD-602).
		if s.questionRuntime != nil {
			ownerassembly.ApprovalRecordsBind(pool, s.approvals, s.questionRuntime.Svc)
		} else {
			ownerassembly.ApprovalRecordsBind(pool, s.approvals, nil)
		}
		s.startBus(ctx, pool, env, role)
		// The reading atom's sources, in both roles: the API checks a proposed
		// rule with them, the workers' plan loop evaluates with them. The map's
		// kept status (catalog.StatusSource) is the one served; any other
		// source is unknown, so a rule naming it never holds.
		ownerassembly.PlanSetReadings(func(_ context.Context, source string) ([]byte, bool) {
			if source != catalog.StatusSource {
				return nil, false
			}
			raw, err := s.catalogScanner().KeptStatus()
			return raw, err == nil && len(raw) > 0
		})
		// Who the audit is, for the owner_signoff atom (planstore/auditdone.go):
		// the seated threads whose domains include the audit, from the map's
		// last kept read of the roster.
		// A law's own standards are graded by the same audit conclusions
		// (lawstore/lawstandards.go), subject law_standard, in one read.
		lawassembly.SetStandardGrades(func(ctx context.Context, db eventlog.DB, names []string) (map[string]lawassembly.StandardGrade, error) {
			got, err := ownerassembly.PlanLawStandardGrades(ctx, db, names)
			if err != nil {
				return nil, err
			}
			out := make(map[string]lawassembly.StandardGrade, len(got))
			for k, g := range got {
				sg := lawassembly.StandardGrade{Grade: g.Grade, By: g.By, At: g.At, Ref: g.Ref}
				if a := g.Attribution; a != nil {
					sg.Attribution = &lawassembly.StepAttribution{Category: a.Category, Cause: a.Cause, Destination: a.Destination, Version: a.Version, By: a.By, At: a.At}
				}
				out[k] = sg
			}
			return out, nil
		})
		ownerassembly.PlanSetAuditors(func() []string {
			var out []string
			for _, st := range s.catalogScanner().Seats().Seats {
				if st.Thread == "" || st.Ended != "" {
					continue
				}
				if st.Domain == ownerassembly.PlanAuditDomain || slices.Contains(st.AlsoDomains, ownerassembly.PlanAuditDomain) {
					out = append(out, st.Thread)
				}
			}
			return out
		})
		if !role.RunsWorkers() {
			<-ctx.Done()
			pool.Close()
			return
		}
		// The ledger's verify counts, kept once per Chicago day for the
		// readings ledger_shipped_verifying and ledger_verify_overdue.
		safego.Go("ledger-verify-daily", func() {
			coordassembly.EvalRunLedgerVerifyDaily(ctx, pool, func(ctx context.Context) (map[string]coordassembly.EvalLineVerify, error) {
				a := rt.api
				if a == nil {
					return nil, errors.New("agent runtime not wired")
				}
				lr := ownerassembly.LedgerRoutes{Host: host{a}, Evidence: a.LedgerEvidence}
				rs, err := lr.LineRollups(ctx)
				if err != nil {
					return nil, err
				}
				out := make(map[string]coordassembly.EvalLineVerify, len(rs))
				for l, r := range rs {
					out[l] = coordassembly.EvalLineVerify{ShippedVerifying: r.ItemsShippedVerifying, VerifyOverdue: r.ItemsVerifyOverdue, ItemsDelivered: r.ItemsDelivered}
				}
				// The buffers (5-approvals/I48): a failed read keeps the
				// verify counts and leaves the day's buffers unmeasured.
				bufs, err := lr.Buffers(ctx)
				if err != nil {
					slog.Warn("ledger buffers", "err", err)
					return out, nil
				}
				for _, lb := range bufs.Lines {
					b := &coordassembly.EvalLineBuffer{Overdue: len(lb.Overdue), OverdueBy: lb.OverdueBy}
					for _, it := range lb.Backlog {
						b.Backlog = append(b.Backlog, coordassembly.EvalBacklogItem{ID: it.ID, Class: it.Class, Since: it.Since})
					}
					v := out[lb.Line]
					v.Buffer = b
					out[lb.Line] = v
				}
				return out, nil
			})
		})
		// After each platform PROD release has settled, every line's done
		// counts are kept and compared with the release before; a fall with
		// no rollback letters the CI seat (incident 2026-12-05). A probe only.
		safego.Go("release-drift", func() {
			verificationassembly.PostReleaseRecorder{
				DB: pool,
				Releases: func(ctx context.Context) ([]verificationassembly.PostReleaseRelease, error) {
					recs, err := deliveryassembly.ReleasesReadDeployments(ctx, pool, "platform", "prod")
					if err != nil {
						return nil, err
					}
					out := make([]verificationassembly.PostReleaseRelease, 0, len(recs))
					for _, rec := range recs {
						sha := rec.Repos["bifrost-platform"].SHA
						if sha == "" {
							sha = rec.Revision
						}
						out = append(out, verificationassembly.PostReleaseRelease{Run: rec.Run, SHA: sha, CompletedAt: rec.CompletedAt})
					}
					return out, nil
				},
				Lines: func(ctx context.Context) (map[string]verificationassembly.PostReleaseLineDone, error) {
					a := rt.api
					if a == nil {
						return nil, errors.New("agent runtime not wired")
					}
					rs, written, err := ownerassembly.LedgerRoutes{Host: host{a}, Evidence: a.LedgerEvidence}.LineRollupsWritten(ctx)
					if err != nil {
						return nil, err
					}
					out := make(map[string]verificationassembly.PostReleaseLineDone, len(rs))
					for l, r := range rs {
						out[l] = verificationassembly.PostReleaseLineDone{CommitsDone: r.CommitsDone, ItemsDone: r.ItemsDone, ItemsDelivered: r.ItemsDelivered, Unread: r.ItemsUnread > 0 || r.ItemsCountsUnread > 0, WrittenAt: written[l]}
					}
					return out, nil
				},
				Post: coordassembly.CoordPostConclusionCaused,
				Resolve: func(addr string) string {
					if rt.api == nil {
						return addr
					}
					return coordassembly.CoordReaching(rt.api.Roster)(addr)
				},
			}.Run(ctx)
		})
		src := s.agentRuntimeSources()
		// The letters to a law's citers (lawassembly.NotifyCiters): each thread
		// that sits a domain as its own, as the map last read the roster, by
		// coordination's message path from the controller, never registering or
		// reviving a recipient (as windownotice does).
		src.Register.Notify = lawassembly.CitersNotify{
			Owners: func(domain string) []string {
				if rt.api.Roster == nil {
					return nil
				}
				ro := rt.api.Roster()
				if !ro.Known {
					return nil
				}
				var out []string
				for actorID, ds := range ro.Seats {
					if len(ds) > 0 && ds[0] == domain {
						out = append(out, actorID)
					}
				}
				sort.Strings(out)
				return out
			},
			Post: func(ctx context.Context, tx pgx.Tx, to, body string) error {
				kind, err := actor.ActorKind(ctx, tx, to)
				if errors.Is(err, pgx.ErrNoRows) || err == nil && kind != "thread" {
					return nil
				}
				if err != nil {
					return err
				}
				_, err = coordassembly.CoordPostMessage(ctx, tx, "controller", to, "note", []byte(body))
				return err
			},
		}
		lent := agentRuntimeController(env, pool, src, s.questionRuntime.Unacked())
		s.wireExternalRecords(&lent.Sources)
		// The old landing lane is retired (ISSUE-24): its loops
		// (drill, live claims, cards, grant requests, reconcile, the reading
		// of main for landed results) are not wired any more. Changes reach
		// main through ready/ and the bifrost-land pipeline.
		s.lendController(&lent)
		c := verificationassembly.NewController(lent)
		if run := c.FullCIRun(); run != nil {
			s.fullCIRun = run
		}
		rt.fullCI.Store(c.FullCI())
		wait := c.Start(ctx)
		<-ctx.Done()
		wait()
		pool.Close()
	})
	rt.stop = func() {
		cancel()
		<-done
	}
}

// agentRuntimeController is what the platform-workers' controller
// (verification/assembly.NewController) is lent. Every environment runs the
// same passes. The facts-and-rules pass runs, after the tuning rule, the
// plan's facts, its decisions, the acknowledging of the answers the runtime
// used (agentrt/questionbridge, the owner domain's), the plan's done
// rules and the changes of law (the laws step), in that order; the plan's
// observations are a loop of their own (agentrt/planloop). The controller's
// own sources are the plan's deployment read and the external records'
// (wireExternalRecords).
//
// The laws step is the law register's pass (lawassembly.Loop.Register:
// OWNER_LAW.md, the purge of repealed laws, the cards into the register).
// The plan tree no longer records the cards as its items (I5 step 1,
// 2026-12-06): the register is the laws' one home (LAW-18).
func agentRuntimeController(env string, db eventlog.DB, src agentrtSources, unacked func(context.Context) ([]ownerassembly.QuestionAnsweredCard, error)) verificationassembly.ControllerLent {
	plans := src.PlanLoopSources
	c := verificationassembly.ControllerLent{DB: db, Sources: verificationassembly.ControllerSources{Deployed: plans.Deployed}, Env: env, Logf: func(format string, args ...any) {
		slog.Warn("agentrt controller", "detail", fmt.Sprintf(format, args...))
	}, Infof: func(format string, args ...any) {
		slog.Info("agentrt controller", "detail", fmt.Sprintf(format, args...))
	}}
	p := &ownerassembly.PlanLoop{DB: db, Sources: plans}
	reg := &lawassembly.Loop{DB: db, Table: src.Register.Table}
	if src.Register.Cards != nil {
		reg.Cards = src.Register.Cards
	}
	a := &ownerassembly.QuestionAcker{DB: db, Unacked: unacked, Ack: plans.Ack, Logf: c.Logf, Infof: c.Infof}
	c.Steps = []verificationassembly.Pass{
		{Name: "facts", Run: passOf(p.Facts)},
		{Name: "plan decisions", Run: passOf(p.PlanDecisions)},
		{Name: "used answers", Run: passOf(a.AckUsedAnswersDue)},
		{Name: "rules", Run: passOf(p.Rules)},
		{Name: "laws", Run: func(ctx context.Context) error {
			_, err := reg.Register(ctx)
			if errors.Is(err, lawassembly.ErrRegisterBehind) {
				return err
			}
			_, nerr := lawassembly.NotifyCiters(ctx, db, src.Register.Notify, time.Now())
			return errors.Join(err, nerr)
		}},
	}
	c.Loops = []verificationassembly.Pass{{Name: "agentrt-plan-observations", Every: ownerassembly.PlanObserveEvery, Run: passOf(p.PlanObservations)}}
	return c
}

// lendController lends the controller the bus's queue of finished runs
// (gate-cluster names each one, startGateCluster) and, where there is a
// cluster, the landing CI for the daily full CI, whose day is the Owner's, in
// the zone of the briefs.
func (s *Server) lendController(l *verificationassembly.ControllerLent) {
	l.PipelineFinished = s.bus.finished.Queue()
	if s.cluster != nil {
		ci := s.landingCI()
		l.CI = &ci
	}
	l.FullCIZone = ownerassembly.PlanBriefZone
}

// passOf is a pass that counts what it did as a step or loop of the
// controller, which keeps only its error.
func passOf(pass func(context.Context) (int, error)) func(context.Context) error {
	return func(ctx context.Context) error {
		_, err := pass(ctx)
		return err
	}
}

// agentRuntimeSources are the server's stores as the plan loop's sources.
// A nil store is passed as a nil reader, never as a typed nil.
func (s *Server) agentRuntimeSources() agentrtSources {
	var (
		ap  approvalReader
		ci  deliveryassembly.DeliveryCIReader
		rel currentDeployment
	)
	if s.approvals != nil {
		ap = s.approvals
	}
	if s.agentRuntime != nil {
		ci = s.agentRuntime.evidenceCI
	}
	if s.releases != nil && s.releases.Service() != nil {
		rel = s.releases.Service()
	}
	src := agentRuntimeSources(ap, s.questionRuntime.Question(), ci, rel)
	src.Ack = s.questionRuntime.Ack()
	src.Plan = s.agentRuntimePlanSources()
	// The law register's seed (lawassembly.TranscribeLaws): OWNER_LAW.md as
	// infra's main holds it on Gitea, read with the delivery service's
	// read-only credential, and the commit it was read at.
	if s.delivery != nil {
		access := gitAccess(s.delivery.GiteaAccess)
		client := &http.Client{Timeout: 10 * time.Second}
		head := gitread.MainHeads(access, client)
		src.Register.Table = func(ctx context.Context) (string, string, bool) {
			const repo, path = "bifrost-trade-infra", "agent-config/OWNER_LAW.md"
			sha, err := head(ctx, repo)
			if err != nil {
				return "", "", false
			}
			acc, err := access(ctx)
			if err != nil {
				return "", "", false
			}
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, acc.Base+"/api/v1/repos/"+url.PathEscape(acc.Org)+"/"+repo+"/raw/"+path+"?ref="+sha, nil)
			if err != nil {
				return "", "", false
			}
			req.SetBasicAuth(acc.User, acc.Pass)
			resp, err := client.Do(req)
			if err != nil {
				return "", "", false
			}
			defer resp.Body.Close()
			raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
			if err != nil || resp.StatusCode != http.StatusOK {
				return "", "", false
			}
			return string(raw), repo + "/" + path + "@" + sha, true
		}
	}
	return src
}

func (s *Server) mountAgentRuntime(r chi.Router) {
	if s.agentRuntime == nil {
		return
	}
	mountAgentrt(r, s.auth, s.agentRuntime.api)
}

func (s *Server) closeAgentRuntime() {
	if s.agentRuntime != nil && s.agentRuntime.stop != nil {
		s.agentRuntime.stop()
	}
}

// agentRuntimeSchema is the health of the agent runtime's schema.
func (s *Server) agentRuntimeSchema() map[string]any {
	if s.agentRuntime == nil {
		return (*schemawatch.Watch)(nil).Health()
	}
	return s.agentRuntime.schema.Health()
}
