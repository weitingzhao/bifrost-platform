package evalreadings

import (
	"context"
	"strings"
)

// The steps of a ledger readout that read commits from Gitea (trailers,
// changed paths) cost seconds each on a cold trailer cache: on STG after a
// restart they took 4 to 13 s apiece and a weekly readout ran past its
// budget, though the page asked for none of their readings. A request that
// names its readings runs such a step only when it asks for a reading the
// step makes; a request that names none runs every step.

// giteaSteps is each Gitea-reading step and the name prefixes of the
// readings it makes (line_unknown_share is computed from line_ci_*;
// wall_blocks of kind refusal come from another step, which always runs;
// line_wall_blocks is summed from this step's wall_blocks; maturity_level
// reads post_release_rework of the window and of each of its last 14 days).
var giteaSteps = []struct {
	step     string
	prefixes []string
}{
	{"wall_blocks", []string{"wall_blocks", "line_wall_blocks"}},
	{"line_ci", []string{"line_ci_", "line_unknown_share"}},
	{"lane", []string{"lane_"}},
	{"fixes", []string{"post_release_fixes", "post_release_rework", "maturity_level"}},
	{"maturity", []string{"maturity_level"}},
	{"out_of_domain", []string{"line_out_of_domain"}},
}

type wantedKey struct{}

// withWanted makes the readouts under ctx skip the Gitea steps that make
// none of names; empty names keeps every step.
func withWanted(ctx context.Context, names map[string]bool) context.Context {
	if len(names) == 0 {
		return ctx
	}
	return context.WithValue(ctx, wantedKey{}, names)
}

// runsStep says whether the Gitea step named step runs under ctx.
func runsStep(ctx context.Context, step string) bool {
	names, _ := ctx.Value(wantedKey{}).(map[string]bool)
	if len(names) == 0 {
		return true
	}
	for _, g := range giteaSteps {
		if g.step != step {
			continue
		}
		for n := range names {
			for _, p := range g.prefixes {
				if strings.HasPrefix(n, p) {
					return true
				}
			}
		}
		return false
	}
	return true
}

// skippedSteps names the Gitea steps ctx skips, for the result cache's key:
// readouts that skip different steps hold different readings.
func skippedSteps(ctx context.Context) string {
	var skip []string
	for _, g := range giteaSteps {
		if !runsStep(ctx, g.step) {
			skip = append(skip, g.step)
		}
	}
	return strings.Join(skip, ",")
}

// wants says whether the request under ctx asked for the reading named name;
// a request that names none asks for all.
func wants(ctx context.Context, name string) bool {
	names, _ := ctx.Value(wantedKey{}).(map[string]bool)
	return len(names) == 0 || names[name]
}
