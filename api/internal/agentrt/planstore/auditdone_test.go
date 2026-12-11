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

// Origin: PROD 2026-12-06, GET /ledger/lines past 10 s: the ledger asked
// NewestConclusion once per item, each a scan of every verify body.
// NewestConclusionsBy answers every subject from one read with the same
// conclusion NewestConclusionBy gives each: the newest by the named writers,
// of that kind, and an id is not matched by another that starts with it.
func TestNewestConclusionsMatchesThePerSubjectRead(t *testing.T) {
	w := newKernelWorld(t)
	planstore.SetAuditors(func() []string { return []string{"controller"} })
	t.Cleanup(func() { planstore.SetAuditors(nil) })
	put := func(by, kind, id, verdict string) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"schema": planstore.AuditSchema, "subject": map[string]any{"kind": kind, "id": id}, "verdict": verdict})
		ok(t, eventlog.InTx(ctxOf(t), w.rt, func(tx pgx.Tx) error {
			_, err := artifact.PutArtifact(ctxOf(t), tx, by, "verify", "application/json", body)
			return err
		}))
		time.Sleep(5 * time.Millisecond)
	}
	put("controller", "ledger_item", "9-x/I1", planstore.AuditReached)
	put("controller", "ledger_item", "9-x/I1", "没达到") // newer stands
	put("controller", "ledger_item", "9-x/I10", "部分")
	put("owner", "ledger_item", "9-x/I2", planstore.AuditReached) // not an auditor
	put("controller", "law_standard", "9-x/I3", planstore.AuditReached)

	all, err := planstore.NewestConclusions(ctxOf(t), w.rt, "ledger_item")
	ok(t, err)
	for _, id := range []string{"9-x/I1", "9-x/I10", "9-x/I2", "9-x/I3"} {
		one, found, err := planstore.NewestConclusion(ctxOf(t), w.rt, "ledger_item", id)
		ok(t, err)
		got, in := all[id]
		if in != found || got.Verdict != one.Verdict || got.Artifact != one.Artifact {
			t.Fatalf("%s: batch %+v %v, per subject %+v %v", id, got, in, one, found)
		}
	}
	// Positive control for the comparison above: the batch is not empty.
	if all["9-x/I1"].Verdict != "没达到" || all["9-x/I10"].Verdict != "部分" || len(all) != 2 {
		t.Fatalf("batch read %+v", all)
	}
	// Kept between reads, and read again once a conclusion is stored.
	var kept planstore.ConclusionCache
	first, err := kept.Newest(ctxOf(t), w.rt, "ledger_item")
	ok(t, err)
	if len(first) != 2 || first["9-x/I1"].Artifact != all["9-x/I1"].Artifact {
		t.Fatalf("kept read %+v", first)
	}
	put("controller", "ledger_item", "9-x/I4", planstore.AuditReached)
	again, err := kept.Newest(ctxOf(t), w.rt, "ledger_item")
	ok(t, err)
	if len(again) != 3 || again["9-x/I4"].Verdict != planstore.AuditReached {
		t.Fatalf("after a new conclusion the kept read is %+v", again)
	}
	// The named writers alone, as NewestConclusionBy.
	by, err := planstore.NewestConclusionsBy(ctxOf(t), w.rt, "ledger_item", []string{"owner"})
	ok(t, err)
	if len(by) != 1 || by["9-x/I2"].Verdict != planstore.AuditReached {
		t.Fatalf("by owner %+v", by)
	}
}
