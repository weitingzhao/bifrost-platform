package ownerexec

import (
	"context"
	"os"
	"strings"
	"testing"
)

// Origin: as approvals/hostrecipes_test.go (9 of 34 host cards 11-30 to
// 12-04 were registered recipes that still needed the Owner's code). The
// port runs a recipe card without a code only when the command verifies
// against its own register: a platform that approved something else gets
// nothing run here. Positive control: the exact rendered card runs.
func TestRecipeLoopRunsOnlyWhatItsOwnRegisterVerifies(t *testing.T) {
	read := func(name string) string {
		b, err := os.ReadFile("../hostrecipe/testdata/" + name)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	reg, err := LoadRecipeRegister("../hostrecipe/testdata/register.txt")
	if err != nil {
		t.Fatal(err)
	}
	models := read("card-models.sh")
	for name, c := range map[string]struct {
		command string
		runs    bool
	}{
		"exact recipe":                {strings.TrimSuffix(models, "\n"), true},
		"one byte changed":            {strings.Replace(models, "kubectl logs", "kubectl  logs", 1), false},
		"a command the platform ok'd": {"rm -rf /", false},
	} {
		h := newHarness(t, "running")
		h.fake.card.Params["command"] = c.command
		h.srv.runRecipeClaim(context.Background(), Claim{Approval: h.fake.card, LeaseID: "lease_1", HeartbeatSeconds: 20}, reg, "recipe-token")
		h.srv.Wait()
		ran := len(h.ran) == 1
		if ran != c.runs || h.fake.result == nil {
			t.Fatalf("%s: ran=%v result=%+v", name, ran, h.fake.result)
		}
		if !c.runs && (h.fake.result.Started == nil || *h.fake.result.Started || h.fake.result.Refusal == "") {
			t.Fatalf("%s: not handed back as not started: %+v", name, h.fake.result)
		}
	}
}
