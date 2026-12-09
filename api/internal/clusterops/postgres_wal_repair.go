package clusterops

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"regexp"
	"strings"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/kubernetes"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
	"github.com/weitingzhao/bifrost-platform/api/internal/maintainer"
	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

const (
	minioDeployName    = "minio"
	minioContainerName = "minio"
	minioSecretName    = "minio-backup"
	minioBucketName    = "bifrost-postgres-backup"
	minioWalsRelDir    = "bifrost-postgres/wals"
)

var (
	uncompressedHistoryName = regexp.MustCompile(`(?i)^[0-9a-f]{8}\.history$`)
	historyGZName           = regexp.MustCompile(`(?i)^[0-9a-f]{8}\.history\.gz$`)
	// failedBackupMaxAge is how long a failed Backup CR is kept for a postmortem.
	// The sweep removes only those strictly older than this.
	failedBackupMaxAge = 30 * 24 * time.Hour
)

// The CNPG WAL store repair and the failed-backup sweep
// (cluster/postgres_wal_repair.go until 2026-12-08). The backup phase and
// WAL archiving reads they share with the backup status stay cluster's.

// PostgresWalRepairResponse is the Autopilot / Agent actuation for MinIO WAL
// object-store repair + an on-demand Backup. It does not delete Backup CRs
// (TD-131); SweepExpiredFailedBackupCRs removes failed ones older than 30 days.
type PostgresWalRepairResponse struct {
	cluster.ActuationResponse
	MinIOReady      bool     `json:"minio_ready"`
	MinIOExternal   bool     `json:"minio_external,omitempty"`
	MinIOEndpoint   string   `json:"minio_endpoint,omitempty"`
	BucketOK        bool     `json:"bucket_ok"`
	ProbeOK         bool     `json:"probe_ok"`
	ClearedObjects  []string `json:"cleared_objects,omitempty"`
	DeletedBackups  []string `json:"deleted_backups,omitempty"`
	TriggeredBackup string   `json:"triggered_backup,omitempty"`
	WalArchiving    string   `json:"wal_archiving,omitempty"`
}

func isUncompressedHistoryObject(name string) bool {
	return uncompressedHistoryName.MatchString(strings.TrimSpace(name))
}

func isHistoryGZObject(name string) bool {
	return historyGZName.MatchString(strings.TrimSpace(name))
}

func isSafeMinioRelPath(rel string) bool {
	rel = strings.TrimSpace(rel)
	if rel == "" || strings.Contains(rel, "..") || strings.HasPrefix(rel, "/") {
		return false
	}
	return true
}

func RepairPostgresWalStore(ctx context.Context, c *cluster.Service) (PostgresWalRepairResponse, error) {
	now := time.Now().UTC()
	resp := PostgresWalRepairResponse{
		ActuationResponse: cluster.ActuationResponse{
			Action:      "repair_cnpg_wal_store",
			Target:      cluster.CNPGNamespace + "/minio+" + cluster.CNPGClusterName,
			GeneratedAt: now,
		},
	}

	clientset, _, err := c.KubernetesClient()
	if err != nil {
		resp.Message = err.Error()
		return resp, err
	}
	backend := c.ResolveMinioBackend(ctx, clientset)
	if backend.External {
		// MinIO outside the cluster (the NAS since 2026-10-06): nothing here can
		// restart it or exec into it, and the in-cluster minio Deployment must stay
		// at 0 — it would be a second server on the same data directory.
		resp.MinIOExternal = true
		resp.MinIOEndpoint = backend.Endpoint
		if backend.Reach != probe.ReachOK {
			err := fmt.Errorf("%s (not touching the in-cluster minio Deployment; restart the external MinIO)", backend.Detail)
			resp.Message = err.Error()
			return resp, err
		}
		resp.MinIOReady = true
		resp.ProbeOK = true // /minio/health/cluster answers 200 only with write quorum
	} else {
		if err := ensureMinioReady(ctx, c, &resp); err != nil {
			resp.Message = err.Error()
			return resp, err
		}
		resp.MinIOReady = true

		if err := repairMinioWALObjects(ctx, c, &resp); err != nil {
			resp.Message = err.Error()
			return resp, err
		}
	}

	trig, trigErr := TriggerPostgresBackup(ctx, c)
	if trigErr != nil {
		resp.Message = "wal store repaired but trigger backup failed: " + trigErr.Error()
		return resp, trigErr
	}
	resp.TriggeredBackup = strings.TrimPrefix(trig.Target, cluster.CNPGNamespace+"/")
	if trig.Changed {
		resp.Changed = true
	}

	resp.WalArchiving = readWalArchivingDetail(ctx, c)
	resp.OK = true
	parts := []string{"minio probe ok"}
	if resp.MinIOExternal {
		parts = []string{"minio healthy at " + strings.TrimPrefix(resp.MinIOEndpoint, "http://") + " (outside the cluster)"}
	}
	if len(resp.ClearedObjects) > 0 {
		parts = append(parts, fmt.Sprintf("cleared %d object(s)", len(resp.ClearedObjects)))
	}
	if resp.TriggeredBackup != "" {
		parts = append(parts, "created "+resp.TriggeredBackup)
	}
	resp.Message = strings.Join(parts, " · ")
	return resp, nil
}

