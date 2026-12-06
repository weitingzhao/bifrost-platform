//bifrost:owner plan

package server

import (
	"context"
	"net/http"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/ownercard"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planimport"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/seenfacts"
)

// answer is a question source that answers every card with option.
func answer(option string) func(context.Context, string) (seenfacts.Question, bool) {
	return func(_ context.Context, id string) (seenfacts.Question, bool) {
		return seenfacts.Question{ID: id, Status: seenfacts.QuestionAnswered, Option: option, Text: option, AnsweredBy: "owner",
			AnsweredAt: "2026-10-19T04:00:00Z"}, true
	}
}

func importBody(key string, req planimport.Request) map[string]any {
	return map[string]any{"idempotency_key": key, "reason": "round 2 into the runtime", "request": req}
}

// importPlan lands req in the plan tree through the store, the Owner's card
// answered Import: the tree's reads are tested on what it already holds,
// since its import route is retired.
func importPlan(t *testing.T, pool eventlog.DB, key string, req planimport.Request) {
	t.Helper()
	ask := func(context.Context, ownercard.Card) (string, error) { return "q_" + key, nil }
	w := actor.Writer{Actor: "thread:s1", Token: "proposer"}
	if _, err := planstore.ProposePlanImport(ctx, pool, w, key, "round 2 into the runtime", req, ask); err != nil {
		t.Fatalf("import: %v", err)
	}
	if n, err := planstore.DecidePlanChanges(ctx, pool, answer(ownercard.CardApplyKey), nil); err != nil || n != 1 {
		t.Fatalf("decide the import: %d %v", n, err)
	}
}

// Origin: I5 step 1 (2026-12-06): the plan tree takes no writes; each line
// writes its plan and progress to its ledger. The four write routes answer
// 410 naming the ledger to the callers they admitted, after authentication,
// and write nothing; an anonymous caller is still refused as such.
func TestPlanTreeWritesAreRetired(t *testing.T) {
	pool := seeded(t)
	s := server(t, pool)
	var before int64
	must(t, pool.QueryRow(ctx, `SELECT count(*) FROM agentrt.event`).Scan(&before))
	for _, c := range []struct{ caller, path string }{
		{"proposer", "plan/proposals"}, {"proposer", "plan/imports"}, {"proposer", "plan/R2:1/notes"}, {"admin", "plan/R2:1/signoff"},
	} {
		code, out := call(t, s, c.caller, "POST", c.path, map[string]any{"idempotency_key": "k"}, session, "s1")
		if code != http.StatusGone || out["error"] != "plan_tree_retired" {
			t.Errorf("POST %s = %d %v; want 410 plan_tree_retired", c.path, code, out)
		}
	}
	if code, _ := call(t, s, "", "POST", "plan/proposals", map[string]any{}); code != http.StatusUnauthorized {
		t.Errorf("an anonymous plan change = %d; want 401", code)
	}
	var after int64
	must(t, pool.QueryRow(ctx, `SELECT count(*) FROM agentrt.event`).Scan(&after))
	if after != before {
		t.Errorf("the retired writes appended %d events", after-before)
	}
}
