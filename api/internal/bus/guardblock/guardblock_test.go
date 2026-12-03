package guardblock

import (
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares the body
)

// Origin: 2026-11-21, the wall list for the law-reform seat needed how often
// each guard rule refuses whom, and that was read only from one Mac's session
// transcripts (no system archive, LAW-8). A block of a known rule passes the
// register with or without a host; the controls: an unknown rule, a session
// with a space and a host with a slash are refused, and nothing in the body
// can carry the command.
func TestABlockIsABodyTheRegisterAccepts(t *testing.T) {
	for _, b := range []Block{
		{Rule: "owner", Session: "4558a214-eeec-4214-8403-73520d03de28"},
		{Rule: "gitea-primary", Session: "local_c00f7b95", Host: "vision-mac-trader"},
		{Rule: "D10"},
		// Origin: 2026-11-21, the metrics line counts refusals by the day they happened.
		{Rule: "owner", Session: "s", BlockedAt: "2026-11-21T17:05:01.123Z"},
		// Origin: 2026-12-02, the plan line's wall review: a refusal names its
		// declared wall and what kind of call it refused.
		{Rule: "push-main", Session: "s1", Wall: "preflight.push-main", Category: "shell:git-push"},
		{Rule: "D10", Session: "s1", Wall: "preflight.d10", Category: "mcp__bifrost-kubernetes__cordon_node"},
		{Rule: "owner", Session: "s1", Wall: "-", Category: "-"},
	} {
		body, err := Body(b)
		if err != nil {
			t.Fatalf("%+v: %v", b, err)
		}
		if err := eventlog.CheckBody(Type, body); err != nil {
			t.Fatalf("%+v refused by the register: %v", b, err)
		}
	}
	for name, b := range map[string]Block{
		"unknown rule": {Rule: "cat-secret", Session: "s"},
		"space":        {Rule: "owner", Session: "a b"},
		"host with /":  {Rule: "owner", Session: "s", Host: "a/b"},
		"not a time":   {Rule: "owner", Session: "s", BlockedAt: "yesterday"},
		"foreign wall": {Rule: "owner", Session: "s", Wall: "land.ci-red"},
		"command text": {Rule: "owner", Session: "s", Category: "cat /Users/x/secret"},
	} {
		if _, err := Body(b); err == nil {
			t.Errorf("%s: accepted, want refused", name)
		}
	}
}
