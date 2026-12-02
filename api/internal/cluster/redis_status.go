package cluster

import (
	"context"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"strings"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"

	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
)

type redisTargetSpec = config.RedisInstanceSpec

type RedisTargetInstanceView struct {
	Name            string             `json:"name"`
	Environment     string             `json:"environment"`
	Role            string             `json:"role"`
	Service         string             `json:"service"`
	MaxmemoryPolicy string             `json:"maxmemory_policy,omitempty"`
	Reach           probe.Reachability `json:"reachability"`
	Detail          string             `json:"detail,omitempty"`
}

type RedisEmbeddedView struct {
	Namespace string             `json:"namespace"`
	Host      string             `json:"host"`
	Image     string             `json:"image,omitempty"`
	Reach     probe.Reachability `json:"reachability"`
	Detail    string             `json:"detail,omitempty"`
}

type RedisEnvEndpointView struct {
	Environment   string             `json:"environment"`
	LiveService   string             `json:"live_service"`
	QueueService  string             `json:"queue_service"`
	LiveReach     probe.Reachability `json:"live_reachability"`
	QueueReach    probe.Reachability `json:"queue_reachability"`
	NetworkPolicy string             `json:"network_policy"`
	Detail        string             `json:"detail,omitempty"`
}

// RedisLanEndpointView surfaces NodePort entry points for LAN Redis Insight clients.
type RedisLanEndpointView struct {
	Name        string             `json:"name"`
	Environment string             `json:"environment"`
	Role        string             `json:"role"`
	Host        string             `json:"host,omitempty"`
	NodePort    int                `json:"node_port,omitempty"`
	Endpoint    string             `json:"endpoint,omitempty"`
	Database    string             `json:"database,omitempty"`
	Available   bool               `json:"available"`
	Reach       probe.Reachability `json:"reachability"`
	Detail      string             `json:"detail,omitempty"`
}

type RedisStatusResponse struct {
	ClusterID       string                    `json:"cluster_id"`
	Reachability    probe.Reachability        `json:"reachability"`
	Summary         string                    `json:"summary"`
	TargetsReady    int                       `json:"targets_ready"`
	TargetsTotal    int                       `json:"targets_total"`
	EmbeddedActive  int                       `json:"embedded_active"`
	TargetInstances []RedisTargetInstanceView `json:"target_instances"`
	EnvEndpoints    []RedisEnvEndpointView    `json:"env_endpoints"`
	LanEndpoints    []RedisLanEndpointView    `json:"lan_endpoints"`
	Embedded        []RedisEmbeddedView       `json:"embedded"`
	Backup          ServiceDependencyView     `json:"backup"`
	MinIO           ServiceDependencyView     `json:"minio"`
	GeneratedAt     time.Time                 `json:"generated_at"`
}

// ReadRedis reads the status of the platform's Redis instances.
func ReadRedis(ctx context.Context, src Source) RedisStatusResponse {
	now := time.Now().UTC()
	resp := RedisStatusResponse{
		ClusterID:   src.ClusterID,
		GeneratedAt: now,
	}

	clientset, err := src.Client()
	if err != nil {
		resp.Reachability = probe.ReachFail
		resp.Summary = err.Error()
		return resp
	}

	snap := src.Snapshot(ctx)
	targets := snap.Datastores.Redis
	ns := snap.Datastores.RedisNamespace()
	resp.TargetsTotal = len(targets)
	resp.MinIO = minioDep(snap)
	resp.Backup = redisBackupDep(snap, resp.MinIO.Reachability)

	services := listDataRedisServices(ctx, clientset, ns)
	for _, spec := range targets {
		inst := probeRedisTarget(spec, ns, snap, services)
		resp.TargetInstances = append(resp.TargetInstances, inst)
		if inst.Reach == probe.ReachOK {
			resp.TargetsReady++
		}
	}

	resp.EnvEndpoints = buildRedisEnvEndpoints(targets, resp.TargetInstances)
	resp.LanEndpoints = redisLanAccessProbe(ctx, clientset, ns, targets)
	resp.Embedded = embeddedRedisProbe(snap)
	for _, e := range resp.Embedded {
		if e.Reach == probe.ReachOK && !strings.Contains(e.Detail, "not deployed") {
			resp.EmbeddedActive++
		}
	}

	resp.Reachability, resp.Summary = summarizeRedisStatus(resp)
	return resp
}

func listDataRedisServices(ctx context.Context, clientset kubernetes.Interface, ns string) map[string]corev1.Service {
	out := make(map[string]corev1.Service)
	list, err := clientset.CoreV1().Services(ns).List(ctx, metav1.ListOptions{})
	if err != nil {
		return out
	}
	for _, svc := range list.Items {
		if strings.HasPrefix(svc.Name, "redis-") {
			out[svc.Name] = svc
		}
	}
	return out
}

