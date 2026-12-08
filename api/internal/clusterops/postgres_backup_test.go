package clusterops

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// Moved from cluster/postgres_backup_test.go on 2026-12-08 with the backup
// trigger and the WAL repair they test.

func TestNewOnDemandBackupCR(t *testing.T) {
	now := time.Date(2026, 8, 10, 12, 30, 0, 0, time.UTC)
	obj := newOnDemandBackupCR("bifrost-postgres-ondemand-test", now)
	if obj.GetKind() != "Backup" || obj.GetName() != "bifrost-postgres-ondemand-test" {
		t.Fatalf("unexpected CR: kind=%s name=%s", obj.GetKind(), obj.GetName())
	}
	if obj.GetNamespace() != cluster.CNPGNamespace {
		t.Fatalf("ns = %s", obj.GetNamespace())
	}
	method := cluster.StringFromUnstructured(obj, "spec", "method")
	clusterName := cluster.StringFromUnstructured(obj, "spec", "cluster", "name")
	if method != "barmanObjectStore" || clusterName != cluster.CNPGClusterName {
		t.Fatalf("spec method=%s cluster=%s", method, clusterName)
	}
	labels := obj.GetLabels()
	if labels["bifrost.dev/triggered-by"] != "ops-autopilot" {
		t.Fatalf("triggered-by = %q", labels["bifrost.dev/triggered-by"])
	}
	if labels["bifrost.dev/triggered-at"] != "20260810-123000" {
		t.Fatalf("triggered-at label must be RFC3339-safe compact form, got %q", labels["bifrost.dev/triggered-at"])
	}
}

func TestInProgressAndHistoryHelpers(t *testing.T) {
	if !isInProgressBackupPhase("running") || isInProgressBackupPhase("completed") {
		t.Fatal("in-progress phase matcher")
	}
	if !isUncompressedHistoryObject("00000002.history") || isUncompressedHistoryObject("00000002.history.gz") {
		t.Fatal("uncompressed history matcher")
	}
	if !isHistoryGZObject("0000000A.history.gz") || isHistoryGZObject("00000002.history") {
		t.Fatal("history.gz matcher")
	}
	if isSafeMinioRelPath("../etc/passwd") || isSafeMinioRelPath("/abs") || !isSafeMinioRelPath("bifrost-postgres/wals/00000002.history") {
		t.Fatal("minio rel path safety")
	}
}
