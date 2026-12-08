package cluster

import (
	"context"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
)

// What the compute domain's cluster write layer (package clusterops, moved
// out of this package on 2026-12-08) runs through: the Kubernetes clients,
// the pod exec, the MinIO backend, the D10 scale guard. They know clients,
// pods and CRDs, nothing of compute.

// DynamicClient is the CRD client (CNPG Backups and Clusters).
func (s *Service) DynamicClient() (dynamic.Interface, error) { return s.buildDynamicClient() }

// KubeconfigPath is the cluster entry's kubeconfig; empty without an entry.
func (s *Service) KubeconfigPath() string { return s.kubeconfigPath() }

// PodExec is the pod exec a test injected (SetPodExecForTest), or nil.
func (s *Service) PodExec() PodExecFunc { return s.podExec() }

// ExecViaAPI runs a command in a pod's container through the API server.
func (s *Service) ExecViaAPI(ctx context.Context, namespace, pod, container string, command ...string) (string, error) {
	return s.execViaAPI(ctx, namespace, pod, container, command...)
}

// MinioBackend says where the backup MinIO behind Service data/minio runs.
type MinioBackend = minioBackend

// ResolveMinioBackend reads Service data/minio and, when it points outside
// the cluster, probes the MinIO there.
func (s *Service) ResolveMinioBackend(ctx context.Context, clientset kubernetes.Interface) MinioBackend {
	return s.resolveMinioBackend(ctx, clientset)
}

// SetMinioHealthProbeForTest replaces the HTTP check of an external MinIO
// (unit tests only).
func (s *Service) SetMinioHealthProbeForTest(fn func(ctx context.Context, endpoint string) (int, error)) {
	s.minioHealthProbe = fn
}

// RefuseDaemonScaleUp is the D10 guard of a scale (d10_scale.go): an error for
// every replica increase of Deployment "daemon" while D10 is not UNLOCKED.
func (s *Service) RefuseDaemonScaleUp(name string, current, requested int32) error {
	return s.refuseDaemonScaleUp(name, current, requested)
}

// StringFromUnstructured is the string at fields of obj, or "".
func StringFromUnstructured(obj *unstructured.Unstructured, fields ...string) string {
	return stringFromUnstructured(obj, fields...)
}
