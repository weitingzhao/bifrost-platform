package server

import (
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"context"
	"fmt"
	computeassembly "github.com/weitingzhao/bifrost-platform/api/internal/compute/assembly"
	"net/http"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"

	"github.com/weitingzhao/bifrost-platform/api/internal/actions"
	"github.com/weitingzhao/bifrost-platform/api/internal/delivery"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/threadinbox"
)

// The delivery domain reaches verification's readings of CI runs (cirunview)
// and of unit plans (unitexec) through ports it declares
// (delivery/verification_ports.go); this binds them. Until 2026-11-21
// delivery imported both packages.
//
// The binding is an init of this package and not a line of New: it holds
// functions only, the same for every server, and the server's tests build
// delivery services of their own (delivery.NewHandlerForTest).
func init() {
	bindDeliveryVerification()
	bindDeliveryPlacement()
	// The release window queue's thread addresses are the coordination
	// domain's (threadinbox); delivery declares the port (window_queue.go).
	delivery.SetThreadRecipient(threadinbox.Recipient)
	// The approvals domain's action runner; delivery declares the port
	// (approvals_ports.go). Until 2026-11-22 delivery imported actions.
	delivery.BindActionRuns(delivery.ActionRuns{
		AttemptName: func(ctx context.Context, base string) (string, bool) {
			att, ok := actions.CreateAttemptFrom(ctx)
			if !ok {
				return "", false
			}
			return actions.ObjectName(base, att), true
		},
		IdentityAnnotations: actions.IdentityAnnotations,
		ObjectExists:        actions.ObjectExists,
		ClassifyCreate:      actions.ClassifyCreate,
		IsUncertain:         actions.IsUncertain,
		NotRecordedHeader:   actions.NotRecordedHeader,
	})
	// Which Argo CD applications are PROD is the actions catalog's one rule;
	// the gitops read says it per application (gitops.BindProdApp).
	deliveryassembly.BindProdApp(actions.ProdApp)
}

func bindDeliveryVerification() {
	delivery.BindCIRunReadings(delivery.CIRunReadings{
		TaskRunState: verificationassembly.CIRunViewTaskRunState,
		PipelineTask: verificationassembly.CIRunViewPipelineTask,
		RunObservation: func(obj unstructured.Unstructured, pipelineName string) delivery.PipelineRunView {
			return delivery.PipelineRunView(verificationassembly.CIRunViewPipelineRunObservation(obj, pipelineName))
		},
		RunStartedAt: func(view delivery.PipelineRunView) int64 {
			return verificationassembly.CIRunViewPipelineRunStartedAt(verificationassembly.CIRunViewPipelineObservation(view))
		},
		TaskRunFacts: func(obj unstructured.Unstructured, run string) delivery.TaskRunFacts {
			t := verificationassembly.CIRunViewTaskTiming(obj, run)
			return delivery.TaskRunFacts{Name: t.Name, Task: t.Task, Status: t.Status, Finished: t.Finished, Results: fmt.Sprint(t.Results), Steps: len(t.Steps)}
		},
		ReadRunSteps: func(ctx context.Context, client func() (dynamic.Interface, error), clusterID, namespace, runName string, tasks delivery.TaskRead) delivery.PipelineRunStepsResponse {
			return verificationassembly.CIRunViewReadRunStepsVia(ctx, client, clusterID, namespace, runName, verificationassembly.CIRunViewTaskRead(tasks))
		},
		UnitTaskRuns: verificationassembly.CIRunViewUnitTaskRuns,
		NewTimings:   func() delivery.TimingsReader { return &deliveryTimings{} },
	})
	// The landing table of GET /delivery/pipelines is verification's
	// reading (ciscore); delivery declares the port (pipeline_kind.go).
	delivery.BindLandingRepos(func(pipe *unstructured.Unstructured) ([]delivery.LandedRepo, error) {
		repos, err := verificationassembly.CIScoreLandingRepos(pipe)
		if err != nil {
			return nil, err
		}
		out := make([]delivery.LandedRepo, 0, len(repos))
		for _, r := range repos {
			out = append(out, delivery.LandedRepo{Repo: r.Repo, CIPipeline: r.Pipeline})
		}
		return out, nil
	})
	// The ready queue reads the same table through the same reading; its
	// port is agentrt/deliveryapi/landing_repos.go.
	deliveryassembly.APIBindLandingTable(func(pipe *unstructured.Unstructured) ([]deliveryassembly.ViewLandingRepo, error) {
		repos, err := verificationassembly.CIScoreLandingRepos(pipe)
		if err != nil {
			return nil, err
		}
		out := make([]deliveryassembly.ViewLandingRepo, 0, len(repos))
		for _, r := range repos {
			out = append(out, deliveryassembly.ViewLandingRepo{Name: r.Repo, CIPipeline: r.Pipeline})
		}
		return out, nil
	})
	delivery.BindUnitTaskReadings(delivery.UnitTaskReadings{
		PlanOfSelector: verificationassembly.UnitExecPlanOfSelector,
		CompareKey:     verificationassembly.UnitExecCompareKey,
	})
}

