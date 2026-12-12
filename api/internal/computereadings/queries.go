// Package computereadings is the compute domain's readings of "is the
// compute fully used", as Prometheus queries. They were written in
// foundation's telemetry package until 2026-11-22; the compute line asked for
// them back (its contract, LAW-10), and telemetry now serves any group a
// domain registers (telemetry.Handler.SetGroup, bound in assembly).
package computereadings

import "github.com/weitingzhao/bifrost-platform/api/internal/telemetry"

// Group selects the compute readings on /telemetry/overview?group=compute.
const Group = "compute"

// computeWindow is the look-back of historical compute readings.
const computeWindow = "7d"

// computeWindowDays is computeWindow in days, for per-day rates.
const computeWindowDays = "7"

// perHost joins a node-exporter series to its host name, so the readings
// carry "ubt-k3s-06" and not an address. Hosts outside the cluster (the Agent
// host, the two Mac minis, the NAS) are scraped by the same job.
func perHost(expr string) string {
	return `max by (nodename) ((` + expr + `) * on (instance) group_left (nodename) node_uname_info)`
}

// diskWriteMs is the q-quantile over the window of each cluster node NVMe
// disk's 5-minute mean write time, in milliseconds.
func diskWriteMs(q, window string) string {
	disks := `{device=~"nvme[0-9]n1",pod!=""}`
	return `max by (nodename, device) (quantile_over_time(` + q + `, (rate(node_disk_write_time_seconds_total` + disks + `[5m])` +
		` / rate(node_disk_writes_completed_total` + disks + `[5m]) > 0)[` + window + `:5m]) * on (instance) group_left (nodename) node_uname_info) * 1000`
}

