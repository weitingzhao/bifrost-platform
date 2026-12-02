package cicddrift

import (
	"context"
	"fmt"
	"os"
	"path/filepath"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/gitread"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// InfraRepo is the repository whose k8s/cicd/ a pass reads.
const InfraRepo = "bifrost-trade-infra"

// PolicyConfigMap is the apply pipeline's copy of the actuation policy, and
// PolicyFile its key there and the platform's file name in its config directory.
const (
	PolicyConfigMap = "bifrost-actuation-policy"
	PolicyFile      = "actuation-policy.yaml"
)

// resources are the API resources of the compared kinds.
var resources = map[string]schema.GroupVersionResource{
	"Pipeline": {Group: "tekton.dev", Version: "v1", Resource: "pipelines"},
	"Task":     {Group: "tekton.dev", Version: "v1", Resource: "tasks"},
	"CronJob":  {Group: "batch", Version: "v1", Resource: "cronjobs"},
}

var configMaps = schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}

// Deps is what the platform lends a pass: Gitea through the shared tree
// reader, the cluster read-only, the pipelines namespace, the platform's
// config directory and the ledger.
type Deps struct {
	Trees     *gitread.Trees
	Dynamic   func() (dynamic.Interface, error)
	Namespace string
	ConfigDir string
	DB        func() eventlog.DB
}

// Start runs passes in the background until ctx ends.
func Start(ctx context.Context, d Deps) {
	src := d.Source()
	safego.Go("cicd-drift", func() { src.Run(ctx) })
}

// Source is the pass's reads over d.
func (d Deps) Source() Source {
	return Source{
		MainHead:  func(ctx context.Context) (string, error) { return d.Trees.MainHead(ctx, InfraRepo) },
		Files:     d.files,
		Live:      d.live,
		Namespace: d.Namespace,
		Policies:  d.policies,
		DB:        d.DB,
	}
}

func (d Deps) files(ctx context.Context, commit string) (map[string][]byte, error) {
	listing, err := d.Trees.Listing(ctx, InfraRepo, commit)
	if err != nil {
		return nil, err
	}
	out := map[string][]byte{}
	for p, e := range listing {
		if e.Type != "blob" || !Wanted(p) {
			continue
		}
		raw, err := d.Trees.Blob(ctx, InfraRepo, e.SHA)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", p, err)
		}
		out[p] = raw
	}
	return out, nil
}

func (d Deps) live(ctx context.Context) ([]Live, error) {
	dyn, err := d.Dynamic()
	if err != nil {
		return nil, err
	}
	ctx = kubemetrics.WithSite(ctx, "cicd-drift")
	var out []Live
	for kind, gvr := range resources {
		list, err := dyn.Resource(gvr).Namespace(d.Namespace).List(ctx, metav1.ListOptions{})
		if err != nil {
			return nil, fmt.Errorf("list %s: %w", gvr.Resource, err)
		}
		for _, item := range list.Items {
			out = append(out, Live{Kind: kind, Name: item.GetName(), Object: item.Object})
		}
	}
	return out, nil
}

func (d Deps) policies(ctx context.Context) ([]byte, []byte, error) {
	platform, err := os.ReadFile(filepath.Join(d.ConfigDir, PolicyFile))
	if err != nil {
		return nil, nil, err
	}
	dyn, err := d.Dynamic()
	if err != nil {
		return nil, nil, err
	}
	cm, err := dyn.Resource(configMaps).Namespace(d.Namespace).Get(kubemetrics.WithSite(ctx, "cicd-drift"), PolicyConfigMap, metav1.GetOptions{})
	if err != nil {
		return nil, nil, err
	}
	data, _ := cm.Object["data"].(map[string]any)
	cicd, ok := data[PolicyFile].(string)
	if !ok {
		return nil, nil, fmt.Errorf("configmap %s has no %s", PolicyConfigMap, PolicyFile)
	}
	return []byte(cicd), platform, nil
}