// deliveryTimings is cirunview's timings cache behind delivery.TimingsReader.
type deliveryTimings struct{ cache verificationassembly.CIRunViewTimingsCache }

func (t *deliveryTimings) Serve(w http.ResponseWriter, r *http.Request, pipeline string, src delivery.TimingsSource) {
	t.cache.Serve(w, r, pipeline, verificationassembly.CIRunViewTimingsSource(src))
}

// bindDeliveryPlacement binds compute's node placement (placement) to the
// port delivery declares (delivery/placement_ports.go): the label of each
// node role delivery names, the choice, and the build pool check. Until
// 2026-11-21 delivery imported placement and named its label rules.
func bindDeliveryPlacement() {
	delivery.BindPlacementReadings(delivery.PlacementReadings{
		HostIDLabel: computeassembly.PlacementHostIDLabel,
		RoleLabel: func(role delivery.NodeRole) (string, string, bool) {
			r, ok := deliveryNodeRoles[role]
			return r.Key, r.Value, ok
		},
		Place: func(ctx context.Context, clientset func() (kubernetes.Interface, error), metrics delivery.NodeMetricsReader, task delivery.TaskProfile, current string) (delivery.BuildPlacement, bool) {
			t, err := placementTask(task)
			if err != nil {
				if metrics == nil {
					return delivery.BuildPlacement{}, false
				}
				return delivery.BuildPlacement{Why: "not placed: " + err.Error()}, true
			}
			var read computeassembly.PlacementNodeMetricsReader
			if metrics != nil {
				read = placementNodeMetrics(metrics)
			}
			p, placed := computeassembly.PlacementPlacer{Clientset: clientset, Metrics: read}.Place(ctx, t, current)
			return delivery.BuildPlacement(p), placed
		},
		CIPreflightReason: func(nodes []delivery.NodeInput) string {
			in := make([]computeassembly.PlacementNodeInput, len(nodes))
			for i, n := range nodes {
				in[i] = computeassembly.PlacementNodeInput{Name: n.Name, Architecture: n.Architecture, WorkloadLabel: n.WorkloadLabel, Reachability: n.Reachability}
			}
			return computeassembly.PlacementCIPreflightReason(in)
		},
	})
}

// deliveryNodeRoles are the labels of the node roles delivery names.
var deliveryNodeRoles = map[delivery.NodeRole]computeassembly.PlacementLabelRule{
	delivery.NodeEtcd:            computeassembly.PlacementEtcdNode,
	delivery.NodeDatabasePrimary: computeassembly.PlacementPostgresPrimary,
}

// placementTask is delivery's task in placement's words; a role with no
// label is an error, never a rule dropped.
func placementTask(t delivery.TaskProfile) (computeassembly.PlacementTaskProfile, error) {
	out := computeassembly.PlacementTaskProfile{DiskHeavy: t.DiskHeavy, MaxDiskTier: t.MaxDiskTier, CPUCores: t.CPUCores, MemoryBytes: t.MemoryBytes,
		MinAvailableMemory: t.MinAvailableMemory, Spread: t.Spread}
	for _, role := range t.ExcludeNodes {
		r, ok := deliveryNodeRoles[role]
		if !ok {
			return out, fmt.Errorf("node role %q has no label", role)
		}
		out.ExcludeLabels = append(out.ExcludeLabels, r)
	}
	return out, nil
}

// placementNodeMetrics reads delivery's metrics reader as placement's.
func placementNodeMetrics(read delivery.NodeMetricsReader) computeassembly.PlacementNodeMetricsReader {
	return func(ctx context.Context) (map[string]computeassembly.PlacementNodeMetrics, error) {
		m, err := read(ctx)
		if m == nil {
			return nil, err
		}
		out := make(map[string]computeassembly.PlacementNodeMetrics, len(m))
		for k, v := range m {
			out[k] = computeassembly.PlacementNodeMetrics(v)
		}
		return out, err
	}
}

// deliveryNodeMetrics reads placement's metrics reader (the server's
// Prometheus reading) as delivery's.
func deliveryNodeMetrics(read computeassembly.PlacementNodeMetricsReader) delivery.NodeMetricsReader {
	return func(ctx context.Context) (map[string]delivery.NodeMetrics, error) {
		m, err := read(ctx)
		if m == nil {
			return nil, err
		}
		out := make(map[string]delivery.NodeMetrics, len(m))
		for k, v := range m {
			out[k] = delivery.NodeMetrics(v)
		}
		return out, err
	}
}