// Queries are the readings of "is the compute fully used" that
// Prometheus can answer today: work waiting while capacity is idle, the
// protected tiers being squeezed, the Agent host queueing, and how honest the
// requests are. Utilisation is deliberately not one of them: high can mean
// well used or crowded; the GPU rows are the exception, since the 4090 is
// powered on for work and its use while on is the question (6-compute/G3).
// The readings that cannot be measured yet (wall time per kind of work, the
// Owner's interventions) are named on the page, not faked here.
func Queries() []telemetry.QuerySpec {
	w := computeWindow
	fixed := func(q string) func(string) string { return func(string) string { return q } }
	// The database homes as a node set, and the CI guests running on them now.
	databaseHomes := `max by (node) (label_replace(bifrost_node:home_info{home=~"database-.*"}` +
		` * on (instance) group_left (nodename) node_uname_info, "node", "$1", "nodename", "(.*)"))`
	// node!="": kube-state-metrics writes a pod's kube_pod_info once before it has a node and once after; with the
	// first not yet stale the join fails with "duplicate series" (PROD 2026-12-09, right after a Prometheus restart).
	guestsOnDatabaseHomes := `(kube_pod_status_phase{namespace="cicd",phase="Running"} == 1)` +
		` * on (namespace, pod) group_left (node) kube_pod_info{namespace="cicd",created_by_kind="TaskRun",node!=""}` +
		` * on (node) group_left () ` + databaseHomes
	return []telemetry.QuerySpec{
		{
			ID:     "compute_cluster_cpu_used_p50",
			Title:  "Cluster CPU in use, half of the time at most",
			Unit:   "ratio",
			Target: "a signal, no target",
			Note:   "Share of the cluster's CPU threads busy, median. With the next two rows this is the signal for \"is compute getting tight\": it is not a goal to raise.",
			// The CPU rows read recorded series (bifrost-compute-module-readout.yaml): rating node_cpu_seconds_total
			// over 7 days ran past the 10s client timeout on PROD (2026-12-09). A recorded share is over the threads
			// there were at the time, so a node going down does not skew the week.
			Build: fixed(`quantile_over_time(0.5, bifrost_cluster:cpu_busy_ratio_5m[` + w + `])`),
		},
		{
			ID:     "compute_cluster_cpu_used_p95",
			Title:  "Cluster CPU in use, 95% of the time at most",
			Unit:   "ratio",
			Target: "a signal, no target",
			Note:   "Same share at the 95th percentile: how full the cluster gets when it is busy.",
			Build:  fixed(`quantile_over_time(0.95, bifrost_cluster:cpu_busy_ratio_5m[` + w + `])`),
		},
		{
			ID:     "compute_node_cpu_used_avg",
			Title:  "CPU in use per cluster node, average",
			Unit:   "ratio",
			Target: "even across nodes",
			Note:   "How evenly the work is spread. One node far above the rest means the work is pinned or the requests mislead the scheduler, not that the cluster is full.",
			Build:  fixed(perHost(`avg_over_time(bifrost_node:cpu_busy_ratio_5m[` + w + `])`)),
		},
		{
			ID:     "compute_pods_pending_avg",
			Title:  "Pods waiting for a node, average",
			Unit:   "pods",
			Target: "0",
			Note:   "Work waiting at the scheduler. It does not see Agent sessions queueing on the Agent host or CI tasks run one after another on one node.",
			// 1h steps: at 5m (2026-11-21) and 15m (2026-11-22) the readings, all queried at once, ran past the 10s client timeout on PROD ("context deadline exceeded").
			Build: fixed(`avg_over_time(sum(kube_pod_status_phase{phase="Pending"})[` + w + `:1h])`),
		},
		{
			ID:     "compute_schedule_p99",
			Title:  "Time to schedule a pod, p99",
			Unit:   "s",
			Target: "<= 30",
			Note:   "From a pod's creation to its placement.",
			Build:  fixed(`histogram_quantile(0.99, sum by (le) (rate(scheduler_pod_scheduling_sli_duration_seconds_bucket[` + w + `])))`),
		},
		{
			ID:     "compute_cpu_pressure_p99",
			Title:  "CPU pressure per host, p99",
			Unit:   "ratio",
			Target: "does not rise during batch peaks",
			Note:   "Share of time some process waited for a CPU (PSI). The database primary and PROD hosts are the ones to watch.",
			Build:  fixed(perHost(`quantile_over_time(0.99, rate(node_pressure_cpu_waiting_seconds_total[5m])[` + w + `:5m])`)),
		},
		{
			ID:     "compute_cpu_throttled_top",
			Title:  "CPU-throttled containers, worst five",
			Unit:   "ratio",
			Target: "0 (no CPU limit)",
			Note:   "Share of scheduler periods cut short by the container's own CPU limit. CI is left out.",
			Build: fixed(`topk(5, sum by (namespace, container) (increase(container_cpu_cfs_throttled_periods_total{container!="",namespace!="cicd"}[` + w + `]))` +
				` / sum by (namespace, container) (increase(container_cpu_cfs_periods_total{container!="",namespace!="cicd"}[` + w + `])) > 0.01)`),
		},
		{
			ID:     "compute_oom_kills",
			Title:  "Out-of-memory kills per host",
			Unit:   "kills",
			Target: "0",
			Note:   "Processes the kernel killed for memory.",
			Build:  fixed(perHost(`increase(node_vmstat_oom_kill[` + w + `])`)),
		},
		{
			ID:     "compute_pods_evicted",
			Title:  "Evicted pods still listed",
			Unit:   "pods",
			Target: "0",
			Note:   "Pods the kubelet evicted for node pressure.",
			Build:  fixed(`sum(kube_pod_status_reason{reason="Evicted"})`),
		},
		{
			ID:     "compute_load_per_cpu_p99",
			Title:  "Load per CPU thread per host, p99",
			Unit:   "x",
			Target: "<= 1.5",
			Note:   "1-minute load over the thread count. Above 1 means runnable work was queueing; the Agent host is the one to watch.",
			Build:  fixed(perHost(`quantile_over_time(0.99, node_load1[` + w + `]) / on (instance) count by (instance) (node_cpu_seconds_total{mode="idle"})`)),
		},
		{
			ID:     "compute_memory_pressure_max",
			Title:  "Memory pressure per host, highest",
			Unit:   "ratio",
			Target: "near 0",
			Note:   "Share of time some process waited for memory (PSI), worst 5 minutes.",
			Build:  fixed(perHost(`max_over_time(rate(node_pressure_memory_waiting_seconds_total[5m])[` + w + `:5m])`)),
		},
		// LAW-12 (home / borrow / reclaim), read now rather than over the
		// window: which node is whose home, which pain lines are crossed, and
		// how many CI guests run on the database homes. The home register is
		// the recording rule bifrost_node:home_info, kept in infra
		// k8s/monitoring/bifrost-compute-module-readout.yaml.
		{
			ID:     "compute_node_home_now",
			Title:  "Whose home each node is",
			Unit:   "home",
			Target: "every cluster node listed",
			Note:   "The home register. A node missing here is either down or not registered, and its pain and borrowing are not read.",
			Build:  fixed(`max by (nodename, home) (bifrost_node:home_info * on (instance) group_left (nodename) node_uname_info)`),
		},
		{
			ID:     "compute_pain_lines_now",
			Title:  "Pain lines crossed now",
			Unit:   "alerts",
			Target: "0",
			Note:   "ComputePain alerts firing. DiskFlush, Replication and ProdThrottle wake the compute seat to take guests back; GuestLoad is information only.",
			Build:  fixed(`sum by (alertname) (ALERTS{alertname=~"ComputePain.*",alertstate="firing"}) or on () vector(0)`),
		},
		{
			ID:     "compute_guests_on_protected_now",
			Title:  "CI guests running on the database homes",
			Unit:   "guests",
			Target: "a signal, no target",
			Note:   "Running TaskRun pods on nodes whose home is the database. Borrowing is allowed; these are the pods taken back when a pain line is crossed.",
			Build:  fixed(`count by (node) (` + guestsOnDatabaseHomes + `) or on () vector(0)`),
		},
		// Main line "seen and felt" (2026-11-21): what Prometheus already keeps
		// but the page did not show. History of the pain lines and of the
		// guests, the guests by name, and the nodes that are down (a down node
		// drops out of the home register instead of showing as down).
		{
			ID:     "compute_guests_on_protected_list_now",
			Title:  "Which CI guests run on the database homes now",
			Unit:   "list",
			Target: "a signal, no target",
			Note:   "The pods counted in the row above, by node. A reclaim deletes the newest of them.",
			Build:  fixed(`max by (node, pod) (` + guestsOnDatabaseHomes + `)`),
		},
		{
			ID:     "compute_pain_minutes",
			Title:  "Minutes each pain line fired",
			Unit:   "min",
			Target: "0 for DiskFlush, Replication and ProdThrottle",
			Note:   "Firing minutes per ComputePain alert over the window. Replication spikes last about 30 s and are harmless (asynchronous replication, the database owner's line is 5 s sustained); GuestLoad is information only.",
			Build:  fixed(`sum by (alertname) (count_over_time(ALERTS{alertname=~"ComputePain.*",alertstate="firing"}[` + w + `:1m]))`),
		},
		{
			ID:     "compute_guests_on_protected_max",
			Title:  "Most CI guests at once on each database home",
			Unit:   "guests",
			Target: "a signal, no target",
			Note:   "Highest number of running CI guests on a database home over the window, from the recording rule bifrost_node:ci_guests_running.",
			Build:  fixed(`max_over_time(bifrost_node:ci_guests_running[` + w + `]) * on (node) group_left () ` + databaseHomes),
		},
		{
			ID:     "compute_nodes_without_home_now",
			Title:  "Cluster nodes missing from the home register",
			Unit:   "list",
			Target: "only nodes powered off on purpose",
			Note:   "Nodes Kubernetes knows that have no home reading: powered off, their node exporter gone, or never registered. The elastic GPU node stays here until it is woken.",
			Build: fixed(`max by (node) (kube_node_info) unless on (node) max by (node) (label_replace(bifrost_node:home_info` +
				` * on (instance) group_left (nodename) node_uname_info, "node", "$1", "nodename", "(.*)"))`),
		},
		// What each node's disks are and how they behave under the real load
		// (ISSUE-70: placing a fast-disk job on a slow disk is the mistake to
		// avoid). The brand does not tell:
		// two nodes with the same model differ by two orders of magnitude in
		// write tail, so the readings are the model and the measured latency.
		{
			// node_nvme_info names the controller (nvme0), the latency rows its
			// namespace (nvme0n1): one name, so a disk is one row.
			ID:     "compute_disks_now",
			Title:  "Disks in each cluster node",
			Unit:   "list",
			Target: "a register, no target",
			Note:   "NVMe model and firmware as each node reports them (node exporter). The model alone does not say how fast a disk is: read the write latency rows below.",
			Build:  fixed(`max by (nodename, device, model, firmware_revision) (label_replace(node_nvme_info{pod!=""}, "device", "${1}n1", "device", "(nvme[0-9]+)") * on (instance) group_left (nodename) node_uname_info)`),
		},
		{
			ID:     "compute_disk_write_ms_p50",
			Title:  "Disk write latency per node, typical",
			Unit:   "ms",
			Target: "a signal, no target",
			Note:   "Median over the window of the 5-minute mean time per completed write, NVMe disks of cluster nodes. A disk replaced in the window mixes the old disk's history in.",
			Build:  fixed(diskWriteMs("0.5", w)),
		},
		{
			ID:     "compute_disk_write_ms_p99",
			Title:  "Disk write latency per node, worst 1% of the time",
			Unit:   "ms",
			Target: "a signal, no target",
			Note:   "99th percentile of the same 5-minute means: the tail a database or a build writing under load meets. A cache-less disk shows here when a long write fills its fast area.",
			Build:  fixed(diskWriteMs("0.99", w)),
		},
		// Headroom and root-disk growth, the charter's R2 table and the CI
		// line's one-off disk reading (2026-11-15, 2026-11-20), computed by
		// the system instead of copied by hand (main line "seen and felt").
		{
			ID:     "compute_cpu_headroom_cores",
			Title:  "CPU headroom per node against its 7-day peak, cores",
			Unit:   "cores",
			Target: "a signal, no target",
			Note:   "Allocatable CPU minus the highest container use over the window, from the recording rule bifrost_node:container_cpu_used_cores (one point a minute). Peaks on different nodes need not coincide; this is not a budget.",
			Build:  fixed(`max by (node) (kube_node_status_allocatable{resource="cpu"}) - max_over_time(bifrost_node:container_cpu_used_cores[` + w + `])`),
		},
		{
			ID:     "compute_memory_headroom_gib",
			Title:  "Memory headroom per node against its 7-day peak, GiB",
			Unit:   "GiB",
			Target: "a signal, no target",
			Note:   "Allocatable memory minus the highest container working set over the window, from the recording rule bifrost_node:container_memory_working_set_bytes.",
			Build:  fixed(`(max by (node) (kube_node_status_allocatable{resource="memory"}) - max_over_time(bifrost_node:container_memory_working_set_bytes[` + w + `])) / 2^30`),
		},
		// Free now, beside the headroom against the window's peak: an agent
		// asked "which machine has the least free memory now" read the
		// headroom instead (sdk-audit 12-11, m_01M9M6AS4X).
		{
			ID:     "compute_memory_free_gib_now",
			Title:  "Memory free per cluster node now, GiB",
			Unit:   "GiB",
			Target: "a signal, no target",
			Note:   "MemAvailable from the node exporter, now: what the kernel could hand out without swapping. Not the headroom row, which is allocatable memory against the window's peak working set.",
			Build:  fixed(perHost(`node_memory_MemAvailable_bytes{pod!=""}`) + ` / 2^30`),
		},
		// The same peaks as shares, so that nodes of different sizes are ranked by one measure.
		{
			ID:     "compute_cpu_peak_share",
			Title:  "CPU in use per node at its busiest, share",
			Unit:   "ratio",
			Target: "a signal, no target",
			Note:   "Highest container CPU use over the window as a share of the node's allocatable CPU. The node with the highest share of CPU or memory is the fullest.",
			Build:  fixed(`max_over_time(bifrost_node:container_cpu_used_cores[` + w + `]) / max by (node) (kube_node_status_allocatable{resource="cpu"})`),
		},
		{
			ID:     "compute_memory_peak_share",
			Title:  "Memory in use per node at its busiest, share",
			Unit:   "ratio",
			Target: "a signal, no target",
			Note:   "Highest container working set over the window as a share of the node's allocatable memory.",
			Build:  fixed(`max_over_time(bifrost_node:container_memory_working_set_bytes[` + w + `]) / max by (node) (kube_node_status_allocatable{resource="memory"})`),
		},
		{
			ID:     "compute_root_disk_used_now",
			Title:  "Root disk in use per cluster node, now",
			Unit:   "ratio",
			Target: "a signal, no target",
			Note:   "Current share of / unavailable to applications (1 - available bytes / total bytes). Read with the growth row to spot nodes running out of root-disk space.",
			Build:  fixed(perHost(`1 - node_filesystem_avail_bytes{mountpoint="/",pod!=""} / node_filesystem_size_bytes{mountpoint="/",pod!=""}`)),
		},
		{
			ID:     "compute_root_disk_growth_gb_per_day",
			Title:  "Root disk growth per node, GB a day",
			Unit:   "GB/day",
			Target: "a signal; look when a node fills within a month",
			Note:   "Free space lost on / over the window, divided by its days. A node younger than the window has no value.",
			Build:  fixed(`max by (nodename) (((node_filesystem_avail_bytes{mountpoint="/",pod!=""} offset ` + w + `) - node_filesystem_avail_bytes{mountpoint="/",pod!=""}) / ` + computeWindowDays + ` / 1e9 * on (instance) group_left (nodename) node_uname_info)`),
		},
		{
			ID:     "compute_requests_honest_share",
			Title:  "Containers whose CPU request fits their use",
			Unit:   "ratio",
			Target: "a health check, no target",
			Note:   "Share of running containers with a CPU request between 0.7 and 1.5 times their p95 use. CI is left out. The weekly KRR table uses a different rule (highest per-pod p95, deleted pods included).",
			Build: fixed(`count((sum by (namespace, pod, container) (kube_pod_container_resource_requests{resource="cpu",namespace!="cicd"})` +
				` / on (namespace, pod, container) quantile_over_time(0.95, sum by (namespace, pod, container) (rate(container_cpu_usage_seconds_total{container!="",namespace!="cicd"}[5m]))[` + w + `:5m])) >= 0.7 <= 1.5)` +
				` / count(sum by (namespace, pod, container) (kube_pod_container_resource_requests{resource="cpu",namespace!="cicd"}))`),
		},
		// The 4090 (gpu-server) is on only while there is work: bifrost-gpu-metrics on :9835
		// (card #870, 6-compute/I21) answers per scrape, and the series are absent while it is off.
		{
			ID:     "compute_gpu_on_now",
			Title:  "4090 powered on now",
			Unit:   "0 or 1",
			Target: "a signal: on only while there is work",
			Note:   "1 when the GPU readings answer, 0 when they do not: the machine is off, or cannot be reached.",
			Build:  fixed(`max(up{job="node-exporter-gpu"})`),
		},
		{
			ID:     "compute_gpu_busy_now",
			Title:  "4090 GPU busy now",
			Unit:   "ratio",
			Target: "a signal, no target",
			Note:   "Share of time the GPU computed over the last 5 minutes. No value while it is off.",
			Build:  fixed(`max(avg_over_time(bifrost_gpu_utilization_percent[5m])) / 100`),
		},
		{
			ID:     "compute_gpu_hours_on",
			Title:  "4090 hours powered on",
			Unit:   "h",
			Target: "a signal: on only while there is work",
			Note:   "Hours the GPU readings answered over the window. The runner wakes the 4090 for work and powers it off after 30 idle minutes.",
			Build:  fixed(`sum(sum_over_time(up{job="node-exporter-gpu"}[` + w + `:5m])) * 5 / 60`),
		},
		{
			ID:     "compute_gpu_utilization_avg",
			Title:  "4090 GPU busy while on, average",
			Unit:   "ratio",
			Target: "high while on",
			Note:   "Share of time the GPU computed, averaged over the samples while it was on. Low means it is kept on waiting for work.",
			Build:  fixed(`max(avg_over_time(bifrost_gpu_utilization_percent[` + w + `])) / 100`),
		},
		{
			ID:     "compute_gpu_memory_used_p95",
			Title:  "4090 VRAM in use while on, p95",
			Unit:   "ratio",
			Target: "a signal: near 1 means a larger model or context will not fit",
			Note:   "Share of the 24 GB VRAM used, 95th percentile of the samples while on.",
			Build:  fixed(`max(quantile_over_time(0.95, (bifrost_gpu_memory_used_mib / bifrost_gpu_memory_total_mib)[` + w + `:5m]))`),
		},
		{
			ID:     "compute_gpu_temperature_max",
			Title:  "4090 temperature, highest",
			Unit:   "°C",
			Target: "<= 83",
			Note:   "Highest GPU temperature over the window.",
			Build:  fixed(`max(max_over_time(bifrost_gpu_temperature_celsius[` + w + `]))`),
		},
		{
			ID:     "compute_gpu_power_avg",
			Title:  "4090 power draw while on, average",
			Unit:   "W",
			Target: "a signal, no target",
			Note:   "Average board power over the samples while on; with hours on it gives the energy the 4090 used.",
			Build:  fixed(`max(avg_over_time(bifrost_gpu_power_watts[` + w + `]))`),
		},
	}
}
