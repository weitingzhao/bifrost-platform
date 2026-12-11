package lawapi

import (
	"encoding/json"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// 1-plan/I32: GET /owner-said says per message whether an issue draws on it; unknown is null, not false.
func TestWithRoutedMarksWhatAnIssueCites(t *testing.T) {
	msgs := []lawstore.OwnerSaid{{MessageID: "a"}, {MessageID: "b"}}
	issues := []lawstore.OwnerIssueRead{{OwnerIssue: lawstore.OwnerIssue{Evidence: []string{"b", "z"}}}}
	got := withRouted(msgs, issues, true)
	if *got[0].Routed || !*got[1].Routed {
		t.Fatalf("a is not cited and b is: %v %v", *got[0].Routed, *got[1].Routed)
	}
	for _, m := range withRouted(msgs, nil, false) {
		raw, _ := json.Marshal(m)
		var back map[string]any
		_ = json.Unmarshal(raw, &back)
		if v, ok := back["routed"]; !ok || v != nil {
			t.Fatalf("an unreadable issue book must say routed null, got %v", back["routed"])
		}
	}
}
