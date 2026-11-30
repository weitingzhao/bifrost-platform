package releasepolicy_test

import (
	"context"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
)

// Walls review wall:123 (decision 2026-11-25 #783): syncing the platform's
// own PROD application is the change its covered release already makes, so a
// signed policy may name it under sync_apps. A policy without sync_apps, or an
// application it does not name, is not covered; a frozen policy covers
// nothing. The first case is the positive control.
func TestSyncAppsCoverOnlyTheNamedApplication(t *testing.T) {
	sync := func(f *applyFixture, app string) releasepolicy.Decision {
		return f.eng.Decide(context.Background(), "gitops_sync_app", releasepolicy.Tier("C"), map[string]any{"name": app})
	}
	named := func(doc map[string]any) { doc["sync_apps"] = []any{"platform-prod-app"} }

	f := newApplyFixture(t, named)
	d := sync(f, "platform-prod-app")
	wantAuto(t, d)
	if got, want := d.ClauseText(), "signature,unexpired,not_frozen,sync_app:platform-prod-app"; got != want {
		t.Fatalf("clauses = %s, want %s", got, want)
	}
	if d = sync(f, "another-prod-app"); d.Auto || !strings.Contains(strings.Join(d.Reasons, "\n"), "not in the policy's sync_apps") {
		t.Fatalf("an unnamed application: auto=%v %q", d.Auto, d.Reasons)
	}
	if d = sync(newApplyFixture(t, nil), "platform-prod-app"); d.Auto {
		t.Fatalf("a policy without sync_apps covered a sync")
	}
	if d = f.eng.Decide(context.Background(), "gitops_sync_app", releasepolicy.Tier("D"), map[string]any{"name": "platform-prod-app"}); d.Auto {
		t.Fatal("tier D was covered")
	}
}
