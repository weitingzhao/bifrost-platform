package ownerexec

import (
	"context"
	"errors"
	"os"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/hostrecipe"
)

// Recipe cards (LAW-6 七 ①; the reversible class LAW-6 一). The platform
// approves, as it is made, an owner card whose command is exactly a
// registered node-run host recipe (approvals/hostrecipes.go). This loop claims
// those cards with the port's own recipe token, which claims nothing else, and
// runs a card without the Owner's code only when its command verifies against
// this port's own register as well: a platform that approved something else
// still gets nothing run here. A card that does not verify is handed back not
// started and waits for the Owner's code as before.
//
// No token file or no register: the loop does not start.

// ReadRecipeToken reads the recipe token from a mounted Secret key. It is
// never placed in command arguments or the command's environment.
func ReadRecipeToken(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return "", errors.New("could not load the recipe token")
	}
	tok := strings.TrimSpace(string(b))
	if tok == "" || len(tok) > 4096 || strings.ContainsAny(tok, " \t\r\n") {
		return "", errors.New("the recipe token is invalid")
	}
	return tok, nil
}

// LoadRecipeRegister reads this port's register (the output of
// `node-run.sh recipes`, kept in its own ConfigMap).
func LoadRecipeRegister(path string) (*hostrecipe.Register, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return hostrecipe.ParseRegister(string(b))
}

// ServeRecipes claims and runs recipe cards one at a time until ctx ends.
func (s *Server) ServeRecipes(ctx context.Context, bearer string, reg *hostrecipe.Register) error {
	if bearer == "" || reg == nil || len(reg.Recipes) == 0 {
		return errors.New("recipe loop needs a token and a register")
	}
	claim := func(ctx context.Context, bearer, executor string) (Claim, error) {
		return s.Platform.Claim(ctx, bearer, "", executor)
	}
	executor := s.ExecutorID + ":recipe"
	timer := time.NewTimer(0)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-timer.C:
		}
		got, err := claim(ctx, bearer, executor)
		switch {
		case err != nil:
			var refusal *StatusError
			if errors.As(err, &refusal) && (refusal.Status == 401 || refusal.Status == 403) {
				return errors.New("platform rejected the recipe token")
			}
			s.Logf("recipes: claim unavailable; retrying")
		case got.Approval.ID != "":
			s.runRecipeClaim(ctx, got, reg, bearer)
		}
		timer.Reset(5 * time.Second)
	}
}

// wall: ownerexec.recipe.verify law: LAW-6 七 guards: a command run without the Owner's code that is not a registered host recipe revoke: never reviewed: 2026-12-04 basis: six-class:CORE-1.5
func (s *Server) runRecipeClaim(ctx context.Context, got Claim, reg *hostrecipe.Register, bearer string) {
	card := got.Approval
	if got.LeaseID == "" {
		s.Logf("recipes: missing lease; card %s ignored", card.ID)
		return
	}
	refusal := ""
	if card.Status != "running" || card.Action != Action || (card.Runner != "" && card.Runner != "owner") || card.Command() == "" {
		refusal = "not a running owner card with a command"
	} else if m, err := hostrecipe.Verify(card.Command(), reg); err != nil {
		refusal = "not a registered recipe on the execution port: " + err.Error()
	} else {
		s.Logf("recipes: card %s is recipe %s (%s)", card.ID, m.Recipe.Name, m.Recipe.Class)
	}
	if refusal != "" {
		notStarted := false
		_ = s.Platform.Result(ctx, bearer, card.ID, Result{LeaseID: got.LeaseID, Started: &notStarted, Refusal: refusal})
		s.Logf("recipes: card %s not run: %s", card.ID, refusal)
		return
	}
	period := time.Duration(got.HeartbeatSeconds) * time.Second
	if period <= 0 {
		period = 20 * time.Second
	}
	s.wg.Add(1)
	s.execute(card.ID, got.LeaseID, card.Command(), bearer, "", period)
}
