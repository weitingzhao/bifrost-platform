package seenfacts

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/canon"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// RepoAt is a repository at a commit, with that commit's git tree.
type RepoAt struct {
	Repo   string `json:"repo"`
	Commit string `json:"commit,omitempty"`
	Tree   string `json:"tree,omitempty"`
}

// PipelineRun is a completed external pipeline run. Scope and Inputs are what
// a CI run says it tested (the repositories it used, each at a commit, with
// the tree when the run reports it; Scope "" when it does not say): they are
// read for the evidence ledger (evidence.go) and are not pipeline_seen fields.
type PipelineRun struct {
	LandedCommit, ChangeIDs, Outcome string
	// Refusal is why a bifrost-land run did not land: the land task's refusal,
	// copied into the run's results by its finally task (infra pipeline-land.yaml,
	// 2026-11-21). Until then refusals lived only in the TaskRun, kept a day.
	Refusal string
	// RefusalID is the id of the scripts/landing/admission.yaml refusal the
	// land task matched (unknown when none did), so refusals are counted by
	// kind without a second copy of the prefixes.
	RefusalID string
	// Rerun and Trailers are a bifrost-land run's results of the same names:
	// whether CI judged a rebased commit again (none, ran, skipped, own) and
	// the commits the landing gave a Change-Id (empty when none), for the
	// evaluation readings of landings (2026-11-30, metrics line).
	Rerun, Trailers                                                          string
	Run, UID, Pipeline, Kind, Result, Repo, Revision, Reason, Tree, TestedBy string
	CreatedAt, StartedAt, CompletedAt                                        time.Time
	Scope                                                                    string
	// Base is the commit an incremental CI run was judged against (its
	// base-commit result, a ready/ run that took main's head): the run tested
	// what the commit changes from it. "" when the run names none.
	Base string
	// RunModules is a CI run's run-modules result: the modules of the
	// repository's declaration it ran, "*" for every one; "" when the run
	// does not say (evidence.EveryModule).
	RunModules string
	// Checks are a CI run's record-only checks and their outcomes (its
	// check-<name> results, e.g. check-ui-blocks-tests=passed): a check that
	// does not fail the run (LAW-17 six) still has its outcome in the
	// commit's evidence row. Not in the event body.
	Checks map[string]string
	Inputs []RepoAt
	// Audit: the run is the daily full CI (it reuses nothing), whose failure
	// contradicts a pass the ledger has for the same inputs.
	Audit bool
	// Probe: the run used its repository's main only to check another
	// repository's commit (a bifrost-ui push or ui check, landingci). Its
	// rows are evidence of that pair; a red among them is the other
	// commit's to hear of, not the author's of this main (TD-598).
	Probe bool
	// What a failed CI run failed on, read from its tasks for the evidence
	// row: the tasks that failed, the tests they name (failed-tests), and
	// the class: "test" with a test named, "build" when a task that names
	// its failed tests failed and named none (it did not get to a verdict
	// of a test: it did not compile, or the test program died), "" else.
	// A failed delivery run's FailedTasks go into its pipeline_seen record.
	FailedTasks, FailedTests []string
	FailClass                string
	// Branched: the run carries the ref its push named (the annotation
	// bifrost.io/branch, infra trigger-trade-ci.yaml, 2026-12-05). Batch:
	// that ref is refs/heads/ready/train/<land run>, so the run judged a
	// landing batch candidate, not one change. A CI run's pipeline_seen
	// record carries batch only when Branched, so the records of runs
	// without the annotation keep their body.
	Branched, Batch bool
}

func pipelineSeenBody(p PipelineRun) map[string]any {
	b := map[string]any{"run": p.Run, "uid": p.UID, "pipeline": p.Pipeline, "kind": p.Kind, "result": p.Result,
		"created_at": p.CreatedAt.UTC().Format(time.RFC3339), "started_at": p.StartedAt.UTC().Format(time.RFC3339), "completed_at": p.CompletedAt.UTC().Format(time.RFC3339)}
	for k, v := range map[string]string{"repo": p.Repo, "revision": p.Revision, "reason": p.Reason, "tree": p.Tree, "tested_by": p.TestedBy, "landed_commit": p.LandedCommit, "change_ids": p.ChangeIDs, "outcome": p.Outcome, "refusal": p.Refusal, "refusal_id": p.RefusalID, "rerun": p.Rerun, "trailers": p.Trailers} {
		if v != "" {
			b[k] = v
		}
	}
	if p.Kind == "ci" {
		// What the run tested, as the evidence ledger reads it (evidence.go
		// RunEvidence: no api-scope result is full), and the modules it ran:
		// the delivery strip's full_ci stage reads them (deliveryview).
		scope := p.Scope
		if scope == "" {
			scope = "full"
		}
		b["scope"] = scope
		if p.RunModules != "" {
			b["run_modules"] = p.RunModules
		}
	}
	if p.Kind == "ci" && p.Branched {
		b["batch"] = p.Batch
	}
	if p.Kind == "delivery" && len(p.FailedTasks) > 0 {
		// The tasks a failed delivery failed on: the walls a delivery
		// pipeline's tasks are count their blocks from it (wall_blocks
		// deliver_failed). A CI run's are in its evidence row instead.
		var kept []string
		n := -1
		for _, t := range p.FailedTasks {
			if !taskName.MatchString(t) {
				continue
			}
			if n+1+len(t) > maxSeenFailedTasks {
				break
			}
			kept, n = append(kept, t), n+1+len(t)
		}
		if len(kept) > 0 {
			b["failed_tasks"] = strings.Join(kept, ",")
		}
	}
	return b
}

