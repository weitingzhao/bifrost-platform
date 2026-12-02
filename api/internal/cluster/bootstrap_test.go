package cluster

import (
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// 2026-12-01, console survey: the console decided bootstrap was done from
// four namespaces it wrote in. The namespaces answer now says it, from
// clusters.yaml's bifrost_namespaces; the second case is the control.
func TestBootstrapListsTheMissingBifrostNamespaces(t *testing.T) {
	entry := &config.ClusterEntry{BifrostNamespaces: []string{"cicd", "monitoring", "bifrost-stg"}}
	got := bootstrapOf(entry, map[string]bool{"cicd": true, "monitoring": true})
	if got.Done || len(got.Missing) != 1 || got.Missing[0] != "bifrost-stg" {
		t.Fatalf("bootstrap = %+v", got)
	}
	if all := bootstrapOf(entry, map[string]bool{"cicd": true, "monitoring": true, "bifrost-stg": true}); !all.Done || len(all.Missing) != 0 {
		t.Fatalf("all present = %+v", all)
	}
}
