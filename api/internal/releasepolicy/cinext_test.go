package releasepolicy

import (
	"strings"
	"testing"
)

// A commit without a Succeeded ci run is refused with the step that gets it
// one. The platform's landings pass on incremental runs and only a full pass
// counts, so its step names the full run that will come and how to start one
// now; another repository's names its own CI. The reason's first words stay
// what they were.
//
// 事故 2026-12-01：一条线在全量跑完前判了发不了
func TestCINextNamesTheStepThatGivesAPass(t *testing.T) {
	sha := "0123456789ab0123456789ab0123456789ab0123"
	platform := ciNext("bifrost-platform", sha)
	for _, want := range []string{"a full run counts, or a run of this commit that ran every module", "ci-full-0123456789ab-<yyyymmdd>", "STG runs", "start bifrost-ci-platform on this commit by hand"} {
		if !strings.Contains(platform, want) {
			t.Errorf("platform step %q lacks %q", platform, want)
		}
	}
	other := ciNext("bifrost-trade-api", sha)
	if strings.Contains(other, "ci-full") || strings.Contains(other, "only a full run") || !strings.Contains(other, "start the repository's CI pipeline on it by hand") {
		t.Errorf("trade step %q", other)
	}
}
