package planstore_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
)

func TestLawStandardGradesReadsTheNewestConclusion(t *testing.T) {
	t.Parallel()
	w := newKernelWorld(t)
	planstore.SetAuditors(func() []string { return []string{"local_audit"} })
	t.Cleanup(func() { planstore.SetAuditors(nil) })
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		return actor.Ensure(ctx, tx, actor.Writer{Actor: "thread:local_audit", Token: "fixture-operator-1"}, false)
	}))
	// Origin: 2026-12-04, audit e3efb28a: no law in force had a plan item, so
	// a standard is graded by its name alone; the id is matched exactly, so
	// LAW-9/s1 survives twenty-one newer conclusions on LAW-9/s10; a verify's
	// attribution is read (cause is the category, to where it goes, note why).
	attributed := func(id, verdict string) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"schema": planstore.AuditSchema, "subject": map[string]any{"kind": planstore.LawStandardSubject, "id": id}, "verdict": verdict,
			"attribution": map[string]any{"cause": "工具", "to": "5-approvals", "note": "no item"}})
		ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
			_, err := artifact.PutArtifact(ctx, tx, "thread:local_audit", "verify", "application/json", body)
			return err
		}))
		time.Sleep(5 * time.Millisecond)
	}
	attributed("LAW-7/s1", "部分")
	for i := range 21 { // distinct bodies: an artifact is stored by its hash
		body, _ := json.Marshal(map[string]any{"schema": planstore.AuditSchema, "subject": map[string]any{"kind": planstore.LawStandardSubject, "id": "LAW-7/s10"}, "verdict": "达到", "n": i})
		ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
			_, err := artifact.PutArtifact(ctx, tx, "thread:local_audit", "verify", "application/json", body)
			return err
		}))
		time.Sleep(2 * time.Millisecond)
	}
	grades, err := planstore.LawStandardGrades(ctx, w.rt, []string{"LAW-7/s1", "LAW-7/s10", "LAW-7/s2"})
	ok(t, err)
	g1, found := grades["LAW-7/s1"]
	if !found || g1.Grade != "部分" || g1.By != "thread:local_audit" || g1.Attribution == nil || g1.Attribution.Category != "工具" || g1.Attribution.Destination != "5-approvals" || g1.Attribution.Cause != "no item" {
		t.Fatalf("LAW-7/s1 = %+v (found %v)", g1, found)
	}
	if _, found := grades["LAW-7/s2"]; found || grades["LAW-7/s10"].Grade != "达到" || len(grades) != 2 {
		t.Fatalf("grades = %+v", grades)
	}
}
