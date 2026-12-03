package headrelease

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

// The shadow of "the platform releases PROD in batches".
//
// Why (2026-11-16): the platform went to PROD 19 times in one evening, each
// time by a seat that held the release window for about 129 seconds, often
// one or two commits after the release before it. The proposal is that the
// loop releases PROD the way it releases STG: the newest commit STG has run
// for a while, when the release policy covers it. Before anyone turns that
// on, this records what it would have done, beside what people did.
//
// Nothing in this file releases. The decision is a function of ProdFacts,
// which is data; ProdShadowLoop holds three functions that read or record (one
// gathers the facts, one counts the commits of a batch, one writes the
// record) and, in mode on only, a fourth that it hands the decision to
// (Release, called from prod_release.go). There is no World in this file and
// so no Start; prod_shadow_test.go reads this source and fails if one appears.
//
// On (2026-11-21, CI line): the user's goal is PROD at least once a day on a
// schedule. From 2026-11-16 to 11-21 the shadow wrote 65 records, 12 of them
// "would release"; on 11-21 it judged "would release e6f7fad5" at 07:52Z and
// no seat released it for nine hours (the machine the seats run on slept). In
// mode on, a "would release" judged twice the same is released. The
// conditions are the shadow's: what a seat checks before it releases by the
// signed policy.
//
// Time alone holds nothing (LAW-14 二): there is no soak on STG, no spacing
// after the last PROD delivery and no release hours. A night, a calendar or a
// waiting period is not a dependency; settled records, the full CI, the signed
// policy, open cards, the window and the freeze are, and they stay.

// Modes of PROD_HEAD_RELEASE.
const (
	ProdOff    = "off"
	ProdShadow = "shadow"
	ProdOn     = "on"
)

// ProdMode reads the switch: shadow, on, or off for everything else (unset
// and a typing mistake alike).
func ProdMode(value string) string {
	switch {
	case strings.EqualFold(strings.TrimSpace(value), ProdShadow):
		return ProdShadow
	case strings.EqualFold(strings.TrimSpace(value), ProdOn):
		return ProdOn
	}
	return ProdOff
}

// Deployed is what the release records say an environment runs.
type Deployed struct {
	// Commit is the deliverable's own repository's commit in the newest
	// record; Since is when that delivery finished; Run is its run.
	Commit string
	Since  time.Time
	Run    string
	// Unsettled says why the records do not tell what the environment runs
	// (a delivery is running or failed after the newest record, or nothing
	// was recorded). Err is a read that failed. Either leaves Commit empty.
	Unsettled string
	Err       string
}

func (d Deployed) known() bool { return d.Unsettled == "" && d.Err == "" && d.Commit != "" }

// ProdFacts is everything the decision reads, gathered once.
type ProdFacts struct {
	Now time.Time

	Prod Deployed
	Stg  Deployed

	// CI is the strict ledger verdict of the candidate (Succeeded, Failed or
	// ""), and the run it rests on.
	CI    string
	CIRun string
	CIErr string

	// PolicyCovered: the release policy covers releasing the candidate to
	// PROD, the window clause left out. PolicyReasons are its other reasons
	// when it does not.
	PolicyCovered bool
	PolicyID      string
	PolicyReasons []string
	PolicyErr     string

	// OpenCards names each approval of a PROD release of this deliverable
	// that is not finished ("#524 pending").
	OpenCards []string
	CardsErr  string

	// WindowHeld names the holder of an open release window; "" is free.
	WindowHeld string
	WindowErr  string

	Frozen       bool
	FreezeReason string

	// Beside is what the STG delivery of the candidate shipped of the other
	// repositories the PROD pipeline takes, by parameter: the request a seat
	// would send beside the revision.
	Beside map[string]string
}

