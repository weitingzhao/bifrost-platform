package actuation

import "testing"

// 2026-12-01, console survey: audit records told roles apart, not people,
// agents and the platform. Each record now carries an origin; an admin
// token that declares nothing stays unknown rather than guessed.
func TestAuditOrigins(t *testing.T) {
	for _, c := range []struct {
		p    Principal
		want string
	}{
		{Principal{Name: "owner", Role: RoleAdmin, Origin: OriginHuman}, OriginHuman},
		{Principal{Name: "agentd:h1", Role: RoleAgentd}, OriginAgent},
		{Principal{Name: "executor", Role: RoleExecutor}, OriginAgent},
		{Principal{Name: "seat:0-foundation", Role: RoleOperator}, OriginAgent},
		{Principal{Name: "mcp", Role: RoleAdmin}, OriginUnknown},
	} {
		if got := OriginOf(c.p); got != c.want {
			t.Errorf("OriginOf(%+v) = %q, want %q", c.p, got, c.want)
		}
	}
	if got := directOrigin("controller", RoleOperator); got != OriginSystem {
		t.Errorf("controller = %q", got)
	}
	if got := directOrigin("someone", RoleOperator); got != OriginUnknown {
		t.Errorf("an undeclared direct actor = %q", got)
	}
}