func probeRedisTarget(spec redisTargetSpec, ns string, snap Snapshot, services map[string]corev1.Service) RedisTargetInstanceView {
	policy := "noeviction"
	if spec.Role == "queue" || spec.Role == "live+queue" {
		if spec.Role == "queue" {
			policy = "allkeys-lru"
		} else {
			policy = "noeviction (live) · db=1 queue on dev"
		}
	}

	view := RedisTargetInstanceView{
		Name:            spec.Name,
		Environment:     spec.Environment,
		Role:            spec.Role,
		Service:         spec.Service,
		MaxmemoryPolicy: policy,
	}

	key := ns + "/" + spec.Name
	if dep, ok := snap.Deployments[key]; ok {
		reach, detail := snap.DeploymentReach(&dep)
		view.Reach = reach
		view.Detail = detail + " · Bitnami target @ data NS"
		if reach == probe.ReachOK {
			return view
		}
		return view
	}
	if _, ok := services[spec.Name]; ok {
		view.Reach = probe.ReachDegraded
		view.Detail = "Service exists · workload not ready"
		return view
	}

	// Queue-role targets are not required: ingest's broker is PostgreSQL. A
	// missing one must not yellow the Redis domain.
	if spec.Role == "queue" {
		view.Reach = probe.ReachOK
		view.Detail = "no ready queue workload · queue role not required (PostgreSQL is the broker)"
		return view
	}

	view.Reach = probe.ReachDegraded
	view.Detail = "not deployed"
	return view
}

func buildRedisEnvEndpoints(specs []redisTargetSpec, targets []RedisTargetInstanceView) []RedisEnvEndpointView {
	byEnv := map[string]*RedisEnvEndpointView{}
	var order []string
	for _, spec := range specs {
		row, ok := byEnv[spec.Environment]
		if !ok {
			row = &RedisEnvEndpointView{Environment: spec.Environment}
			byEnv[spec.Environment] = row
			order = append(order, spec.Environment)
		}
		endpoint := spec.Endpoint
		if endpoint == "" {
			endpoint = spec.Service
		}
		if spec.Role == "live" || spec.Role == "live+queue" {
			row.LiveService = endpoint
		}
		if spec.Role == "queue" || spec.Role == "live+queue" {
			row.QueueService = endpoint
		}
		if row.NetworkPolicy == "" {
			row.NetworkPolicy = spec.NetworkPolicy
		}
	}

	for _, t := range targets {
		row, ok := byEnv[t.Environment]
		if !ok {
			continue
		}
		switch t.Role {
		case "live":
			row.LiveReach = t.Reach
		case "queue":
			row.QueueReach = t.Reach
		case "live+queue":
			row.LiveReach = t.Reach
			row.QueueReach = t.Reach
		}
	}

	out := make([]RedisEnvEndpointView, 0, len(order))
	for _, env := range order {
		row := byEnv[env]
		if row.LiveReach == "" {
			row.LiveReach = probe.ReachDegraded
		}
		if row.QueueReach == "" {
			row.QueueReach = probe.ReachDegraded
		}
		switch {
		case row.LiveReach == probe.ReachOK && row.QueueReach == probe.ReachOK:
			row.Detail = "Target endpoints ready"
		case row.Environment == "dev" && row.LiveReach == probe.ReachOK:
			row.Detail = "Dev may use Mac local Redis instead of data NS"
		case row.LiveReach == probe.ReachOK:
			// Queue Bitnami optional after Celery retirement — live OK is enough.
			row.QueueReach = probe.ReachOK
			row.Detail = "live ok · queue role not required (PostgreSQL is the broker)"
		default:
			row.Detail = "Live target not ready"
		}
		out = append(out, *row)
	}
	return out
}

func embeddedRedisProbe(snap Snapshot) []RedisEmbeddedView {
	out := make([]RedisEmbeddedView, 0, len(snap.Environments))
	for _, env := range snap.Environments {
		ns := env.Namespace
		key := ns + "/redis"
		d, ok := snap.Deployments[key]
		if !ok {
			out = append(out, RedisEmbeddedView{
				Namespace: ns, Host: "redis", Reach: probe.ReachOK,
				Detail: "not deployed (no " + key + " Deployment)",
			})
			continue
		}
		desired := d.Status.Replicas
		if desired == 0 && d.Spec.Replicas != nil {
			desired = *d.Spec.Replicas
		}
		if desired == 0 {
			out = append(out, RedisEmbeddedView{
				Namespace: ns, Host: "redis", Reach: probe.ReachOK,
				Detail: "scaled to zero",
			})
			continue
		}
		reach, detail := snap.DeploymentReach(&d)
		image := deploymentImage(&d)
		out = append(out, RedisEmbeddedView{
			Namespace: ns,
			Host:      "redis",
			Reach:     reach,
			Detail:    detail + " · single instance live+queue db=0",
			Image:     image,
		})
	}
	return out
}

func deploymentImage(d *appsv1.Deployment) string {
	if len(d.Spec.Template.Spec.Containers) == 0 {
		return ""
	}
	return d.Spec.Template.Spec.Containers[0].Image
}

