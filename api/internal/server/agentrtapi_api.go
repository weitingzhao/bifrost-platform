// Package agentrtapi mounts the agent runtime's routes (/api/v1/agentrt):
// each route's ability, the identity a request writes as, the strict body
// readers, the answers and the mapping of a store's error to a status. The
// handlers are in their domains' packages (2026-11-19): the plan's, its
// import included, in planapi; the coordination's in coordapi; registered
// work in lineageapi; the signed rules in rulesapi (verification); GET
// /delivery in deliveryapi; the artifacts and the event reads in recordsapi
// (foundation). The one handler still here is whoami (identity). What stays
// binds one domain's port to another's code: the release gate's signature
// check for the rules, the rule store for the delivery boundaries
// (boundarysource.go), the lineage's recorder log for the plan import and
// its record checks for the artifacts (host.go). Dispatch claim, lease and
// result-handoff routes have been retired.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	lineageassembly "github.com/weitingzhao/bifrost-platform/api/internal/lineage/assembly"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	stationassembly "github.com/weitingzhao/bifrost-platform/api/internal/station/assembly"
	uiassembly "github.com/weitingzhao/bifrost-platform/api/internal/ui/assembly"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"net/http"
	"net/url"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/recordsapi"
	lawassembly "github.com/weitingzhao/bifrost-platform/api/internal/law/assembly"
)

// agentrtAPI serves the routes. A nil DB means the platform has no agentrt
// database configured: every route answers 503, so the code can be deployed
// before the database is wired.
type agentrtAPI struct {
	ConfigurationBoundaries func(context.Context, string, string, []map[string]any) (map[string]any, error)
	DB                      eventlog.DB
	// ClaimPoll, when set, replaces how often a waiting inbox read re-reads
	// the record (tests).
	ClaimPoll time.Duration
	// MailWake registers a waiter on an address: its channel receives when the
	// bus says mail reached the address; stop removes it. Nil: waiters only
	// re-read the record.
	MailWake func(addr string) (woken <-chan struct{}, stop func())
	// DiskFloor retains the historical disk boundary configuration.
	DiskFloor int64
	Logf      func(format string, args ...any)
	// StateDir is where state files are kept, in place of the platform's data
	// directory (tests).
	StateDir string
	// Ask creates the Owner's decision card for a plan change outside the
	// standing authorization (nil answers such a proposal 503) and for a
	// mission outside the standing envelope (nil leaves it proposed).
	Ask ownerassembly.OwnerCardAsk
	// Anchor is the fingerprint of the Owner's signing key a signed rule must
	// verify against (releasepolicy.OwnerKeyFingerprint); empty refuses every
	// signed rule.
	Anchor string
	// Sessions counts the retained agent sessions by binding for the plan
	// view's coverage.sessions (R5:5.5-12 §3.2); nil, or a failed read,
	// leaves it out and says why in the warnings.
	Sessions func(context.Context) (any, error)
	// ProductionDelivery reads the current PROD release for GET /delivery;
	// nil means not wired, and the PROD stages say so.
	ProductionDelivery func(context.Context) deliveryassembly.ViewDeliveryProduction
	// CommitReach reads, for GET /delivery of a commit no work named, whether
	// main and each environment have it; nil means not wired.
	CommitReach func(ctx context.Context, repo, commit string) deliveryassembly.ViewCommitReach
	// Roster is the memory store's view of the roster (nil: no writer is
	// seated, no domain judged).
	Roster func() coordassembly.CoordRoster
	// Activity is the threads' newest signs of life (stall of an open task).
	Activity coordassembly.CoordActivity
	// Commits are the sessions' recent commits (who waits on CI).
	Commits coordassembly.CoordSessionCommits
	// Sides and LinesOpen feed the team watch's read (GET /team-idle).
	Sides     coordassembly.CoordSides
	LinesOpen coordassembly.CoordLinesOpen
	// LedgerSeats answers the seat ids an actor sits, for the ledgers' writes
	// (nil: no writer sits any line).
	LedgerSeats func(actor string) []string
	// LedgerEvidence is what the ledgers' states are computed from.
	LedgerEvidence ownerassembly.LedgerEvidence
	// LedgerDebt reads the lines' technical debt (zero: not measured).
	LedgerDebt ownerassembly.LedgerDebt
	// Back records when runtime routes became ready. Progress retains this
	// input for compatibility but no longer computes dispatch host presence.
	Back func() time.Time
}

