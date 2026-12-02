package cluster

import (
	"path/filepath"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
)

// The Redis instance list moved from a Go table to clusters.yaml (TD-606,
// 2026-12-02); this pins that the shipped file still lists one live
// instance per environment and that the per-environment rows follow it.
func TestRedisInstancesComeFromClustersYAML(t *testing.T) {
	t.Setenv("PLATFORM_CLUSTERS", "")
	file, _, err := config.LoadClusters(filepath.Join("..", "..", "..", "config"))
	if err != nil {
		t.Fatal(err)
	}
	ds := file.Clusters[0].Datastores
	if ds.RedisNamespace() != "data" || len(ds.Redis) == 0 {
		t.Fatalf("datastores = %+v", ds)
	}
	rows := buildRedisEnvEndpoints(ds.Redis, nil)
	envs := map[string]RedisEnvEndpointView{}
	for _, r := range rows {
		envs[r.Environment] = r
	}
	for _, env := range []string{"dev", "stg", "prod"} {
		r, ok := envs[env]
		if !ok || r.LiveService == "" || r.NetworkPolicy == "" {
			t.Fatalf("env %s row = %+v", env, r)
		}
	}
	if envs["dev"].QueueService != envs["dev"].LiveService {
		t.Fatalf("dev serves both roles from one instance: %+v", envs["dev"])
	}
	if envs["prod"].QueueService != "" || envs["prod"].QueueReach != probe.ReachDegraded {
		t.Fatalf("prod has no queue instance: %+v", envs["prod"])
	}
}

// A cluster whose config lists no Redis expects none.
func TestRedisDependenciesEmptyWithoutConfig(t *testing.T) {
	if got := RedisTargetDependencies(Snapshot{}); len(got) != 0 {
		t.Fatalf("got %d dependencies", len(got))
	}
}
