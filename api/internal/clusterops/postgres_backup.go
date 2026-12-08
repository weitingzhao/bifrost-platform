package clusterops

import (
	"context"
	"fmt"
	"strings"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// The on-demand CNPG backup (cluster/postgres_backup.go until 2026-12-08;
// the backup status read, PostgresBackupStatus, stays cluster's).

// TriggerPostgresBackup creates an on-demand CNPG Backup, unless one is
// already in progress.
func TriggerPostgresBackup(ctx context.Context, c *cluster.Service) (cluster.ActuationResponse, error) {
	now := time.Now().UTC()
	name := fmt.Sprintf("bifrost-postgres-ondemand-%s", now.Format("20060102-150405"))
	resp := cluster.ActuationResponse{
		Action:      "trigger_cnpg_backup",
		Target:      cluster.CNPGNamespace + "/" + name,
		GeneratedAt: now,
	}
	dyn, err := c.DynamicClient()
	if err != nil {
		resp.Message = err.Error()
		return resp, err
	}
	if list, lerr := dyn.Resource(cluster.CNPGBackupGVR).Namespace(cluster.CNPGNamespace).List(ctx, metav1.ListOptions{}); lerr == nil {
		if running := pickInProgressBackupName(list.Items); running != "" {
			resp.OK = true
			resp.Target = cluster.CNPGNamespace + "/" + running
			resp.Message = "backup already in progress: " + running
			return resp, nil
		}
	}
	obj := newOnDemandBackupCR(name, now)
	created, err := dyn.Resource(cluster.CNPGBackupGVR).Namespace(cluster.CNPGNamespace).Create(ctx, obj, metav1.CreateOptions{})
	if err != nil {
		if apierrors.IsAlreadyExists(err) {
			resp.OK = true
			resp.Message = "backup CR already exists"
			return resp, nil
		}
		resp.Message = err.Error()
		return resp, err
	}
	resp.OK = true
	resp.Changed = true
	resp.Message = fmt.Sprintf("created Backup %s", created.GetName())
	return resp, nil
}

func isInProgressBackupPhase(phase string) bool {
	switch strings.ToLower(strings.TrimSpace(phase)) {
	case "started", "running", "waitingforwal", "finalizing":
		return true
	default:
		return false
	}
}

func pickInProgressBackupName(items []unstructured.Unstructured) string {
	for i := range items {
		name := strings.TrimSpace(items[i].GetName())
		if !cluster.IsSafeBackupCRName(name) {
			continue
		}
		phase := strings.ToLower(strings.TrimSpace(cluster.StringFromUnstructured(&items[i], "status", "phase")))
		if isInProgressBackupPhase(phase) {
			return name
		}
	}
	return ""
}

func newOnDemandBackupCR(name string, now time.Time) *unstructured.Unstructured {
	return &unstructured.Unstructured{
		Object: map[string]any{
			"apiVersion": "postgresql.cnpg.io/v1",
			"kind":       "Backup",
			"metadata": map[string]any{
				"name":      name,
				"namespace": cluster.CNPGNamespace,
				"labels": map[string]any{
					"app.kubernetes.io/name":    "bifrost-postgres",
					"app.kubernetes.io/part-of": "bifrost",
					"bifrost.dev/triggered-by":  "ops-autopilot",
					"bifrost.dev/triggered-at":  now.UTC().Format("20060102-150405"),
				},
			},
			"spec": map[string]any{
				"method": "barmanObjectStore",
				"cluster": map[string]any{
					"name": cluster.CNPGClusterName,
				},
			},
		},
	}
}
