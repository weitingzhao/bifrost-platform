package cluster

import (
	"context"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	"os"
	"sync"

	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
)

type Service struct {
	// listCache shares cluster-wide lists between requests (list_cache.go).
	listOnce  sync.Once
	listCache *listCache

	entry         *config.ClusterEntry
	clientFactory func() (kubernetes.Interface, string, error)
	execFunc      PodExecFunc
	// pools is the compute domain's pool evaluator (BindPools).
	pools PoolEvaluator
	// minioHealthProbe replaces the HTTP check of an external MinIO (unit tests only).
	minioHealthProbe func(ctx context.Context, endpoint string) (int, error)
	// dynamicFactory replaces the CRD client (unit tests only).
	dynamicFactory func() (dynamic.Interface, error)
	// opsContextPath is ops-context.yaml; the D10 status is read from
	// d10.yaml beside it. Empty means D10 stays BLOCKED: the guard fails closed.
	opsContextPath string
	// d10StatusFn overrides the D10 read (unit tests only).
	d10StatusFn func() string
	// appEnvs are the application environments from environments.yaml; the
	// probes iterate their namespaces and databases instead of Go literals.
	appEnvs []config.AppEnv
}

func NewService(entry *config.ClusterEntry) *Service {
	return &Service{entry: entry}
}

// SetAppEnvs tells the probes which application namespaces and databases exist.
func (s *Service) SetAppEnvs(envs []config.AppEnv) { s.appEnvs = envs }

// AppNamespaces lists the application namespaces, in environments.yaml order.
func (s *Service) AppNamespaces() []string {
	out := make([]string, 0, len(s.appEnvs))
	for _, e := range s.appEnvs {
		out = append(out, e.Namespace)
	}
	return out
}

// SetClientFactoryForTest injects a fake kubernetes client (unit tests only).
func (s *Service) SetClientFactoryForTest(factory func() (kubernetes.Interface, string, error)) {
	s.clientFactory = factory
}

// SetDynamicFactoryForTest injects a fake dynamic client (unit tests only).
func (s *Service) SetDynamicFactoryForTest(factory func() (dynamic.Interface, error)) {
	s.dynamicFactory = factory
}

// SetOpsContextPath is ops-context.yaml; the D10 scale guard reads d10.yaml
// beside it.
func (s *Service) SetOpsContextPath(path string) {
	s.opsContextPath = path
}

func (s *Service) Entry() *config.ClusterEntry {
	return s.entry
}

func (s *Service) kubeconfigPath() string {
	if s.entry == nil {
		return ""
	}
	return s.entry.KubeconfigPath()
}

// KubernetesClient exposes the cluster kube client for sibling packages (e.g. gitops P3 probe).
func (s *Service) KubernetesClient() (kubernetes.Interface, string, error) {
	return s.buildClient()
}

// RestConfig loads kubeconfig for dynamic clients (Argo CD Application CRDs).
func (s *Service) RestConfig() (*rest.Config, string, error) {
	path := s.kubeconfigPath()
	if path == "" {
		return nil, path, &ClientError{
			Reachability: probe.ReachFail,
			Detail:       "kubeconfig path not configured (set PLATFORM_KUBECONFIG)",
		}
	}
	if _, err := os.Stat(path); err != nil {
		if os.IsNotExist(err) {
			return nil, path, &ClientError{
				Reachability: probe.ReachFail,
				Detail:       fmt.Sprintf("kubeconfig not found: %s (run make k3s-fetch-kubeconfig)", path),
			}
		}
		return nil, path, &ClientError{
			Reachability: probe.ReachFail,
			Detail:       fmt.Sprintf("kubeconfig unreadable: %s", path),
		}
	}
	cfg, err := clientcmd.BuildConfigFromFlags("", path)
	if err != nil {
		return nil, path, &ClientError{
			Reachability: probe.ReachFail,
			Detail:       fmt.Sprintf("invalid kubeconfig %s: %v", path, err),
		}
	}
	return kubemetrics.Instrument(cfg), path, nil
}

func (s *Service) buildDynamicClient() (dynamic.Interface, error) {
	if s.dynamicFactory != nil {
		return s.dynamicFactory()
	}
	cfg, _, err := s.RestConfig()
	if err != nil {
		return nil, err
	}
	return dynamic.NewForConfig(cfg)
}

func (s *Service) buildClient() (kubernetes.Interface, string, error) {
	if s.clientFactory != nil {
		return s.clientFactory()
	}
	path := s.kubeconfigPath()
	if path == "" {
		return nil, path, &ClientError{
			Reachability: probe.ReachFail,
			Detail:       "kubeconfig path not configured (set PLATFORM_KUBECONFIG)",
		}
	}
	if _, err := os.Stat(path); err != nil {
		if os.IsNotExist(err) {
			return nil, path, &ClientError{
				Reachability: probe.ReachFail,
				Detail:       fmt.Sprintf("kubeconfig not found: %s (run make k3s-fetch-kubeconfig)", path),
			}
		}
		return nil, path, &ClientError{
			Reachability: probe.ReachFail,
			Detail:       fmt.Sprintf("kubeconfig unreadable: %s", path),
		}
	}

	cfg, err := clientcmd.BuildConfigFromFlags("", path)
	if err != nil {
		return nil, path, &ClientError{
			Reachability: probe.ReachFail,
			Detail:       fmt.Sprintf("invalid kubeconfig %s: %v", path, err),
		}
	}
	kubemetrics.Instrument(cfg)

	clientset, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		return nil, path, &ClientError{
			Reachability: probe.ReachFail,
			Detail:       fmt.Sprintf("kubernetes client: %v", err),
		}
	}
	return clientset, path, nil
}
