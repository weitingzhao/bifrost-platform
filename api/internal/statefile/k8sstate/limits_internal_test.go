package k8sstate

import (
	"testing"

	"k8s.io/client-go/rest"
)

// 2026-12-01, PROD platform-api: client-go's default budget (5/s, burst 10)
// held state reads for 1-2 s ("client-side throttling" on
// configmaps/platform-state-approvals). The state client carries its own.
func TestTheStateClientHasItsOwnRequestBudget(t *testing.T) {
	cfg := limited(&rest.Config{})
	if cfg.QPS != stateQPS || cfg.Burst != stateBurst {
		t.Fatalf("limited set QPS %v burst %d; want %v and %d", cfg.QPS, cfg.Burst, float32(stateQPS), stateBurst)
	}
	if stateQPS <= 5 || stateBurst <= 10 {
		t.Fatalf("the budget %d/%d is not above client-go's default 5/10", stateQPS, stateBurst)
	}
}
