// Package clusterops is the compute domain's cluster write layer: node
// cordon, uncordon, drain and label; workload scale, rollout restart and pod
// delete; namespace ensure; the on-demand CNPG backup, the WAL store repair
// and the failed-backup sweep.
//
// It moved out of package cluster on 2026-12-08 (actuation.go,
// node_lifecycle.go, node_labels.go, the backup trigger of postgres_backup.go,
// postgres_wal_repair.go and the write handlers' bodies of handler.go),
// unchanged in behaviour. It imports cluster (foundation, the Kubernetes
// adapter) and runs its Kubernetes calls through it; cluster does not import
// this package. The server binds it to cluster
// (cluster.BindClusterOps(New().ClusterPort())), and cluster keeps the names
// the action wiring and the routes use (HandleScale, HandleDrainNode, ...)
// as forwarders, and RolloutRestart and Scale on its Service for the Kube
// ports of ibgateway and devsession. Unbound, the handlers answer 503 and
// RolloutRestart and Scale refuse.
//
// Contract (cluster.ClusterOps):
//
//   - Each handler records one audit entry (action, target, ok or failed,
//     message) for a request whose body it could read and did not refuse
//     before acting (label_node validates first), and answers the
//     ActuationResponse (LabelNodeResponse, PostgresWalRepairResponse,
//     FailedBackupSweepResponse for those three): 200, or 202 for the backup
//     trigger and the WAL repair; 502 on a cluster error; 400 for a body it
//     cannot read or a request it refuses before reaching the cluster.
//   - Scale refuses every replica increase of Deployment "daemon" while D10
//     is not UNLOCKED (cluster.Service.RefuseDaemonScaleUp); its message names
//     the replicas before as the way back.
//   - EnsureBifrostNamespaces creates only the named namespaces, each listed
//     under bifrost_namespaces; LabelNode touches only bifrost.io/ labels and
//     answers the values before and after.
//   - RepairPostgresWalStore never deletes a Backup; the sweep deletes only
//     bifrost-postgres Backups failed more than 30 days ago, and runs daily
//     in the workers role when PLATFORM_BACKUP_CR_SWEEP=1
//     (StartUpkeep).
//   - In the same role it keeps bifrost.io/postgres-role on the node of CNPG's
//     current primary, and changes nothing while CNPG is switching.
package clusterops
