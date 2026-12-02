package cluster

import (
	"strings"
	"testing"

	appsv1 "k8s.io/api/apps/v1"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// 2026-12-02, hardcode scan: an absent embedded Deployment was reported as
// "removed — cutover complete", a claim nothing observed. It now says what
// was seen, and it is still not counted as an embedded instance in use.
func TestAnAbsentEmbeddedDeploymentIsReportedAsNotDeployed(t *testing.T) {
	snap := Snapshot{Environments: []config.AppEnv{{Namespace: "bifrost-stg"}}, Deployments: map[string]appsv1.Deployment{}}
	pg := embeddedPostgresProbe(snap)
	rd := embeddedRedisProbe(snap)
	for _, d := range []string{pg[0].Detail, rd[0].Detail} {
		if strings.Contains(d, "cutover") || !strings.Contains(d, "not deployed") {
			t.Errorf("detail %q", d)
		}
	}
}