// The gates among the conditions, by the label a held commit carries in
// prod_release_judged. The others wait on a state (prod_settled,
// stg_settled, window_free) and are not walls (walls rule 17).
//
// wall: headrelease.prod-ci-strict law: LAW-17 二 owner: delivery reviewed: 2026-12-03 guards: platform PROD releasing a commit with no green full CI run revoke: when units give a full verdict per commit blocks_as: prod_refused:ci_strict basis: wall_blocks
// wall: headrelease.prod-policy law: CORE-1 五 owner: delivery reviewed: 2026-12-03 guards: platform PROD releasing a commit the signed release policy does not cover revoke: never blocks_as: prod_refused:policy_covers basis: wall_blocks
// wall: headrelease.prod-one-card law: LAW-5 九 owner: delivery reviewed: 2026-12-03 guards: a self-release beside an open PROD release card of the same deliverable revoke: when cards and self-release share one queue blocks_as: prod_refused:no_open_release_card basis: wall_blocks

// The conditions, by the names the record uses. Older records also name
// soaked, spaced and in_hours (dropped by LAW-14 二); readers take them as
// plain names.
const (
	CondProdSettled = "prod_settled"
	CondStgSettled  = "stg_settled"
	CondDiffers     = "differs_from_prod"
	CondCIStrict    = "ci_strict"
	CondPolicy      = "policy_covers"
	CondNoOpenCard  = "no_open_release_card"
	CondWindowFree  = "window_free"
	CondNotFrozen   = "not_frozen"

	// ProdRecordAction is the audit action of a shadow record.
	ProdRecordAction = "prod_batch_shadow"
)

// ProdConditions is every condition, in the order they are judged.
var ProdConditions = []string{CondProdSettled, CondStgSettled, CondDiffers, CondCIStrict,
	CondPolicy, CondNoOpenCard, CondWindowFree, CondNotFrozen}

// ProdDecision is what the shadow would do with these facts.
type ProdDecision struct {
	// WouldRelease: every condition holds. Never true when Unknown is not
	// empty.
	WouldRelease bool
	// Verdict is the decision in words: "would release <commit>", "wait: …"
	// or "unknown: …".
	Verdict string
	From    string
	To      string
	// Params is what goes beside To in the request (ProdFacts.Beside).
	Params map[string]string
	// Failing are the conditions that do not hold, Unknown those whose fact
	// could not be read (each is in Failing too), Skipped those that could
	// not be judged because the commit they are about is not known.
	Failing []string
	Unknown []string
	Skipped []string
	// Reasons says why, by condition.
	Reasons map[string]string
}

