package approvals

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/actions"
	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
)

// Origin: 2026-11-30 to 12-04, 9 of 34 host execution cards (#818 #846 #859
// #861 #872 read-only; #873 #879 #883 #886 the reversible gpu-strata-profile,
// four in one day, #883's push answered 429 four times) were registered
// node-run recipes that still reached the Owner's phone for a code (LAW-6 七
// ①, LAW-6 一). The cards in ../hostrecipe/testdata are the hostrecipe package's
// real node-run renders. A recipe card of a class switched on is approved by
// the platform as it is made and only the recipe token claims it. Positive
// controls: one changed byte, a class switched off and no register each leave
// the card pending for the Owner; the Owner's admin token never claims
// through the recipe path.

func recipeService(t *testing.T, classes string) *Service {
	t.Helper()
	svc := New(filepath.Join(t.TempDir(), "approvals"), nil)
	if err := svc.LoadHostRecipes("../hostrecipe/testdata/register.txt", classes); err != nil {
		t.Fatal(err)
	}
	return svc
}

func card(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile("../hostrecipe/testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestRecipeCardIsApprovedByThePlatform(t *testing.T) {
	svc := recipeService(t, "read-only")
	res := buildOwnerRun(svc, card(t, "card-models.sh"), twoLines)
	if res.Status != http.StatusCreated {
		t.Fatalf("create = %d %v", res.Status, res.Body)
	}
	a := res.Approval
	if a.Status != StatusApproved || a.DecidedBy != decidedByPlatform || a.Recipe != "gpu-models" || a.RecipeClass != "read-only" || a.Execution == nil {
		t.Fatalf("recipe card = %+v", a)
	}
	if ToOwner(a) != "" || toOwnerNote(a) != "" || createdDue(a, a.CreatedAt) {
		t.Fatalf("a recipe card reaches the Owner: to_owner=%q note=%q", ToOwner(a), toOwnerNote(a))
	}

	// The admin token's owner claim does not go through the recipe path, and
	// a host executor token does not take it either.
	if out := svc.claim(context.Background(), actuation.RoleExecutor, claimInput{ExecutorID: "x", Host: "gpu-server"}); out.Status == http.StatusOK {
		t.Fatalf("host token claimed a recipe card: %v", out.Body)
	}
	out := svc.claim(context.Background(), actuation.RoleExecutor, claimInput{ExecutorID: "owner-exec:recipe", RecipeOnly: true})
	if out.Status != http.StatusOK {
		t.Fatalf("recipe claim = %d %v", out.Status, out.Body)
	}
}

func TestOnlyExactRecipesOfAClassSwitchedOnSkipTheOwner(t *testing.T) {
	models := card(t, "card-models.sh")
	for name, c := range map[string]struct {
		svc     *Service
		command string
	}{
		"one byte changed":   {recipeService(t, "read-only"), strings.Replace(models, "kubectl logs", "kubectl  logs", 1)},
		"class switched off": {recipeService(t, "read-only"), card(t, "card-profile.sh")},
		"no register":        {recipeService(t, ""), models},
	} {
		// Not a recipe: the card waits for the Owner, or is refused by the
		// owner-card traps (card-profile.sh names a DROP its reason does not).
		res := buildOwnerRun(c.svc, c.command, twoLines)
		if res.Approval.Status == StatusApproved || res.Approval.Recipe != "" || res.Status != http.StatusCreated && res.Status != http.StatusBadRequest {
			t.Fatalf("%s: %d %+v", name, res.Status, res.Approval)
		}
		// The recipe token claims nothing that is not a platform-approved recipe.
		if out := c.svc.claim(context.Background(), actuation.RoleExecutor, claimInput{ExecutorID: "r", RecipeOnly: true}); out.Status == http.StatusOK {
			t.Fatalf("%s: recipe token claimed %v", name, out.Body)
		}
	}
	// The reversible class once switched on.
	svc := recipeService(t, "read-only,reversible")
	if res := buildOwnerRun(svc, card(t, "card-profile.sh"), twoLines); res.Approval.Recipe != "gpu-strata-profile" || res.Approval.Runner != actions.RunnerOwner {
		t.Fatalf("reversible = %+v", res.Approval)
	}
	if err := svc.LoadHostRecipes("../hostrecipe/testdata/register.txt", "everything"); err == nil {
		t.Fatal("unknown class accepted")
	}
}