func ensureMinioReady(ctx context.Context, c *cluster.Service, resp *PostgresWalRepairResponse) error {
	clientset, _, err := c.KubernetesClient()
	if err != nil {
		return err
	}
	pod, err := minioPodName(ctx, clientset)
	if err != nil {
		// Best-effort restart then retry once.
		_, _ = RolloutRestart(ctx, c, cluster.RolloutRestartRequest{
			Namespace: cluster.CNPGNamespace, Kind: "Deployment", Name: minioDeployName,
		})
		deadline := time.Now().Add(25 * time.Second)
		for time.Now().Before(deadline) {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(2 * time.Second):
			}
			pod, err = minioPodName(ctx, clientset)
			if err == nil {
				break
			}
		}
		if err != nil {
			return fmt.Errorf("minio not ready: %w", err)
		}
		resp.Changed = true
	}
	_ = pod
	return nil
}

func minioPodName(ctx context.Context, clientset kubernetes.Interface) (string, error) {
	list, err := clientset.CoreV1().Pods(cluster.CNPGNamespace).List(ctx, metav1.ListOptions{
		LabelSelector: "app.kubernetes.io/name=minio",
	})
	if err != nil {
		return "", err
	}
	for i := range list.Items {
		p := &list.Items[i]
		if p.DeletionTimestamp != nil {
			continue
		}
		if p.Status.Phase != corev1.PodRunning {
			continue
		}
		ready := false
		for _, c := range p.Status.ContainerStatuses {
			if c.Name == minioContainerName && c.Ready {
				ready = true
				break
			}
		}
		if ready {
			return p.Name, nil
		}
	}
	return "", fmt.Errorf("no Ready minio pod in %s", cluster.CNPGNamespace)
}

func minioCredentials(ctx context.Context, c *cluster.Service) (accessKey, secretKey string, err error) {
	clientset, _, err := c.KubernetesClient()
	if err != nil {
		return "", "", err
	}
	sec, err := clientset.CoreV1().Secrets(cluster.CNPGNamespace).Get(ctx, minioSecretName, metav1.GetOptions{})
	if err != nil {
		return "", "", fmt.Errorf("secret %s/%s: %w", cluster.CNPGNamespace, minioSecretName, err)
	}
	ak := strings.TrimSpace(string(sec.Data["ACCESS_KEY_ID"]))
	sk := strings.TrimSpace(string(sec.Data["SECRET_ACCESS_KEY"]))
	if ak == "" || sk == "" {
		return "", "", fmt.Errorf("secret %s missing ACCESS_KEY_ID/SECRET_ACCESS_KEY", minioSecretName)
	}
	return ak, sk, nil
}

func execOnMinio(ctx context.Context, c *cluster.Service, command ...string) (string, error) {
	if fn := c.PodExec(); fn != nil {
		kubeconfig := c.KubeconfigPath()
		return fn(ctx, kubeconfig, cluster.CNPGNamespace, minioDeployName, minioContainerName, command...)
	}
	clientset, _, err := c.KubernetesClient()
	if err != nil {
		return "", err
	}
	pod, err := minioPodName(ctx, clientset)
	if err != nil {
		return "", err
	}
	return c.ExecViaAPI(ctx, cluster.CNPGNamespace, pod, minioContainerName, command...)
}

