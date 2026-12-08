package delivery

import (
	"context"
	"sort"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// LandOrDeliverRunsInFlight names the unfinished PipelineRuns of the
// pipelines namespace (cicd) whose Pipeline is a land or deliver Pipeline,
// by the same kind rule as GET /delivery/pipelines (pipelineKind) and the
// same "finished" rule as the release context. The k3s service restart
// (computenodes, question:296) waits for it to be empty so no landing or
// delivery loses a node under it.
func (s *Service) LandOrDeliverRunsInFlight(ctx context.Context) ([]string, error) {
	runs, err := s.PipelineRunObservations(ctx)
	if err != nil {
		return nil, err
	}
	return landOrDeliverInFlight(runs), nil
}

// LandOrDeliverRunsInFlight exposes the service's read to wiring.
func (h *Handler) LandOrDeliverRunsInFlight(ctx context.Context) ([]string, error) {
	return h.svc.LandOrDeliverRunsInFlight(ctx)
}

// landOrDeliverInFlight is "<run> (<pipeline>)" of each run that has not
// finished and whose Pipeline (tekton.dev/pipeline label, else
// spec.pipelineRef.name, with the run's labels, which Tekton copies from its
// Pipeline) is of kind land or deliver; sorted.
func landOrDeliverInFlight(runs []unstructured.Unstructured) []string {
	out := []string{}
	for i := range runs {
		run := &runs[i]
		if finished(run) {
			continue
		}
		pipeline := run.GetLabels()["tekton.dev/pipeline"]
		if pipeline == "" {
			pipeline, _, _ = unstructured.NestedString(run.Object, "spec", "pipelineRef", "name")
		}
		kind, _, _ := pipelineKind(pipeline, run.GetLabels())
		if kind == PipelineKindLand || kind == PipelineKindDeliver {
			out = append(out, run.GetName()+" ("+pipeline+")")
		}
	}
	sort.Strings(out)
	return out
}