// DecideProd judges every condition and lists all that fail, not the first.
func DecideProd(f ProdFacts) ProdDecision {
	d := ProdDecision{Reasons: map[string]string{}}
	fail := func(cond, why string) {
		d.Failing = append(d.Failing, cond)
		d.Reasons[cond] = why
	}
	unknown := func(cond, what string) {
		d.Unknown = append(d.Unknown, cond)
		fail(cond, "unknown: "+what)
	}
	skip := func(cond, why string) {
		d.Skipped = append(d.Skipped, cond)
		d.Reasons[cond] = "not judged: " + why
	}
	settled := func(cond, env string, e Deployed) bool {
		switch {
		case e.Err != "":
			unknown(cond, e.Err)
		case e.Unsettled != "":
			fail(cond, e.Unsettled)
		case e.Commit == "":
			fail(cond, "the newest "+env+" record names no commit of the deliverable")
		default:
			return true
		}
		return false
	}

	prod := settled(CondProdSettled, "prod", f.Prod)
	stg := settled(CondStgSettled, "stg", f.Stg)
	if prod {
		d.From = f.Prod.Commit
	}
	if stg {
		d.To = f.Stg.Commit
		d.Params = f.Beside
	}

	const noCandidate, noProd = "what stg runs is not known", "what prod runs is not known"
	switch {
	case !stg:
		skip(CondDiffers, noCandidate)
	case !prod:
		skip(CondDiffers, noProd)
	case d.From == d.To:
		fail(CondDiffers, "prod runs "+short(d.To)+" already")
	}

	switch {
	case !stg:
		skip(CondCIStrict, noCandidate)
	case f.CIErr != "":
		unknown(CondCIStrict, f.CIErr)
	case f.CI != CISucceeded:
		verdict := f.CI
		if verdict == "" {
			verdict = "no verdict yet"
		}
		fail(CondCIStrict, fmt.Sprintf("the full CI of %s: %s", short(d.To), strings.TrimSpace(verdict+" "+f.CIRun)))
	}

	switch {
	case !stg:
		skip(CondPolicy, noCandidate)
	case f.PolicyErr != "":
		unknown(CondPolicy, f.PolicyErr)
	case !f.PolicyCovered:
		why := strings.Join(f.PolicyReasons, "; ")
		if why == "" {
			why = "the policy does not cover it and gives no reason"
		}
		fail(CondPolicy, why)
	}

	switch {
	case f.CardsErr != "":
		unknown(CondNoOpenCard, f.CardsErr)
	case len(f.OpenCards) > 0:
		fail(CondNoOpenCard, strings.Join(f.OpenCards, ", "))
	}

	switch {
	case f.WindowErr != "":
		unknown(CondWindowFree, f.WindowErr)
	case f.WindowHeld != "":
		fail(CondWindowFree, "held by "+f.WindowHeld)
	}

	if f.Frozen {
		fail(CondNotFrozen, strings.TrimSpace("releases are frozen: "+f.FreezeReason))
	}

	switch {
	case stg && prod && d.From == d.To:
		// Nothing to release: the other conditions do not matter, and a
		// record of "wait" read as if a release were held back.
		d.Verdict = "up to date: prod runs " + short(d.To) + "; nothing to release"
	case len(d.Unknown) > 0:
		d.Verdict = "unknown: " + d.Unknown[0] + ": " + strings.TrimPrefix(d.Reasons[d.Unknown[0]], "unknown: ")
	case !prod:
		d.Verdict = "wait: prod is not settled"
	case !stg:
		d.Verdict = "wait: stg is not settled"
	case len(d.Failing) > 0:
		d.Verdict = "wait: " + strings.Join(d.Failing, ", ")
	default:
		d.WouldRelease = true
		d.Verdict = "would release " + short(d.To)
	}
	return d
}

// Fingerprint is what makes two decisions the same record: whether it would
// release, from what to what, and which conditions fail or are unknown. The
// words of a reason (an age in seconds, an error's text) are not in it.
func (d ProdDecision) Fingerprint() string {
	failing := append([]string(nil), d.Failing...)
	unknown := append([]string(nil), d.Unknown...)
	sort.Strings(failing)
	sort.Strings(unknown)
	return fmt.Sprintf("%t|%s|%s|%s|%s", d.WouldRelease, d.From, d.To, strings.Join(failing, ","), strings.Join(unknown, ","))
}

// ProdBatch is the commits prod lacks and the candidate has.
type ProdBatch struct {
	// Count is how many; Known is false when it could not be read (Note says
	// why). IDs are the newest of them, short; Work the Work trailers among
	// those, each once.
	Count int
	Known bool
	IDs   []string
	Work  []string
	Note  string
}

// ProdBatchMax caps the ids one record lists.
const ProdBatchMax = 50

// prodRecord is the audit entry's detail.
type prodRecord struct {
	// Repo is the repository the judgement is about (ProdRepo of the PROD
	// row); empty when the row names none.
	Repo         string            `json:"repo,omitempty"`
	WouldRelease bool              `json:"would_release"`
	Verdict      string            `json:"verdict"`
	From         string            `json:"from"`
	To           string            `json:"to"`
	Commits      any               `json:"commits"` // a number, or "unknown"
	CommitIDs    []string          `json:"commit_ids,omitempty"`
	Work         []string          `json:"work,omitempty"`
	CommitsNote  string            `json:"commits_note,omitempty"`
	Failing      []string          `json:"failing"`
	Skipped      []string          `json:"skipped,omitempty"`
	Reasons      map[string]string `json:"reasons"`
	At           string            `json:"at"`
	// Mode on only: what was done with a "would release" (released, waiting
	// or error), the run, and why.
	Release    string `json:"release,omitempty"`
	Run        string `json:"run,omitempty"`
	ReleaseWhy string `json:"release_why,omitempty"`
}