// back is Back, or the zero time.
func (a *agentrtAPI) back() time.Time {
	if a.Back == nil {
		return time.Time{}
	}
	return a.Back()
}

const maxBody = 1 << 20 // an artifact is at most 1 MiB; JSON bodies are smaller

// abilities describe the roles exposed by Mount and whoami. Historical
// ability names remain for compatibility; they do not restore retired routes.
// The assess ability requests advice, not an answer or approval.
var abilities = []struct {
	name  string
	roles []actuation.Role
}{
	{"read", []actuation.Role{actuation.RoleViewer, actuation.RoleReporter, actuation.RoleOperator, actuation.RoleAdmin, actuation.RoleAgentd}},
	{"claim", []actuation.Role{actuation.RoleAgentd}},
	{"propose", []actuation.Role{actuation.RoleReporter, actuation.RoleOperator, actuation.RoleAdmin}},
	{"upload", []actuation.Role{actuation.RoleAgentd, actuation.RoleReporter, actuation.RoleOperator, actuation.RoleAdmin}},
	{"stop", []actuation.Role{actuation.RoleViewer, actuation.RoleReporter, actuation.RoleOperator, actuation.RoleAdmin, actuation.RoleAgentd}},
	{"drain", []actuation.Role{actuation.RoleOperator, actuation.RoleAdmin}},
	{"lift", []actuation.Role{actuation.RoleAdmin}},
	{"measure", []actuation.Role{actuation.RoleAdmin}},
	{"signoff", []actuation.Role{actuation.RoleAdmin}},
	{"assess", []actuation.Role{actuation.RoleAdmin}},
	// transcripts reads what the sessions say (the live session stream): the Owner's.
	{"transcripts", []actuation.Role{actuation.RoleAdmin}},
}

func may(name string) []actuation.Role {
	for _, ab := range abilities {
		if ab.name == name {
			return ab.roles
		}
	}
	panic("agentrtapi: no ability " + name)
}