func repairMinioWALObjects(ctx context.Context, c *cluster.Service, resp *PostgresWalRepairResponse) error {
	ak, sk, err := minioCredentials(ctx, c)
	if err != nil {
		return err
	}
	if _, err := execOnMinio(ctx, c, "mkdir", "-p", "/data/"+minioBucketName); err != nil {
		return fmt.Errorf("ensure bucket dir: %w", err)
	}
	if _, err := execOnMinio(ctx, c, "mc", "alias", "set", "local", "http://127.0.0.1:9000", ak, sk, "--api", "S3v4"); err != nil {
		return fmt.Errorf("mc alias: %w", err)
	}
	if _, err := execOnMinio(ctx, c, "mc", "mb", "--ignore-existing", "local/"+minioBucketName); err != nil {
		// Older mc uses -p; ignore if bucket already exists.
		if !strings.Contains(strings.ToLower(err.Error()), "already exist") {
			_, _ = execOnMinio(ctx, c, "mc", "mb", "-p", "local/"+minioBucketName)
		}
	}
	resp.BucketOK = true

	probeKey := fmt.Sprintf("local/%s/.bifrost-wal-probe-%d", minioBucketName, time.Now().UTC().Unix())
	if _, err := execOnMinio(ctx, c, "sh", "-c", fmt.Sprintf("printf probe | mc pipe %s", probeKey)); err != nil {
		return fmt.Errorf("minio put probe: %w", err)
	}
	_, _ = execOnMinio(ctx, c, "mc", "rm", "--force", probeKey)
	resp.ProbeOK = true

	walsDir := "/data/" + minioBucketName + "/" + minioWalsRelDir
	listing, lsErr := execOnMinio(ctx, c, "ls", "-1", walsDir)
	if lsErr != nil {
		// Empty / missing wals prefix is fine — first backup will create it.
		return nil
	}
	for _, name := range strings.Split(listing, "\n") {
		name = strings.TrimSpace(name)
		rel := minioWalsRelDir + "/" + name
		if !isSafeMinioRelPath(rel) {
			continue
		}
		fsPath := "/data/" + minioBucketName + "/" + rel
		s3Path := "local/" + minioBucketName + "/" + rel

		// Uncompressed *.history collides with barman gzip key *.history.gz on MinIO FS.
		if isUncompressedHistoryObject(name) {
			_, _ = execOnMinio(ctx, c, "mc", "rm", "--force", "--recursive", s3Path)
			if _, rmErr := execOnMinio(ctx, c, "rm", "-rf", fsPath); rmErr != nil {
				return fmt.Errorf("clear uncompressed history %s: %w", name, rmErr)
			}
			resp.ClearedObjects = append(resp.ClearedObjects, rel)
			resp.Changed = true
			continue
		}

		// Orphan xl.meta: object unlistable via S3 but directory remains → AccessDenied on PutObject.
		if isHistoryGZObject(name) {
			if _, statErr := execOnMinio(ctx, c, "mc", "stat", s3Path); statErr == nil {
				continue
			}
			_, _ = execOnMinio(ctx, c, "mc", "rm", "--force", "--recursive", s3Path)
			if _, rmErr := execOnMinio(ctx, c, "rm", "-rf", fsPath); rmErr != nil {
				return fmt.Errorf("clear orphan history.gz %s: %w", name, rmErr)
			}
			resp.ClearedObjects = append(resp.ClearedObjects, rel+" (orphan)")
			resp.Changed = true
		}
	}
	return nil
}

// FailedBackupSweepResponse is the separate cleanup for failed Backup CRs
// older than failedBackupMaxAge. Recent failures stay on the cluster.
type FailedBackupSweepResponse struct {
	cluster.ActuationResponse
	DeletedBackups []string `json:"deleted_backups,omitempty"`
}

// pickExpiredFailedBackupNames returns safe bifrost-postgres Backup names in
// phase failed or walArchivingFailing whose creation time is strictly older
// than maxAge. A missing creation time is kept (fail closed: do not erase a
// record we cannot age). Completed and in-progress backups are never selected.
func pickExpiredFailedBackupNames(items []unstructured.Unstructured, now time.Time, maxAge time.Duration) []string {
	var out []string
	for i := range items {
		name := strings.TrimSpace(items[i].GetName())
		if !cluster.IsSafeBackupCRName(name) {
			continue
		}
		phase := strings.ToLower(strings.TrimSpace(cluster.StringFromUnstructured(&items[i], "status", "phase")))
		if !cluster.IsStuckBackupPhase(phase) {
			continue
		}
		created := items[i].GetCreationTimestamp().Time
		if created.IsZero() || !now.After(created.Add(maxAge)) {
			continue
		}
		out = append(out, name)
	}
	return out
}

