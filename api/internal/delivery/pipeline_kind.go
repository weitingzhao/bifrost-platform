package delivery

import (
	"strings"
	"sync/atomic"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// What each Pipeline of GET /delivery/pipelines is for, so a reader does not
// guess it from the name: its kind, read from the Pipeline's purpose label
// and, only when it has none, from its name.

// Pipeline kinds.
const (
	PipelineKindCI      = "ci"
	PipelineKindLand    = "land"
	PipelineKindDeliver = "deliver"
	PipelineKindBuild   = "build"
	PipelineKindOther   = "other"
)

// Where a kind came from.
const (
	KindFromLabel = "label"
	KindFromName  = "name"
)

const (
	// purposeLabel is the label on a Pipeline that says what it is for.
	purposeLabel = "bifrost.io/purpose"
	// repoLabel is the label on a Pipeline that names the repository its
	// revision is of; it wins over the one read from the spec.
	repoLabel = "bifrost.io/repo"
)

// purposeKinds is the kind of each purpose label value. A new purpose is
// one more row; a value not here is PipelineKindOther, with the value shown
// as it is.
var purposeKinds = map[string]string{
	"ci":                    PipelineKindCI,
	"ci-gate":               PipelineKindCI,
	"ci-cache":              PipelineKindOther,
	"landing":               PipelineKindLand,
	"platform-deliver":      PipelineKindDeliver,
	"platform-deliver-prod": PipelineKindDeliver,
	"prod-deliver":          PipelineKindDeliver,
	"stg-deliver":           PipelineKindDeliver,
	"deliver-research":      PipelineKindDeliver,
	"plugin-build":          PipelineKindBuild,
	"stg-build":             PipelineKindBuild,
	"dagster-build":         PipelineKindBuild,
	"pine-build":            PipelineKindBuild,
	"ci-tools-build":        PipelineKindBuild,
	"cicd-smoke":            PipelineKindOther,
}

// nameKinds is the kind of a Pipeline with no purpose label, by its name:
// the first row that matches wins (exact, else prefix); none is
// PipelineKindOther.
var nameKinds = []struct {
	name   string
	prefix bool
	kind   string
}{
	{"bifrost-ci-cache-", true, PipelineKindOther},
	{"bifrost-ci-", true, PipelineKindCI},
	{"bifrost-land", false, PipelineKindLand},
	{"bifrost-deliver-", true, PipelineKindDeliver},
	{"bifrost-build-", true, PipelineKindBuild},
}

// pipelineKind is the kind of a Pipeline, where it came from, and its
// purpose label value (empty when it has none).
func pipelineKind(name string, labels map[string]string) (kind, from, purpose string) {
	if purpose, ok := labels[purposeLabel]; ok && strings.TrimSpace(purpose) != "" {
		if kind, known := purposeKinds[purpose]; known {
			return kind, KindFromLabel, purpose
		}
		return PipelineKindOther, KindFromLabel, purpose
	}
	for _, row := range nameKinds {
		if name == row.name || (row.prefix && strings.HasPrefix(name, row.name)) {
			return row.kind, KindFromName, ""
		}
	}
	return PipelineKindOther, KindFromName, ""
}

// LandedRepo is a repository the landing Pipeline lands and the CI pipeline
// that tests it.
type LandedRepo struct {
	Repo       string `json:"repo"`
	CIPipeline string `json:"ci_pipeline"`
}

// LandingReposReader reads the repositories a landing Pipeline lands, whole
// or not at all. The reading is verification's (its landing table); the
// server binds it (server/delivery_ports.go).
type LandingReposReader func(pipe *unstructured.Unstructured) ([]LandedRepo, error)

var landingReposReader atomic.Pointer[LandingReposReader]

// BindLandingRepos sets the reader of the landing table. It is called once,
// at start-up. Unbound: a land Pipeline shows no lands and says why.
func BindLandingRepos(r LandingReposReader) { landingReposReader.Store(&r) }

const errLandsUnbound = "the landing table is not wired on this platform (delivery.BindLandingRepos)"

// classifyPipeline sets view's kind, its purpose, and what follows from the
// kind: the repository of a CI Pipeline's revision from its repo label, and
// the repositories a land Pipeline lands.
func classifyPipeline(view *PipelineView, item *unstructured.Unstructured) {
	labels := item.GetLabels()
	view.Kind, view.KindFrom, view.Purpose = pipelineKind(item.GetName(), labels)
	switch view.Kind {
	case PipelineKindCI:
		if repo := strings.TrimSpace(labels[repoLabel]); repo != "" {
			view.RevisionRepo = repo
		}
	case PipelineKindLand:
		read := landingReposReader.Load()
		if read == nil {
			view.LandsError = errLandsUnbound
			return
		}
		lands, err := (*read)(item)
		if err != nil {
			view.LandsError = err.Error()
			return
		}
		view.Lands = lands
	}
}
