package store_test

import (
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/rules"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/store"
)

// CORE-1 s8 (#792, 2026-11-30): audit counts the signed authorisations in
// force that have no end, so the store lists every rule kind's newest version
// with its end date. A signed rule shows as signed and in force, until its
// expires_at.
func TestRulesInListShowsTheEndOfEachRule(t *testing.T) {
	t.Parallel()
	w := newKernelWorld(t)
	empty, err := store.RulesInList(ctx, w.rt)
	ok(t, err)
	if len(empty) != 0 {
		t.Fatalf("no rule yet, list = %+v", empty)
	}
	s := signer{t, newKey()}
	pool := w.db.Pool(t, w.db.Runtime)
	v1 := autoText(1, rules.Initial, until, 20, "blocked")
	_, err = store.SignRule(ctx, pool, actor.Writer{Actor: "owner", Token: "admin"}, "card-auto-answer", []byte(v1), s.key.Sign([]byte(v1), rules.Namespace), s.key.Fingerprint, checkSignature)
	ok(t, err)
	list, err := store.RulesInList(ctx, w.rt)
	ok(t, err)
	if len(list) != 1 || list[0].ID != "card-auto-answer" || list[0].Version != 1 || !list[0].InForce || !list[0].Signed || list[0].ExpiresAt.IsZero() {
		t.Fatalf("list = %+v", list)
	}
}