func redisBackupDep(snap Snapshot, minioReach probe.Reachability) ServiceDependencyView {
	nfsHot := snap.NFSHot
	reach := probe.ReachDegraded
	detail := "RDB → s3://redis-backup @ MinIO"
	if minioReach == probe.ReachOK && nfsHot.Reachability == probe.ReachOK {
		reach = probe.ReachDegraded
		detail = "MinIO ready · CronJob redis-cli --rdb not deployed yet"
	}
	if minioReach != probe.ReachOK {
		detail += " · MinIO not ready"
	}
	return ServiceDependencyView{
		ID: "redis-backup", Label: "RDB backup (nfs-hot)", Reachability: reach, Detail: detail,
	}
}

// redisLanAccessProbe reads the NodePort Service of each instance the
// datastores config opens to the LAN (lan_service).
func redisLanAccessProbe(ctx context.Context, clientset kubernetes.Interface, ns string, specs []redisTargetSpec) []RedisLanEndpointView {
	host := firstReadyNodeInternalIP(ctx, clientset)
	var out []RedisLanEndpointView

	for _, spec := range specs {
		if spec.LanService == "" {
			continue
		}
		view := RedisLanEndpointView{
			Name:        spec.Name,
			Environment: spec.Environment,
			Role:        spec.Role,
			Database:    spec.LanDatabase,
			Reach:       probe.ReachDegraded,
		}

		svc, err := clientset.CoreV1().Services(ns).Get(ctx, spec.LanService, metav1.GetOptions{})
		if err != nil {
			view.Detail = fmt.Sprintf("NodePort service %s not found — apply k8s/data/redis/redis-nodeport.yaml", spec.LanService)
			out = append(out, view)
			continue
		}

		var nodePort int32
		for _, p := range svc.Spec.Ports {
			if p.Name == "redis" || p.Port == 6379 {
				nodePort = p.NodePort
				break
			}
		}
		if nodePort == 0 {
			view.Detail = fmt.Sprintf("%s has no NodePort assigned", spec.LanService)
			out = append(out, view)
			continue
		}
		view.NodePort = int(nodePort)

		if host == "" {
			view.Detail = fmt.Sprintf("NodePort %d ready; no Ready node IP resolved", nodePort)
			out = append(out, view)
			continue
		}

		view.Available = true
		view.Host = host
		view.Endpoint = fmt.Sprintf("%s:%d", host, nodePort)
		view.Reach = probe.ReachOK
		view.Detail = "LAN-only · no password on these instances"
		out = append(out, view)
	}

	return out
}

func summarizeRedisStatus(r RedisStatusResponse) (probe.Reachability, string) {
	if r.TargetsReady == r.TargetsTotal && r.TargetsTotal > 0 && r.EmbeddedActive == 0 {
		return probe.ReachOK, "All data namespace targets ready · no embedded redis active"
	}
	// Live targets ready (queue may be retired standby) + embedded still serving Trade envs.
	if r.TargetsReady > 0 && r.EmbeddedActive > 0 {
		return probe.ReachOK, fmt.Sprintf(
			"Data namespace targets ready · %d embedded redis active",
			r.EmbeddedActive,
		)
	}
	if r.TargetsReady > 0 {
		return probe.ReachOK, fmt.Sprintf(
			"%d/%d data namespace targets ready",
			r.TargetsReady, r.TargetsTotal,
		)
	}
	if r.EmbeddedActive > 0 {
		return probe.ReachOK, fmt.Sprintf(
			"Embedded redis in %d namespace(s) · no data namespace target ready",
			r.EmbeddedActive,
		)
	}
	return probe.ReachDegraded, "No Redis live targets and no embedded redis"
}

// RedisTargetDependencies is one dependency per Redis instance the platform
// expects in the data namespace, in catalog order.
func RedisTargetDependencies(snap Snapshot) []ServiceDependencyView {
	ns := snap.Datastores.RedisNamespace()
	out := make([]ServiceDependencyView, 0, len(snap.Datastores.Redis))
	for _, spec := range snap.Datastores.Redis {
		out = append(out, redisTargetDep(snap, ns, spec))
	}
	return out
}

func redisTargetDep(snap Snapshot, ns string, spec redisTargetSpec) ServiceDependencyView {
	inst := probeRedisTarget(spec, ns, snap, nil)
	return ServiceDependencyView{
		ID:           "redis-target-" + spec.Name,
		Label:        fmt.Sprintf("%s (%s · %s)", spec.Name, spec.Environment, spec.Role),
		Reachability: inst.Reach,
		Detail:       inst.Detail,
	}
}

// EmbeddedRedisDependency is the redis Deployment still running in an
// application namespace, nil when there is none or it is scaled to zero.
func EmbeddedRedisDependency(snap Snapshot, namespace string) *ServiceDependencyView {
	key := namespace + "/redis"
	d, ok := snap.Deployments[key]
	if !ok {
		return nil
	}
	desired := d.Status.Replicas
	if desired == 0 && d.Spec.Replicas != nil {
		desired = *d.Spec.Replicas
	}
	if desired == 0 {
		return nil
	}
	reach, detail := snap.DeploymentReach(&d)
	return &ServiceDependencyView{
		ID:           "embedded-redis-" + namespace,
		Label:        fmt.Sprintf("Embedded redis (%s)", namespace),
		Reachability: reach,
		Detail:       detail,
	}
}