// maxSeenFailedTasks is the most characters failed_tasks holds (the
// vocabulary takes 1000): names past it are left out, not the record.
const maxSeenFailedTasks = 1000

// taskName is a pipeline task's name as failed_tasks keeps it; another
// name is left out rather than have the vocabulary refuse the record.
var taskName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)

// CheckExternal says whether RecordExternal would refuse fact as one of kind:
// nil when it would not. A caller that remembers what it recorded asks first,
// so a refused fact does not hide which of the others were recorded.
func CheckExternal(kind string, fact map[string]any) error { return eventlog.CheckBody(kind, fact) }

// RecordExternal records changed external facts, continuing after invalid facts.
// The initial batch read avoids taking locks for facts that have not changed;
// each changed fact is checked again under its advisory lock.
func RecordExternal(ctx context.Context, db eventlog.DB, kind string, facts []map[string]any) (int, error) {
	keys := map[string][]string{"approval_seen": {"approval"}, "question_seen": {"question"}, "pipeline_seen": {"run", "uid"}}[kind]
	if len(keys) == 0 {
		return 0, fmt.Errorf("%w: unsupported external kind %q", eventlog.ErrInvalid, kind)
	}
	type fact struct {
		body     map[string]any
		key, doc string
	}
	var valid []fact
	var errs []error
	for i, b := range facts {
		if err := eventlog.CheckBody(kind, b); err != nil {
			errs = append(errs, fmt.Errorf("fact %d: %w", i, err))
			continue
		}
		k := map[string]any{}
		for _, name := range keys {
			k[name] = b[name]
		}
		kd, e := canon.Encode(k)
		if e != nil {
			errs = append(errs, e)
			continue
		}
		doc, e := canon.Encode(b)
		if e != nil {
			errs = append(errs, e)
			continue
		}
		valid = append(valid, fact{b, string(kd), string(doc)})
	}
	if len(valid) == 0 {
		return 0, errors.Join(errs...)
	}
	latest := map[string]string{}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		args := []any{kind}
		predicates := make([]string, len(valid))
		for i, f := range valid {
			args = append(args, f.key)
			predicates[i] = fmt.Sprintf("body_json @> $%d::jsonb", i+2)
		}
		expr := make([]string, len(keys))
		for i, k := range keys {
			expr[i] = "body_json->'" + k + "'"
		}
		distinct := strings.Join(expr, ",")
		rows, e := tx.Query(ctx, "SELECT DISTINCT ON ("+distinct+") body_json::text FROM agentrt.event WHERE event_type=$1 AND ("+strings.Join(predicates, " OR ")+") ORDER BY "+distinct+", event_id DESC", args...)
		if e != nil {
			return e
		}
		defer rows.Close()
		for rows.Next() {
			var raw string
			if e = rows.Scan(&raw); e != nil {
				return e
			}
			v, e := canon.Parse([]byte(raw))
			if e != nil {
				return e
			}
			b := v.(map[string]any)
			k := map[string]any{}
			for _, name := range keys {
				k[name] = b[name]
			}
			kd, e := canon.Encode(k)
			if e != nil {
				return e
			}
			doc, e := canon.Encode(b)
			if e != nil {
				return e
			}
			latest[string(kd)] = string(doc)
		}
		return rows.Err()
	})
	if err != nil {
		return 0, errors.Join(append(errs, err)...)
	}
	n := 0
	for _, f := range valid {
		if latest[f.key] == f.doc {
			continue
		}
		recorded, e := seen(ctx, db, kind, func() map[string]any {
			k := map[string]any{}
			for _, name := range keys {
				k[name] = f.body[name]
			}
			return k
		}(), func(context.Context) (map[string]any, bool, error) { return f.body, true, nil })
		if e != nil {
			errs = append(errs, e)
			continue
		}
		if recorded {
			n++
		}
		latest[f.key] = f.doc
	}
	return n, errors.Join(errs...)
}

// Body returns the canonical approval_seen fields.
func (a ApprovalFact) Body() map[string]any { return approvalSeenBody(a) }

// Body returns the canonical pipeline_seen fields.
func (p PipelineRun) Body() map[string]any { return pipelineSeenBody(p) }

// Body returns the canonical question_seen fields, refusing partial answers.
func (q Question) Body() (map[string]any, error) {
	b, _, err := questionSeenBody(q.ID, q)
	return b, err
}
