package server

import (
	"github.com/go-chi/chi/v5"
	computeassembly "github.com/weitingzhao/bifrost-platform/api/internal/compute/assembly"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
	tenantassembly "github.com/weitingzhao/bifrost-platform/api/internal/tenant/assembly"
)

// mountCluster registers the cluster package's routes (foundation's
// Kubernetes adapter; the node power routes forward to compute's
// computenodes since 2026-11-19, the other write routes to compute's
// clusterops since 2026-12-08). Moved from Router on 2026-11-16, unchanged.
func (s *Server) mountCluster(r chi.Router) {
	r.Route("/cluster", func(r chi.Router) {
		r.Get("/", s.cluster.HandleSummary)
		r.Get("/nodes", s.cluster.HandleNodes)
		r.Get("/governance", s.cluster.HandleGovernance)
		r.Get("/service-readiness", s.cluster.HandleServiceReadiness)
		r.Get("/postgres", s.cluster.HandlePostgresStatus)
		r.Get("/postgres/backup-status", s.cluster.HandlePostgresBackupStatus)
		r.Get("/data-freshness", s.dataclone.HandleDataFreshness)
		r.Get("/data-clone", s.dataclone.HandleDataCloneList)
		r.Get("/data-clone/schedule", s.dataclone.HandleDataCloneScheduleGet)
		r.Get("/data-clone/{id}", s.dataclone.HandleDataCloneStatus)
		r.Get("/redis", s.cluster.HandleRedisStatus)
		r.Get("/nodes/{name}/power", s.cluster.HandleNodePower)
		r.Get("/placement", s.cluster.HandlePlacement)
		r.Get("/metrics", s.cluster.HandleMetrics)
		r.Get("/observability", s.cluster.HandleObservability)
		r.Get("/namespaces", s.cluster.HandleNamespaces)
		r.Get("/workloads", s.cluster.HandleWorkloads)
		r.Get("/events", s.cluster.HandleEvents)
		// Pod logs can carry SQL, hostnames and request data: never anonymous
		// (TD-204). In-cluster, RBAC also limits them to the Bifrost namespaces.
		r.With(s.auth.Require(actuation.RoleViewer)).Get("/workloads/pods/{namespace}/{name}/logs", s.cluster.HandlePodLogs)
		r.Group(func(r chi.Router) {
			r.Use(s.auth.Require(actuation.RoleOperator))
			r.Post("/namespaces/ensure-bifrost", s.guard("ensure_bifrost_namespaces", s.cluster.HandleEnsureBifrost))
			r.Post("/postgres/backup", s.guard("trigger_cnpg_backup", s.cluster.HandleTriggerPostgresBackup))
			r.Post("/postgres/wal-store/repair", s.guard("repair_cnpg_wal_store", s.cluster.HandleRepairPostgresWalStore))
			r.Post("/postgres/backups/sweep-failed", s.guard("sweep_failed_backups", s.cluster.HandleSweepExpiredFailedBackups))
			r.Post("/workloads/rollout-restart", s.guard("rollout_restart_deployment", s.cluster.HandleRolloutRestart))
			r.Post("/workloads/scale", s.guard("scale_deployment", s.cluster.HandleScale))
			r.Post("/nodes/{name}/wake", s.guard("wake_compute_node", s.cluster.HandleWakeNode))
			// Operator, like wake: the catalog makes it tier B only for the on-demand
			// compute node (gpu-server) and D for every other node, and guard turns D
			// into "approval required" for any caller. The local runner idles the 4090
			// off with an operator token (6-compute/I44, ISSUE-133); under admin it got 401.
			r.Post("/nodes/{name}/poweroff", s.guard("poweroff_compute_node", s.cluster.HandlePowerOffNode))
			// One node's k3s / k3s-agent service, after land and deliver runs finish (question:296, 6-compute/I52).
			r.Post("/nodes/{name}/restart-k3s", s.guard("restart_k3s_service", s.cluster.HandleRestartK3sNode))
			r.Post("/nodes/{name}/cordon", s.guard("cordon_node", s.cluster.HandleCordonNode))
			r.Post("/nodes/{name}/uncordon", s.guard("uncordon_node", s.cluster.HandleUncordonNode))
			r.Post("/nodes/{name}/labels", s.guard("label_node", s.cluster.HandleLabelNode))
			r.Delete("/workloads/pods/{namespace}/{name}", s.guard("delete_pod", s.cluster.HandleDeletePod))
		})
		r.Group(func(r chi.Router) {
			r.Use(s.auth.Require(actuation.RoleAdmin))
			r.Post("/nodes/{name}/drain", s.guard("drain_node", s.cluster.HandleDrainNode))
			r.Post("/data-clone", s.guard("trigger_data_clone", s.dataclone.HandleDataClone))
			r.Put("/data-clone/schedule", s.guard("update_data_clone_schedule", s.dataclone.HandleDataCloneSchedulePut))
		})
	})
}

// mountDevSessions registers compute's dev-session routes. Moved from Router
// on 2026-11-16, unchanged.
func (s *Server) mountDevSessions(r chi.Router) {
	r.Route("/dev-sessions", func(r chi.Router) {
		r.Get("/", s.devSession.HandleList)
		r.Get("/{name}/logs", s.devSession.HandleLogs)
		r.Group(func(r chi.Router) {
			r.Use(s.auth.Require(actuation.RoleOperator))
			r.Post("/{name}/control", s.devSession.HandleControl)
		})
	})
}

// bindClusterReadings binds the readings other domains own to the cluster
// package, which gathers their inputs. Lines of New until 2026-11-16.
func bindClusterReadings(clusterH *cluster.Handler) {
	// The compute domain evaluates the node pools; cluster declares the shape.
	clusterH.Service().BindPools(computeassembly.PlacementClusterPools)
	// The tenant domain reads its applications from what cluster gathers.
	cluster.BindAppReadings(cluster.AppReadings{ApplicationsDomain: tenantassembly.AppReadingsEvalApplicationsDomain})
	// The compute domain reads its domains (GPU, data warehouse, general workers) of service readiness.
	cluster.BindComputeReadings(cluster.ComputeReadings{GPUDomain: computeassembly.ElasticGPUDomain, WorkersDomain: computeassembly.ElasticWorkersDomain})
	// The compute domain's nodes: which are on demand, their mode, their power (moved out of cluster on 2026-11-19).
	cluster.BindComputeNodes(computeassembly.NodesNew().ClusterPort())
	// The compute domain's cluster write layer: node, workload, namespace and CNPG actions (moved out of cluster on 2026-12-08).
	cluster.BindClusterOps(computeassembly.ClusterOpsNew().ClusterPort())
}

// bindDataClone wires the tenant's data clone (package dataclone, moved out of
// cluster on 2026-11-17, unchanged). The action wiring (actions_wire.go,
// trust-anchored) names its two write handlers on the cluster handler, which
// forwards them; the market-data plugin's watchlist union reads the
// environments' watchlists from its data probe.
func bindDataClone(clusterH *cluster.Handler, dataH *tenantassembly.DataCloneHandler, marketdataH *tenantassembly.MarketDataHandler) {
	clusterH.BindDataClone(cluster.DataCloneWrites{Clone: dataH.HandleDataClone, SchedulePut: dataH.HandleDataCloneSchedulePut})
	marketdataH.Service().BindWatchlist(dataH.Service().WatchlistSymbols)
}