// mountAgentrt adds the routes under /agentrt of r (r is the /api/v1 router), each
// behind the roles of its ability.
func mountAgentrt(r chi.Router, auth *actuation.AuthService, a *agentrtAPI) {
	gate := func(name string) func(http.Handler) http.Handler { return auth.RequireAny(may(name)...) }
	read, propose, upload := gate("read"), gate("propose"), gate("upload")
	external := propose
	propose = func(next http.Handler) http.Handler { return external(proposersOnly(next)) }
	// Authentication first, so an anonymous write is refused as such even
	// when the database is not configured. Every route's parameters are read
	// as the client meant them (pathParams).
	cfg := func(next http.Handler) http.Handler { return a.configured(pathParams(next)) }
	// The handlers are in their domains' packages (2026-11-19, OWNER_LAW
	// #28); their routes and abilities are here with every other, and so are
	// the bindings of one domain's port to another's code.
	plan := ownerassembly.PlanAPIRoutes{Host: host{a}, WorkSpans: lineageassembly.WorkSpans, RecorderLogs: recorderLogs{}}
	laws := lawassembly.Routes{Host: host{a}, SitsIn: func(actor, domain string) (bool, bool) {
		if a == nil || a.Roster == nil {
			return false, false
		}
		ro := a.Roster()
		if !ro.Known {
			return false, false
		}
		for _, d := range ro.Seats[actor] {
			if d == domain {
				return true, true
			}
		}
		return false, true
	}}
	// The roster is read when a memory route runs: a is nil while the
	// runtime is not wired, and Roster is set after the routes are mounted.
	coordination := coordassembly.CoordAPIRoutes{Host: host{a}, Roster: func() coordassembly.CoordRoster {
		if a == nil || a.Roster == nil {
			return coordassembly.CoordRoster{}
		}
		return a.Roster()
	}, Activity: func(ctx context.Context, threads []string) (map[string]time.Time, bool) {
		if a == nil || a.Activity == nil {
			return nil, false
		}
		return a.Activity(ctx, threads)
	}, Commits: func(ctx context.Context) ([]coordassembly.CoordSessionCommit, bool) {
		if a == nil || a.Commits == nil {
			return nil, false
		}
		return a.Commits(ctx)
	}, Sides: func(ctx context.Context, since time.Time) ([]coordassembly.CoordSide, bool) {
		if a == nil || a.Sides == nil {
			return nil, false
		}
		return a.Sides(ctx, since)
	}, LinesOpen: func(ctx context.Context, threads []string) (map[string][]coordassembly.CoordLineOpen, bool) {
		if a == nil || a.LinesOpen == nil {
			return nil, false
		}
		return a.LinesOpen(ctx, threads)
	}}
	lineage := lineageassembly.APIRoutes{Host: host{a}}
	// The lines' ledgers; their seats and evidence are read when a route runs
	// (a is nil while the runtime is not wired).
	ledgers := ownerassembly.LedgerRoutes{Host: host{a}, Rows: &ownerassembly.LedgerRowsCache{}, Seats: func(actorID string) []string {
		if a == nil || a.LedgerSeats == nil {
			return nil
		}
		return a.LedgerSeats(actorID)
	}}
	ledgers.Debt = ownerassembly.LedgerDebt{
		Source: func(ctx context.Context) (ownerassembly.LedgerDebtSource, bool, error) {
			if a == nil || a.LedgerDebt.Source == nil {
				return ownerassembly.LedgerDebtSource{}, false, errors.New("the debt file is not wired")
			}
			return a.LedgerDebt.Source(ctx)
		},
		Domains: func() map[string][]string {
			if a == nil || a.LedgerDebt.Domains == nil {
				return nil
			}
			return a.LedgerDebt.Domains()
		},
	}
	ledgers.Evidence = ownerassembly.LedgerEvidence{Window: "the lineage's last 90 days", WindowDays: 90,
		Commits: func(ctx context.Context) ([]ownerassembly.LedgerCommit, error) {
			if a == nil || a.LedgerEvidence.Commits == nil {
				return nil, nil
			}
			return a.LedgerEvidence.Commits(ctx)
		},
		Raw: func(ctx context.Context) ([]ownerassembly.LedgerCommit, []ownerassembly.LedgerManifestApply, error) {
			if a == nil || a.LedgerEvidence.Raw == nil {
				return nil, nil, errors.New("the agent runtime is not wired")
			}
			return a.LedgerEvidence.Raw(ctx)
		},
		Reach: func() *ownerassembly.LedgerGitopsReach {
			if a == nil || a.LedgerEvidence.Reach == nil {
				return nil
			}
			return a.LedgerEvidence.Reach()
		},
		Audit: func(ctx context.Context, item string) (ownerassembly.LedgerVerdict, bool, error) {
			if a == nil || a.LedgerEvidence.Audit == nil {
				return ownerassembly.LedgerVerdict{}, false, nil
			}
			return a.LedgerEvidence.Audit(ctx, item)
		},
		Live: func(ctx context.Context, line string) (ownerassembly.LedgerLiveness, error) {
			if a == nil || a.LedgerEvidence.Live == nil {
				return ownerassembly.LedgerLiveness{}, nil
			}
			return a.LedgerEvidence.Live(ctx, line)
		},
		Reading: func(ctx context.Context, r ownerassembly.LedgerReadingRef) (float64, bool, error) {
			if a == nil || a.LedgerEvidence.Reading == nil {
				return 0, false, nil
			}
			return a.LedgerEvidence.Reading(ctx, r)
		},
		ReadingBefore: func(ctx context.Context, r ownerassembly.LedgerReadingRef) (time.Time, *ownerassembly.LedgerReadingPoint, error) {
			if a == nil || a.LedgerEvidence.ReadingBefore == nil {
				return time.Time{}, nil, nil
			}
			return a.LedgerEvidence.ReadingBefore(ctx, r)
		},
		ReleaseStep: func(ctx context.Context, repo, sha string) (string, error) {
			if a == nil || a.LedgerEvidence.ReleaseStep == nil {
				return "", errors.New("the agent runtime is not wired")
			}
			return a.LedgerEvidence.ReleaseStep(ctx, repo, sha)
		},
		Tasks: func(ctx context.Context, line string) ([]ownerassembly.LedgerTaskLetter, error) {
			if a == nil || a.LedgerEvidence.Tasks == nil {
				return nil, nil
			}
			return a.LedgerEvidence.Tasks(ctx, line)
		},
		Request: func(ctx context.Context, kind, ref string) (ownerassembly.LedgerRequestState, bool, error) {
			if a == nil || a.LedgerEvidence.Request == nil {
				return ownerassembly.LedgerRequestState{}, false, errors.New("the agent runtime is not wired")
			}
			return a.LedgerEvidence.Request(ctx, kind, ref)
		}}
	rules := verificationassembly.RulesRoutes{Host: host{a}, Verify: deliveryassembly.PolicyVerifyAnchored}
	delivery := deliveryassembly.APIRoutes{Host: host{a}, Boundaries: boundarySource,
		Reach: func() func(context.Context, string, string) deliveryassembly.ViewCommitReach {
			if a == nil {
				return nil
			}
			return a.CommitReach
		}}
	records := recordsapi.Routes{Host: host{a}, LettersAbout: coordassembly.CoordLettersAbout}
	// The live session stream lives in this process's memory only (saidstream).
	said := coordassembly.NewSaidStream()
	r.Route("/agentrt", func(r chi.Router) {
		r.With(read, cfg).Get("/whoami", a.whoami)
		r.With(read, cfg).Get("/ledger/lines", ledgers.HandleLines)
		r.With(read, cfg).Get("/ledger/lines/{line}", ledgers.HandleLine)
		r.With(read, cfg).Get("/ledger/north-star", ledgers.HandleNorthStar)
		r.With(read, cfg).Get("/ledger/entry", ledgers.HandleEntry)
		r.With(read, cfg).Get("/ledger/debt", ledgers.HandleDebt)
		// Every outside read of one computation of all the lines, to compute them again with another build (5-approvals/I38).
		r.With(read, cfg).Get("/ledger/snapshot", ledgers.HandleSnapshot)
		r.With(propose, cfg).Put("/ledger/entry", ledgers.HandlePut)
		// Items of the writer's line moved to another line, old ids kept resolvable (5-approvals/I43).
		r.With(propose, cfg).Post("/ledger/move", ledgers.HandleMove)
		r.With(upload, cfg).Put("/artifacts/{id}", records.HandlePutArtifact)
		// Each user's widget sizes on the brief (BRIEF-SPEC 5d): read and changed by the user alone.
		sizes := uiassembly.BriefSizesHandlers{DB: func() eventlog.DB { return a.DB }, Who: actorOf}
		r.With(read, cfg).Get("/brief/sizes", sizes.Get)
		r.With(propose, cfg).Put("/brief/sizes", sizes.Put)
		// Each user's own summaries (BRIEF-SPEC 5f): which widgets a summary shows, read and changed by the user alone.
		pages := uiassembly.BriefPagesHandlers{DB: func() eventlog.DB { return a.DB }, Who: actorOf}
		r.With(read, cfg).Get("/brief/pages", pages.Get)
		r.With(propose, cfg).Put("/brief/pages", pages.Put)
		// The hourly check of the widgets against their sources (the CronJob lobby-check, a reporter's token): its last
		// answers. No database: a state file.
		var checks uiassembly.BriefChecksHandlers
		if a != nil {
			checks.Dir = a.StateDir
		}
		r.With(read).Get("/brief/checks", checks.Get)
		r.With(external).Put("/brief/checks", checks.Put)
		// The widgets agents put in, change and take out by a call. No database: a state file.
		widgets := uiassembly.BriefWidgetsHandlers{Dir: checks.Dir, Who: actorOf}
		r.With(read).Get("/brief/widgets", widgets.Get)
		r.With(propose).Post("/brief/widgets", widgets.Post)
		r.With(read, cfg).Get("/artifacts", records.HandleSearchArtifacts)
		r.With(read, cfg).Get("/artifacts/{id}", records.HandleGetArtifact)
		r.With(propose, cfg).Post("/messages", coordination.HandleSendMessage)
		r.With(read, cfg).Get("/messages", coordination.HandleReadMessages)
		r.With(read, cfg).Get("/messages/thread", coordination.HandleThreadMessages)
		r.With(read, cfg).Get("/letters", coordination.HandleLetters)
		r.With(read, cfg).Get("/letters/asks", coordination.HandleLetterAsks)
		// Every mailbox's unread mail, counts only (task m_01M99YTPXRASCJFYA33YVAZWAH).
		r.With(read, cfg).Get("/mailboxes", coordination.HandleMailboxes)
		r.With(read, cfg).Get("/tasks", coordination.HandleTasks)
		// An opener's side sessions and whether they all stopped with its ledger open (task m_01M93A5YYV9SMYG3032KS9NFWQ).
		r.With(read, cfg).Get("/team-idle", coordination.HandleTeamIdle)
		// What a seat's direct reports last reported, summaries only (ledger 8-2-comm-desk/I27).
		r.With(read, cfg).Get("/team", coordination.HandleTeam)
		r.With(propose, cfg).Post("/messages/ack", coordination.HandleAckMessages)
		// The memory store (LAW-18 一、六): agents write their domain's lessons and judgements; every reader reads.
		r.With(propose, cfg).Post("/memories", coordination.HandleWriteMemories)
		r.With(read, cfg).Get("/memories", coordination.HandleReadMemories)
		r.With(read, cfg).Get("/memories/readings", coordination.HandleMemoryReadings)
		// Each machine's count of its memory files without an entry (LAW-18 s4): a reporter's token posts it, like /owner-said.
		r.With(external, cfg).Post("/memories/local-counts", coordination.HandleLocalCounts)
		r.With(external, cfg).Post("/memories/noted-counts", coordination.HandleNotedCounts)
		r.With(read, cfg).Get("/events", records.HandleGetEvents)
		r.With(read, cfg).Get("/plan", plan.HandleGetPlan)
		r.With(read, cfg).Get("/plan-view", plan.HandleGetPlanView)
		r.With(read, cfg).Get("/delivery", delivery.HandleGetDelivery)
		r.With(read, cfg).Get("/plan-pace", plan.HandleGetPlanPace)
		r.With(read, cfg).Get("/laws", laws.HandleGetLaws)
		// A law's text kept by the legislation line, judged by the audit line (LAW-20 三).
		r.With(propose, cfg).Post("/laws/{code}/text", laws.HandlePostLawText)
		r.With(propose, cfg).Post("/laws/{code}/text/{version}/verdict", laws.HandlePostLawTextVerdict)
		r.With(read, cfg).Get("/laws/maintenance", laws.HandleGetLawMaintenance)
		r.With(external, cfg).Post("/laws/citers", laws.HandlePostLawCiters)
		r.With(read, cfg).Get("/laws/citers", laws.HandleGetLawCiters)
		// What the Owner says, posted by the session hook (2026-11-25); read by the legislation and audit lines.
		r.With(external, cfg).Post("/owner-said", laws.HandlePostOwnerSaid)
		r.With(read, cfg).Get("/owner-said", laws.HandleGetOwnerSaid)
		// A find_capability search that found nothing, posted by the platform MCP server (station's directory; #brief services-gaps).
		r.With(external, cfg).Post("/capability-misses", stationassembly.CapMissRoutes{Host: host{a}}.HandlePost)
		// What each session says as it says it (ledger 8-2-comm-desk/I26): a reporter's token posts, like /owner-said;
		// only the Owner reads. No database: these answer while the runtime's database is down.
		r.With(external).Post("/said-stream", said.HandlePost)
		r.With(gate("transcripts")).Get("/said-stream", said.HandleGet)
		// Where the Owner's complaints, pains and needs go (2026-11-25): the legislation line records issues; every reader reads.
		// external, like /owner-said: a reporter's token writes them too (information, versioned, each version names its writer).
		r.With(external, cfg).Post("/owner-issues", laws.HandlePostOwnerIssues)
		r.With(read, cfg).Get("/owner-issues", laws.HandleGetOwnerIssues)
		r.With(read, cfg).Get("/external-work/{id}", lineage.HandleGetExternalWork)
		r.With(external, cfg).Post("/external-work", lineage.HandleRegisterExternalWork)
		r.With(external, cfg).Post("/external-work/{id}/events", lineage.HandlePostExternalEvent)
		r.With(read, cfg).Get("/plan/{id}", plan.HandleGetPlanNode)
		r.With(propose, cfg, plan.Retired).Post("/plan/proposals", plan.HandleProposePlanChange)
		r.With(propose, cfg, plan.Retired).Post("/plan/{id}/notes", plan.HandlePostPlanNote)
		r.With(gate("signoff"), cfg, plan.Retired).Post("/plan/{id}/signoff", plan.HandleSignOffStep)
		r.With(propose, cfg, plan.Retired).Post("/plan/imports", plan.HandleProposePlanImport)
		r.With(gate("stop"), cfg).Post("/controls", coordination.HandleSetControl)
		r.With(gate("lift"), cfg).Delete("/controls/{id}", coordination.HandleLiftControl)
		r.With(read, cfg).Get("/rules", rules.HandleListRules)
		r.With(read, cfg).Get("/rules/{rule_id}", rules.HandleGetRule)
		r.With(read, cfg).Post("/rules/{rule_id}/check", rules.HandleCheckRule)
		r.With(propose, cfg).Post("/rules/{rule_id}/proposals", rules.HandleProposeRule)
		r.With(propose, cfg).Post("/rules/{rule_id}/sign", rules.HandleSignRule)
		r.With(gate("stop"), cfg).Post("/rules/{rule_id}/tighten", rules.HandleTightenRule)
		r.With(read, cfg).Get("/progress", plan.HandleProgress)
		r.With(read, cfg).Get("/seats", coordination.HandleSeatStatuses)
	})
}

