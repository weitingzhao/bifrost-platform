//bifrost:owner verification

package server

import (
	"os"
	"strings"
	"testing"
)

// Origin: 2026-11-16, cluster reads the node pools through an evaluator the
// server binds (cluster.BindPools) instead of importing compute's placement
// package. Unbound, GET /cluster/placement answers unknown and service
// readiness finds no pool, and nothing else would say so: this holds the one
// line of wiring.
func TestServerBindsThePoolEvaluator(t *testing.T) {
	t.Parallel()
	// New calls bindClusterReadings, and that function holds the lines.
	root, err := os.ReadFile("server.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(root), "\tbindClusterReadings(clusterH)\n") {
		t.Fatal("New does not call bindClusterReadings")
	}
	built, err := os.ReadFile("../tenant/assembly/assembly.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(built), "DataClone:  dataclone.NewHandler(entry, audit, kube),") {
		t.Fatal("the tenant's assembly does not build the data clone with the cluster's entry, the audit log and its PostgreSQL adapter")
	}
	src, err := os.ReadFile("mount_cluster.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(src), "clusterH.Service().BindPools(computeassembly.PlacementClusterPools)") {
		t.Fatal("bindClusterReadings does not bind placement.ClusterPools to the cluster service")
	}
	// The same for the tenant's readings of applications
	// (cluster.BindAppReadings): unbound, the applications domain is unknown.
	if !strings.Contains(string(src), "cluster.BindAppReadings(cluster.AppReadings{ApplicationsDomain: tenantassembly.AppReadingsEvalApplicationsDomain})") {
		t.Fatal("bindClusterReadings does not bind tenant/appreadings to the cluster package")
	}
	// And for compute's readings of the elastic domains (cluster.BindComputeReadings).
	if !strings.Contains(string(src), "cluster.BindComputeReadings(cluster.ComputeReadings{GPUDomain: computeassembly.ElasticGPUDomain, WorkersDomain: computeassembly.ElasticWorkersDomain})") {
		t.Fatal("bindClusterReadings does not bind elasticreadings to the cluster package")
	}
	// And for compute's nodes (cluster.BindComputeNodes, 2026-11-19): unbound,
	// every node counts as a core node and the power actions refuse.
	if !strings.Contains(string(src), "cluster.BindComputeNodes(computeassembly.NodesNew().ClusterPort())") {
		t.Fatal("bindClusterReadings does not bind computenodes to the cluster package")
	}
	// And for compute's cluster write layer (cluster.BindClusterOps,
	// 2026-12-08): unbound, every node, workload, namespace and CNPG write
	// answers 503 and the Service's RolloutRestart and Scale refuse.
	if !strings.Contains(string(src), "cluster.BindClusterOps(computeassembly.ClusterOpsNew().ClusterPort())") {
		t.Fatal("bindClusterReadings does not bind clusterops to the cluster package")
	}
	// The failed-backup sweep left with it, and the primary's node label joined
	// it (2026-12-09); the workers process starts both.
	if !strings.Contains(string(root), "computeassembly.ClusterOpsStartUpkeep(context.Background(), clusterH.Service())") {
		t.Fatal("New does not start clusterops' upkeep loops in the workers process")
	}
}

// Origin: 2026-11-17, the data clone, data freshness and data probe moved
// out of cluster into package dataclone. Three lines of wiring hold it
// together and nothing else would notice one missing: the data clone runs
// its commands through cluster's PostgreSQL adapter (unbound, every clone
// fails); the trust-anchored action wiring reaches its two write handlers
// through cluster's forwarders (unbound, they answer 503); the market-data
// watchlist union reads the watchlists through its data probe (unbound,
// every environment is an error). And the hourly scheduler is started on
// the data clone's service in the workers process.
func TestServerBindsTheDataClone(t *testing.T) {
	t.Parallel()
	root, err := os.ReadFile("server.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{
		// Built in the tenant's assembly since 2026-11-19 (tenant/assembly).
		"\ttenantA := tenantassembly.New(cfg, clusterH.Service().Entry(), audit, clusterH.Service())\n",
		"\tdataH, marketdataH, ibgatewayH := tenantA.DataClone, tenantA.MarketData, tenantA.IBGateway\n",
		"\tbindDataClone(clusterH, dataH, marketdataH)\n",
		"\t\tdataH.Service().StartDataCloneScheduler(context.Background())\n",
		"\t\tdataclone:       dataH,\n",
		"\t\tmarketdata:      marketdataH,\n",
	} {
		if !strings.Contains(string(root), line) {
			t.Fatalf("server.go lacks %q", line)
		}
	}
	src, err := os.ReadFile("mount_cluster.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{
		"clusterH.BindDataClone(cluster.DataCloneWrites{Clone: dataH.HandleDataClone, SchedulePut: dataH.HandleDataCloneSchedulePut})",
		"marketdataH.Service().BindWatchlist(dataH.Service().WatchlistSymbols)",
	} {
		if !strings.Contains(string(src), line) {
			t.Fatalf("bindDataClone does not hold %q", line)
		}
	}
}
