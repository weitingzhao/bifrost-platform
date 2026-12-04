package actions

import (
	"context"
	"strings"
	"sync"
)

// DaemonReplicas, when set, returns the current desired replicas of Deployment
// "daemon" in namespace. known is false when the count cannot be read.
// A missing lookup fails closed: a daemon scale that might be a scale-up is tier X,
// so the direct endpoint still reaches the TD-222 D10 gate inside cluster.Scale.
var (
	daemonMu       sync.RWMutex
	daemonReplicas func(ctx context.Context, namespace string) (current int32, known bool)
)

// SetDaemonReplicas installs the replica lookup used to classify scale_deployment.
func SetDaemonReplicas(fn func(ctx context.Context, namespace string) (int32, bool)) {
	daemonMu.Lock()
	daemonReplicas = fn
	daemonMu.Unlock()
}

func lookupDaemon(ctx context.Context, namespace string) (int32, bool) {
	daemonMu.RLock()
	fn := daemonReplicas
	daemonMu.RUnlock()
	if fn == nil || strings.TrimSpace(namespace) == "" {
		return 0, false
	}
	return fn(ctx, namespace)
}

// powerOffTarget says which node is the on-demand compute node: only
// DaemonSets run on it, poweroff checks it is idle first and wake_compute_node
// (tier B) brings it back, so powering it off is undone within the hour.
var (
	powerOffMu     sync.RWMutex
	powerOffTarget func(name string) bool
)

// SetPowerOffTarget installs the on-demand compute node test used to classify
// poweroff_compute_node.
func SetPowerOffTarget(fn func(name string) bool) {
	powerOffMu.Lock()
	powerOffTarget = fn
	powerOffMu.Unlock()
}

// classifyPowerOff: the on-demand compute node is B (LAW-6 二: outside the
// list and undone within the hour; LAW-15 一's hardware is a machine joining
// or leaving, which this is not). Every other node, and any node while the
// test is not installed, stays D.
func classifyPowerOff(_ context.Context, params map[string]any) Tier {
	powerOffMu.RLock()
	fn := powerOffTarget
	powerOffMu.RUnlock()
	if fn != nil && fn(str(params["name"])) {
		return TierB
	}
	return TierD
}

// ScaleTier classifies scale_deployment.
// Daemon scale-up is X (D10). Scale-down and every other Deployment are C.
// When the current replica count is unknown and the request is above zero,
// the result is X so the caller does not replace the D10 gate with an approval check.
func ScaleTier(name string, requested, current int32, known bool) Tier {
	if strings.TrimSpace(name) != "daemon" {
		return TierB
	}
	if known && requested <= current {
		return TierC
	}
	if requested > 0 || (known && requested > current) {
		return TierX
	}
	return TierC
}

func classifyScale(ctx context.Context, params map[string]any) Tier {
	requested, ok := asInt32(params["replicas"])
	if !ok {
		// wall: action.scale_deployment.c law: LAW-6 guards: scaling a workload; adding daemon replicas is X (D10) revoke: when a scale is undone in one call and the platform records the old count (then B) reviewed: 2026-11-30 basis: wall_blocks blocks_as: action:scale_deployment
		return TierC
	}
	name := str(params["name"])
	current, known := int32(0), false
	if name == "daemon" {
		current, known = lookupDaemon(ctx, str(params["namespace"]))
	}
	return ScaleTier(name, requested, current, known)
}

// prodPipelines are the cicd Pipelines whose final tasks roll out or
// gitops-sync a production workload. Membership is this set, not a name suffix.
// Image-build, CI, and staging deliver pipelines are absent (tier B).
//
// Read from `kubectl -n cicd get pipelines` on 2026-10-07:
//   - bifrost-deliver-prod rolls out namespace bifrost-prod and syncs Application bifrost-prod
//   - bifrost-deliver-platform-prod rolls out namespace bifrost-platform-prod and syncs Application bifrost-platform-prod
//   - bifrost-deliver-research syncs Application bifrost-research and rolls out namespace research (Research's only environment)
//   - bifrost-deliver-platform and bifrost-deliver-stg keep the task defaults bifrost-platform-stg and bifrost-stg
//   - bifrost-build-*, bifrost-ci-*, bifrost-clone-frontend-smoke, and bifrost-smoke do not roll out a workload
var prodPipelines = map[string]struct{}{
	"bifrost-deliver-prod":          {},
	"bifrost-deliver-platform-prod": {},
	"bifrost-deliver-research":      {},
}

// ProdPipeline reports whether name changes a production workload.
func ProdPipeline(name string) bool {
	_, ok := prodPipelines[strings.ToLower(strings.TrimSpace(name))]
	return ok
}

// ProdApp is the LANE-B1 rule for Argo applications aimed at PROD.
// A name is PROD when it is "prod", starts with "prod-", ends with "-prod",
// or contains "-prod-" as a segment.
func ProdApp(name string) bool {
	n := strings.ToLower(strings.TrimSpace(name))
	return n == "prod" || strings.HasPrefix(n, "prod-") || strings.HasSuffix(n, "-prod") || strings.Contains(n, "-prod-")
}

// RestartTier is B in every namespace: a rollout restart brings the same
// spec back and is undone by itself (LAW-6 二; decision #783, wall:122 made
// the PROD and data namespaces B too).
func RestartTier(_ string) Tier {
	return TierB
}

func asInt32(v any) (int32, bool) {
	switch n := v.(type) {
	case int:
		return int32(n), true
	case int32:
		return n, true
	case int64:
		return int32(n), true
	case float64:
		if n != float64(int64(n)) {
			return 0, false
		}
		return int32(n), true
	case jsonNumber:
		i, err := n.Int64()
		if err != nil {
			return 0, false
		}
		return int32(i), true
	default:
		return 0, false
	}
}

// jsonNumber is a tiny alias so classify.go does not need to import encoding/json
// only for the type switch. The real json.Number is handled in normalize.go.
type jsonNumber interface {
	Int64() (int64, error)
}
