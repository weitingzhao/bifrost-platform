package approvals

import (
	"fmt"
	"os"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/hostrecipe"
)

// Recipe cards (LAW-6 七 ①; the reversible class LAW-6 一). An
// owner_run_command card whose command is exactly a registered node-run host
// recipe (hostrecipe.Verify against the platform's own register) of a class
// switched on here is approved by the platform when it is created: no push,
// no code. Only the execution port's recipe token (principal recipeExecutor)
// claims such cards, and the port verifies the same bytes against its own
// register before it runs them without a code; anything that does not verify
// there waits for the Owner as before.
//
// No register file, or no class switched on: nothing changes.

// recipeExecutor is the token name of the execution port's recipe loop. It
// claims only cards the platform approved as recipes.
const recipeExecutor = "recipe-exec"

type recipeSet struct {
	reg     *hostrecipe.Register
	classes map[string]bool
}

// LoadHostRecipes reads the register (the output of `node-run.sh recipes`) at
// path and switches on the classes named in classes (comma separated,
// read-only and/or reversible). An empty path or empty classes turns recipe
// cards off. A register that does not parse is an error and leaves them off.
func (s *Service) LoadHostRecipes(path, classes string) error {
	s.mu.Lock()
	s.recipes = nil
	s.mu.Unlock()
	path, classes = strings.TrimSpace(path), strings.TrimSpace(classes)
	if path == "" || classes == "" {
		return nil
	}
	on := map[string]bool{}
	for _, c := range strings.Split(classes, ",") {
		c = strings.TrimSpace(c)
		if c != hostrecipe.ClassReadOnly && c != hostrecipe.ClassReversible {
			return fmt.Errorf("host recipe class %q: want read-only or reversible", c)
		}
		on[c] = true
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("host recipe register: %w", err)
	}
	reg, err := hostrecipe.ParseRegister(string(raw))
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.recipes = &recipeSet{reg: reg, classes: on}
	s.mu.Unlock()
	return nil
}

// recipeOf is the registered recipe the command is exactly, when its class is
// switched on.
func (s *Service) recipeOf(command string) (hostrecipe.Match, bool) {
	s.mu.Lock()
	set := s.recipes
	s.mu.Unlock()
	if set == nil {
		return hostrecipe.Match{}, false
	}
	m, err := hostrecipe.Verify(command, set.reg)
	if err != nil || !set.classes[m.Recipe.Class] {
		return hostrecipe.Match{}, false
	}
	return m, true
}
