package actions

import (
	"context"
	"testing"
)

// Origin 2026-12-04: the legislation line ruled the on-demand compute node's
// poweroff outside LAW-15 一 (no machine leaves) and inside LAW-6 二's undone
// within the hour; the wall had it at D for every node. Positive control: any
// other node, and the catalog before compute installs its test, stay D.
func TestPowerOffIsBOnlyForTheOnDemandComputeNode(t *testing.T) {
	act, ok := ByID("poweroff_compute_node")
	if !ok {
		t.Fatal("poweroff_compute_node missing")
	}
	ctx := context.Background()
	t.Cleanup(func() { SetPowerOffTarget(nil) })
	SetPowerOffTarget(nil)
	if got := act.TierOf(ctx, map[string]any{"name": "gpu-server"}); got != TierD {
		t.Fatalf("no target installed: %s, want D", got)
	}
	SetPowerOffTarget(func(name string) bool { return name == "gpu-server" })
	if got := act.TierOf(ctx, map[string]any{"name": "gpu-server"}); got != TierB {
		t.Fatalf("on-demand node: %s, want B", got)
	}
	for _, name := range []string{"k3s-node-02", "", "GPU-SERVER"} {
		if got := act.TierOf(ctx, map[string]any{"name": name}); got != TierD {
			t.Fatalf("node %q: %s, want D", name, got)
		}
	}
}
