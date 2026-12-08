package clusterops

import "github.com/weitingzhao/bifrost-platform/api/internal/cluster"

// Ops is compute's cluster write layer, bound to cluster once at start-up.
// It keeps no state: everything it acts on is the Service it is given.
type Ops struct{}

// New is compute's cluster write layer.
func New() *Ops { return &Ops{} }

// ClusterPort is what cluster.BindClusterOps takes.
func (o *Ops) ClusterPort() cluster.ClusterOps {
	return cluster.ClusterOps{
		RolloutRestart: RolloutRestart,
		Scale:          Scale,

		HandleTriggerPostgresBackup:     HandleTriggerPostgresBackup,
		HandleRepairPostgresWalStore:    HandleRepairPostgresWalStore,
		HandleSweepExpiredFailedBackups: HandleSweepExpiredFailedBackups,
		HandleEnsureBifrost:             HandleEnsureBifrost,
		HandleRolloutRestart:            HandleRolloutRestart,
		HandleScale:                     HandleScale,
		HandleDeletePod:                 HandleDeletePod,
		HandleCordonNode:                HandleCordonNode,
		HandleLabelNode:                 HandleLabelNode,
		HandleUncordonNode:              HandleUncordonNode,
		HandleDrainNode:                 HandleDrainNode,
	}
}
