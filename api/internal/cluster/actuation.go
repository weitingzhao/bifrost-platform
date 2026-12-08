package cluster

import (
	"context"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubeapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/resourceview"
	"io"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
)

// The workload and namespace actions (ensure namespaces, rollout restart,
// scale, pod delete) moved to the compute domain's package clusterops on
// 2026-12-08; RolloutRestart and Scale stay on Service as forwarders
// (cluster_ops.go). The pod log read stays here.

// The actuation shapes live in kubeapi (2026-11-19) so that other domains can
// name them without importing this package.
type (
	ActuationResponse     = kubeapi.ActuationResponse
	RolloutRestartRequest = kubeapi.RolloutRestartRequest
	ScaleRequest          = kubeapi.ScaleRequest
	LogsResponse          = kubeapi.LogsResponse
)

func (s *Service) PodLogs(ctx context.Context, namespace, name string, tailLines int64, container string) (LogsResponse, error) {
	if tailLines <= 0 {
		tailLines = 200
	}
	if tailLines > 2000 {
		tailLines = 2000
	}
	clientset, _, err := s.buildClient()
	if err != nil {
		return LogsResponse{}, err
	}
	req := clientset.CoreV1().Pods(namespace).GetLogs(name, &corev1.PodLogOptions{
		Container: container,
		TailLines: &tailLines,
	})
	stream, err := req.Stream(ctx)
	if err != nil {
		return LogsResponse{}, err
	}
	defer func() { _ = stream.Close() }()
	data, err := io.ReadAll(stream)
	if err != nil {
		return LogsResponse{}, err
	}
	return LogsResponse{Namespace: namespace, Pod: name, Container: container, TailLines: tailLines, Logs: string(data)}, nil
}

func deploymentWorkload(d appsv1.Deployment) WorkloadView {
	return WorkloadView(resourceview.Deployment(d, formatAge(d.CreationTimestamp.Time), podReachability))
}