// SweepExpiredFailedBackupCRs deletes failed Backup CRs older than 30 days.
// RepairPostgresWalStore does not call this.
func SweepExpiredFailedBackupCRs(ctx context.Context, c *cluster.Service) (FailedBackupSweepResponse, error) {
	return sweepExpiredFailedBackupCRs(ctx, c, time.Now().UTC())
}

func sweepExpiredFailedBackupCRs(ctx context.Context, c *cluster.Service, now time.Time) (FailedBackupSweepResponse, error) {
	resp := FailedBackupSweepResponse{
		ActuationResponse: cluster.ActuationResponse{
			Action:      "sweep_expired_failed_backups",
			Target:      cluster.CNPGNamespace + "/backups",
			GeneratedAt: now,
		},
	}
	dyn, err := c.DynamicClient()
	if err != nil {
		resp.Message = err.Error()
		return resp, err
	}
	list, err := dyn.Resource(cluster.CNPGBackupGVR).Namespace(cluster.CNPGNamespace).List(ctx, metav1.ListOptions{})
	if err != nil {
		resp.Message = err.Error()
		return resp, fmt.Errorf("list backups: %w", err)
	}
	names := pickExpiredFailedBackupNames(list.Items, now, failedBackupMaxAge)
	var deleted []string
	for _, name := range names {
		err := dyn.Resource(cluster.CNPGBackupGVR).Namespace(cluster.CNPGNamespace).Delete(ctx, name, metav1.DeleteOptions{})
		if apierrors.IsNotFound(err) {
			continue
		}
		if err != nil {
			resp.DeletedBackups = deleted
			resp.Message = err.Error()
			return resp, fmt.Errorf("delete Backup %s: %w", name, err)
		}
		deleted = append(deleted, name)
	}
	resp.DeletedBackups = deleted
	resp.OK = true
	resp.Changed = len(deleted) > 0
	if len(deleted) == 0 {
		resp.Message = "no failed Backup older than 30 days"
		return resp, nil
	}
	resp.Message = fmt.Sprintf("deleted failed Backup older than 30 days: %s", strings.Join(deleted, ","))
	return resp, nil
}

// StartUpkeep runs the 30-day cleanup once a day and keeps the database
// primary's node label right (postgres_role_label.go) when
// PLATFORM_BACKUP_CR_SWEEP=1 (PROD platform-workers). Other processes,
// including STG, leave Backup CRs and node labels alone.
func StartUpkeep(ctx context.Context, c *cluster.Service) {
	if strings.TrimSpace(os.Getenv("PLATFORM_BACKUP_CR_SWEEP")) != "1" {
		return
	}
	startPostgresRoleSync(ctx, c)
	safego.Go("cluster.failedBackupSweep", func() {
		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		run := func() {
			id := maintainer.PlatformID(maintainer.LoopBackupSweep)
			resp, err := SweepExpiredFailedBackupCRs(ctx, c)
			if err != nil {
				slog.Warn("failed backup sweep", "err", err, "message", resp.Message)
				maintainer.Failure(id)
				return
			}
			slog.Info("failed backup sweep", "deleted", len(resp.DeletedBackups), "message", resp.Message)
			maintainer.Success(id)
		}
		run()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				run()
			}
		}
	})
}

func readWalArchivingDetail(ctx context.Context, c *cluster.Service) string {
	dyn, err := c.DynamicClient()
	if err != nil {
		return err.Error()
	}
	obj, err := dyn.Resource(cluster.CNPGClusterGVR).Namespace(cluster.CNPGNamespace).Get(ctx, cluster.CNPGClusterName, metav1.GetOptions{})
	if err != nil {
		return err.Error()
	}
	ok, detail := cluster.ParseWalArchivingCondition(obj)
	if ok {
		if detail == "" {
			return "ok"
		}
		return "ok · " + detail
	}
	if detail == "" {
		return "fail"
	}
	return "fail · " + detail
}
