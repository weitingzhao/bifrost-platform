package deliveryapi

import (
	"context"
	"sync"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

// tektonPipelines is the API resource of a Tekton Pipeline.
var tektonPipelines = schema.GroupVersionResource{Group: "tekton.dev", Version: "v1", Resource: "pipelines"}

// landingReposTTL is how long one read of the landing pipeline answers.
const landingReposTTL = time.Minute

// LandingReposFromCluster reads the repositories the landing pipeline lands
// from the Pipeline the cluster runs (its LANDING_REPOS), at most once a
// minute: what lands is what that object says, the same value the landing
// itself reads. dyn and namespace are read at each call.
func LandingReposFromCluster(dyn func() (dynamic.Interface, error), namespace func() string, now func() time.Time) func(context.Context) ([]deliveryview.LandingRepo, error) {
	var mu sync.Mutex
	var kept []deliveryview.LandingRepo
	var at time.Time
	return func(ctx context.Context) ([]deliveryview.LandingRepo, error) {
		mu.Lock()
		if kept != nil && now().Sub(at) < landingReposTTL {
			out := kept
			mu.Unlock()
			return out, nil
		}
		mu.Unlock()
		client, err := dyn()
		if err != nil {
			return nil, err
		}
		obj, err := client.Resource(tektonPipelines).Namespace(namespace()).Get(ctx, deliveryview.LandPipeline, metav1.GetOptions{})
		if err != nil {
			return nil, err
		}
		repos, err := deliveryview.LandingReposOf(obj.Object)
		if err != nil {
			return nil, err
		}
		mu.Lock()
		kept, at = repos, now()
		mu.Unlock()
		return repos, nil
	}
}