// pathParams unescapes a route's parameters when the client escaped the
// path. The router then matches the escaped path (chi reads RawPath), so a
// browser's encodeURIComponent sends sha256%3A…, R2%3A2.1-3 or routing%3Adev
// and the parameter arrives escaped, naming no row: on 2026-10-21 the plan's
// import request read 404 on PROD and Work showed no plan. Only an escaped
// path is unescaped, once, so a parameter read from the decoded path is not
// decoded twice (reviews 281 A1, 285). One not escaped right is a 400. Every
// route of Mount takes it through cfg.
func pathParams(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if rctx := chi.RouteContext(r.Context()); r.URL.RawPath != "" && rctx != nil {
			for i, v := range rctx.URLParams.Values {
				u, err := url.PathUnescape(v)
				if err != nil {
					writeError(w, http.StatusBadRequest, "bad_request", fmt.Sprintf("the %s in the path is not escaped right", rctx.URLParams.Keys[i]))
					return
				}
				rctx.URLParams.Values[i] = u
			}
		}
		next.ServeHTTP(w, r)
	})
}

// agentrtReady is a database that may not be connected yet: the platform keeps
// connecting in the background; a request of a process that just started waits
// for it (runtimedb.AwaitStart), and until it has, the routes answer 503.
type agentrtReady interface {
	Ready() bool
	AwaitStart(context.Context) bool
}