// ProdShadowLoop evaluates the PROD candidate each pass and records a
// decision when it differs from the last one it recorded. In mode shadow it
// holds reads and one writer of records and cannot start, hold or request
// anything; in mode on it hands a "would release" to Release
// (prod_release.go).
type ProdShadowLoop struct {
	// Mode is ProdMode's answer; ProdOff makes Pass do nothing at all, and
	// only ProdOn ever calls Release.
	Mode string
	// Repo is the repository the loop judges (ProdRepo of the PROD row); each
	// record names it.
	Repo string
	// Gather reads the facts of this moment.
	Gather func(ctx context.Context) ProdFacts
	// Batch reads the commits between two commits; nil records "unknown".
	Batch func(ctx context.Context, from, to string) ProdBatch
	// Record writes one record: result is would_release, up_to_date, wait or unknown.
	Record func(result, detail string)
	// Release releases revision with params beside it to PROD by the
	// pipeline the loop was built for, or says why not now (wait). Mode on
	// only; nil there is an error recorded, never a release.
	Release func(ctx context.Context, revision string, params map[string]string) (run, wait string, err error)
	// FullCI starts the full CI of revision (mode on only; fullCIFor in
	// prod_release.go). nil starts none.
	FullCI func(ctx context.Context, revision string) (run string, err error)

	// Every is the least time between two judgements; zero judges each
	// pass. Gathering reads the release records, which lists the runs of the
	// pipelines' namespace: head-release passes come every few seconds and
	// on every wake, and the platform's lists of runs are what is being cut
	// down (2026-11-16: 1,838 in ten minutes on PROD).
	Every time.Duration

	mu          sync.Mutex
	last        string
	judged      time.Time
	fullCIAsked string
}

// Pass judges once. recorded says whether a record was written.
func (s *ProdShadowLoop) Pass(ctx context.Context) (d ProdDecision, recorded bool) {
	if s == nil || (s.Mode != ProdShadow && s.Mode != ProdOn) || s.Gather == nil {
		return ProdDecision{}, false
	}
	if s.Every > 0 {
		s.mu.Lock()
		wait := !s.judged.IsZero() && time.Since(s.judged) < s.Every
		if !wait {
			s.judged = time.Now()
		}
		s.mu.Unlock()
		if wait {
			return ProdDecision{}, false
		}
	}
	f := s.Gather(ctx)
	d = DecideProd(f)
	var done prodAct
	if s.Mode == ProdOn && d.WouldRelease {
		done = s.act(ctx, d)
	} else {
		done = s.fullCIFor(ctx, d)
	}
	mark := d.Fingerprint() + "|" + done.result + "|" + done.run + "|" + done.why
	s.mu.Lock()
	same := s.last == mark
	s.last = mark
	s.mu.Unlock()
	if same || s.Record == nil {
		return d, false
	}
	rec := prodRecord{Repo: s.Repo, WouldRelease: d.WouldRelease, Verdict: d.Verdict, From: d.From, To: d.To, Commits: "unknown",
		Failing: d.Failing, Skipped: d.Skipped, Reasons: d.Reasons, At: f.Now.UTC().Format(time.RFC3339),
		Release: done.result, Run: done.run, ReleaseWhy: done.why}
	if rec.Failing == nil {
		rec.Failing = []string{}
	}
	switch {
	case d.From == "" || d.To == "":
	case d.From == d.To:
		rec.Commits = 0
	case s.Batch != nil:
		b := s.Batch(ctx, d.From, d.To)
		if b.Known {
			rec.Commits = b.Count
		}
		rec.CommitIDs, rec.Work, rec.CommitsNote = b.IDs, b.Work, b.Note
		if len(rec.CommitIDs) > ProdBatchMax {
			rec.CommitIDs = rec.CommitIDs[:ProdBatchMax]
		}
	}
	detail, err := json.Marshal(rec)
	if err != nil {
		detail = []byte(d.Verdict)
	}
	result := "wait"
	switch {
	case done.result != "":
		result = done.result
	case d.WouldRelease:
		result = "would_release"
	case d.From != "" && d.From == d.To:
		result = "up_to_date"
	case len(d.Unknown) > 0:
		result = "unknown"
	}
	s.Record(result, string(detail))
	return d, true
}
