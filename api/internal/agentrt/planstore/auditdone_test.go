package planstore_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
)

// Origin: decision 2026-12-02, plan steps stop waiting for the Owner's
// sign-off and the audit's conclusion judges them. Six PROD steps waited on
// a sign-off the Owner no longer gives. The owner_signoff atom must hold on
// the newest audit.conclusion/v1 about its own step by a seated auditor
// that says 达到, and on nothing else.
func TestOwnerSignoffAtomReadsTheAudit(t *testing.T) {
	w := newKernelWorld(t)
	d := &deployments{}
	planstore.SetAuditors(func() []string { return []string{"controller"} })
	t.Cleanup(func() { planstore.SetAuditors(nil) })

	conclude := func(by, step, verdict string) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"schema": planstore.AuditSchema, "at": time.Now().UTC().Format(time.RFC3339Nano),
			"subject": map[string]any{"kind": planstore.AuditSubjectKind, "id": step}, "verdict": verdict, "readings": []any{}, "evidence": []any{}})
		ok(t, eventlog.InTx(ctxOf(t), w.rt, func(tx pgx.Tx) error {
			_, err := artifact.PutArtifact(ctxOf(t), tx, by, "verify", "application/json", body)
			return err
		}))
		time.Sleep(5 * time.Millisecond) // created_at orders the conclusions
	}

	w.rule(t, s2, `{"owner_signoff":"TD-1"}`)
	conclude("owner", s2, planstore.AuditReached)
	if w.evaluate(t, s2, d) != "" {
		t.Fatal("a conclusion by someone who does not sit the audit moved the step")
	}
	conclude("controller", s3, planstore.AuditReached)
	if w.evaluate(t, s2, d) != "" {
		t.Fatal("a conclusion about another step moved this one")
	}
	conclude("controller", s2, "部分")
	if w.evaluate(t, s2, d) != "" {
		t.Fatal("部分 moved the step")
	}
	// Positive control for the three refusals above: the auditor's 达到 on
	// this step moves it.
	conclude("controller", s2, planstore.AuditReached)
	if got := w.evaluate(t, s2, d); got != "done" {
		t.Fatalf("the audit's 达到 moved the step to %q", got)
	}

	// The newest conclusion stands: 达到 then 没达到 is not done.
	w.rule(t, s1, `{"owner_signoff":"TD-2"}`)
	conclude("controller", s1, planstore.AuditReached)
	conclude("controller", s1, "没达到")
	if w.evaluate(t, s1, d) != "" {
		t.Fatal("an older 达到 outweighed a newer 没达到")
	}
}

// Origin: 2026-12-02, the audit line's ledger items that make no commit could
// close only on its own conclusion, and the audit judges no item of its own.
// NewestConclusionBy reads the conclusions of the writers it is given.
func TestNewestConclusionByReadsOnlyTheNamedWriters(t *testing.T) {
	w := newKernelWorld(t)
	planstore.SetAuditors(func() []string { return []string{"controller"} })
	t.Cleanup(func() { planstore.SetAuditors(nil) })
	put := func(by, verdict string) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"schema": planstore.AuditSchema, "subject": map[string]any{"kind": "ledger_item", "id": "12-audit/I6"}, "verdict": verdict})
		ok(t, eventlog.InTx(ctxOf(t), w.rt, func(tx pgx.Tx) error {
			_, err := artifact.PutArtifact(ctxOf(t), tx, by, "verify", "application/json", body)
			return err
		}))
		time.Sleep(5 * time.Millisecond)
	}
	put("controller", "部分")
	put("owner", planstore.AuditReached)
	c, found, err := planstore.NewestConclusionBy(ctxOf(t), w.rt, "ledger_item", "12-audit/I6", []string{"owner"})
	if err != nil || !found || c.Verdict != planstore.AuditReached {
		t.Fatalf("the named writer's conclusion: %+v %v %v", c, found, err)
	}
	// Positive control for the line above: the audit's own list reads the auditor's.
	c, found, err = planstore.NewestConclusion(ctxOf(t), w.rt, "ledger_item", "12-audit/I6")
	if err != nil || !found || c.Verdict != "部分" {
		t.Fatalf("the auditors' conclusion: %+v %v %v", c, found, err)
	}
}
