package ciscore

import (
	"context"
	"reflect"
	"strings"
	"testing"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// The scored landing table is held to the repository registry: a ready
// repository the table lacks, a table row the registry lacks, and a table
// row the registry has retired are each named.
//
// 决定 2026-12-01：新仓库 CI 照模板生成（R0C）
func TestCheckRegistryNamesWhatEachSideLacks(t *testing.T) {
	reg := Registry{Measured: true, Rows: []RegistryRow{
		{Name: "bifrost-platform", Tier: "foundation", Ready: true},
		{Name: "bifrost-engine", Tier: "product", Ready: true},
		{Name: "bifrost-finance", Tier: "product", Ready: true},
		{Name: "bifrost-old", Tier: "retired", Ready: true},
		{Name: "bifrost-research", Tier: "product"},
		{Name: "bifrost-gone", Tier: "retired"},
	}}
	repos := []RepoPipeline{
		{"bifrost-platform", "bifrost-ci-platform"},
		{"bifrost-engine", "bifrost-ci-engine"},
		{"bifrost-trade-infra", "bifrost-ci-infra"},
		{"bifrost-gone", "bifrost-ci-gone"},
	}
	got := checkRegistry(reg, repos, true)
	want := &RegistryCheck{
		Measured:             true,
		ReadyNotLanding:      []string{"bifrost-finance"},
		LandingNotRegistered: []string{"bifrost-trade-infra"},
		LandingRetired:       []string{"bifrost-gone"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v\nwant %+v", got, want)
	}
}

// Nothing is compared when the registry is not read yet or the scorecard
// fell back to the built-in pair; the note says which, and the lists are
// empty, not absent.
//
// 决定 2026-12-01：新仓库 CI 照模板生成（R0C）
func TestCheckRegistryComparesOnlyWhatWasRead(t *testing.T) {
	unread := checkRegistry(Registry{Note: "no round has kept the repository registry yet"}, Repos, true)
	if unread.Measured || !strings.Contains(unread.Note, "no round has kept") || unread.ReadyNotLanding == nil {
		t.Errorf("unread registry: %+v", unread)
	}
	reg := Registry{Measured: true, Rows: []RegistryRow{{Name: "bifrost-engine", Ready: true}}}
	builtin := checkRegistry(reg, Repos, false)
	if builtin.Measured || !strings.Contains(builtin.Note, "landing table was not read") || len(builtin.ReadyNotLanding) != 0 {
		t.Errorf("built-in pair: %+v", builtin)
	}
}

// ReadScorecard carries the check when the platform reads the registry, and
// leaves it out when it does not.
//
// 决定 2026-12-01：新仓库 CI 照模板生成（R0C）
func TestScorecardCarriesTheRegistryCheck(t *testing.T) {
	src := Source{
		Runs:        func(context.Context, string) ([]unstructured.Unstructured, error) { return nil, nil },
		Tasks:       func(context.Context, string) ([]unstructured.Unstructured, error) { return nil, nil },
		Declaration: func(context.Context, string) Declaration { return Declaration{} },
		Cleanup:     func(context.Context) (time.Time, error) { return time.Time{}, nil },
		Pipeline: func(context.Context, string) (*unstructured.Unstructured, error) {
			return landPipe(threeLanding), nil
		},
	}
	out, err := ReadScorecard(context.Background(), src, ciScoreNow)
	if err != nil || out.Registry != nil {
		t.Fatalf("no registry reader: %v %+v", err, out.Registry)
	}
	src.Registry = func() Registry {
		return Registry{Measured: true, Rows: []RegistryRow{
			{Name: "bifrost-engine", Ready: true}, {Name: "bifrost-platform", Ready: true},
			{Name: "bifrost-trade-infra", Ready: true}, {Name: "bifrost-finance", Ready: true},
		}}
	}
	out, err = ReadScorecard(context.Background(), src, ciScoreNow)
	if err != nil || out.Registry == nil || !out.Registry.Measured ||
		!reflect.DeepEqual(out.Registry.ReadyNotLanding, []string{"bifrost-finance"}) || len(out.Registry.LandingNotRegistered) != 0 {
		t.Fatalf("registry check: %v %+v", err, out.Registry)
	}
}