func (a *agentrtAPI) configured(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if a.DB == nil {
			writeError(w, http.StatusServiceUnavailable, "not_configured", "the agent runtime database is not configured")
			return
		}
		if late, ok := a.DB.(agentrtReady); ok && !late.AwaitStart(r.Context()) {
			writeError(w, http.StatusServiceUnavailable, "not_connected", "the agent runtime database is not connected yet; the platform keeps trying")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (a *agentrtAPI) logf(format string, args ...any) {
	if a.Logf != nil {
		a.Logf(format, args...)
	}
}

// fail maps a store error to a status: a lease not held, a reused key, a
// salvage still in grace and a state that does not fit are 409 with a code
// agentd acts on; a proposal that breaks its own rules or a guard of the
// database is 422 with the rule it broke (T32 through the interface); a
// missing row is 404; anything else is 500 and logged.
// wall: assembly.agentrt-write-own law: LAW-10 三 reviewed: 2026-12-02 guards: an agent runtime write for another seat, or a conflicting one revoke: when the runtime routes move into their domains' entries basis: irreversible
func (a *agentrtAPI) fail(w http.ResponseWriter, err error) {
	var pg *pgconn.PgError
	switch {
	case errors.Is(err, actor.ErrNotYours), errors.Is(err, lineageassembly.ErrNotOwnRecord):
		writeError(w, http.StatusForbidden, "not_yours", err.Error())
	case errors.Is(err, ownerassembly.ErrPlanNotOwner):
		writeError(w, http.StatusForbidden, "not_owner", err.Error())
	case errors.Is(err, lineageassembly.ErrIdentityRequired):
		writeError(w, http.StatusBadRequest, "identity_required", err.Error())
	case errors.Is(err, lineageassembly.ErrIdentityMismatch):
		writeError(w, http.StatusConflict, "identity_mismatch", err.Error())
	case errors.Is(err, eventlog.ErrInvalid):
		writeError(w, http.StatusUnprocessableEntity, "invalid", err.Error())
	case verificationassembly.PortsUnsigned(err):
		writeError(w, http.StatusForbidden, "unsigned", err.Error())
	case errors.Is(err, ownerassembly.ErrPlanAsk):
		writeError(w, http.StatusServiceUnavailable, "owner_unreachable", err.Error())
	case errors.Is(err, ownerassembly.ErrPlanBusy):
		w.Header().Set("Retry-After", "1")
		writeError(w, http.StatusServiceUnavailable, "busy", err.Error())
	case errors.As(err, &pg) && constraintCodes[pg.Code]:
		writeError(w, http.StatusUnprocessableEntity, "constraint", pg.Message)
	case errors.Is(err, actor.ErrConflict):
		writeError(w, http.StatusConflict, "key_conflict", err.Error())
	case errors.Is(err, eventlog.ErrState):
		writeError(w, http.StatusConflict, "state", err.Error())
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "not_found", "no such record")
	default:
		a.logf("agentrt api: %v", err)
		writeError(w, http.StatusInternalServerError, "internal", "internal error")
	}
}

// constraintCodes are the database errors that say a write broke a rule:
// not null, foreign key, unique and check violations, and what the guard
// triggers raise.
var constraintCodes = map[string]bool{"23502": true, "23503": true, "23505": true, "23514": true, "P0001": true}

func writeError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]string{"error": code, "message": msg})
}

// decode reads a JSON body of at most maxBody bytes into v, refusing unknown
// fields.
// wall: assembly.agentrt-body-cap law: LAW-10 三 reviewed: 2026-12-02 guards: an oversized agent runtime request revoke: when the runtime routes move into their domains' entries basis: wall_blocks
func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "bad_request", "body: "+err.Error())
		return false
	}
	return true
}

// mainHead reads the commit the main branch of a repository points at. The
// head release and the evidence reads use the server's reader of this type.
type mainHead func(ctx context.Context, repo string) (string, error)
