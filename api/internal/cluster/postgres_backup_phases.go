package cluster

import (
	"regexp"
	"strings"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// The CNPG Backup phase and WAL archiving reads the backup status
// (PostgresBackupStatus) uses. They were in postgres_wal_repair.go until
// 2026-12-08, when the WAL store repair and the failed-backup sweep moved to
// the compute domain's package clusterops, which reads them through the
// exported names below.

var safeBackupCRName = regexp.MustCompile(`^bifrost-postgres-[a-z0-9][-a-z0-9]*$`)

func isStuckBackupPhase(phase string) bool {
	switch strings.ToLower(strings.TrimSpace(phase)) {
	case "walarchivingfailing", "failed":
		return true
	default:
		return false
	}
}

func isSafeBackupCRName(name string) bool {
	return safeBackupCRName.MatchString(strings.TrimSpace(name))
}

func pickStuckBackupNames(items []unstructured.Unstructured) []string {
	var out []string
	for i := range items {
		name := strings.TrimSpace(items[i].GetName())
		if !isSafeBackupCRName(name) {
			continue
		}
		phase := strings.ToLower(strings.TrimSpace(stringFromUnstructured(&items[i], "status", "phase")))
		if isStuckBackupPhase(phase) {
			out = append(out, name)
		}
	}
	return out
}

func parseWalArchivingCondition(obj *unstructured.Unstructured) (ok bool, detail string) {
	if obj == nil {
		return false, "cluster CR missing"
	}
	raw, found, err := unstructured.NestedSlice(obj.Object, "status", "conditions")
	if err != nil || !found {
		return false, "no status.conditions"
	}
	for _, item := range raw {
		m, okm := item.(map[string]any)
		if !okm {
			continue
		}
		typ, _ := m["type"].(string)
		if !strings.EqualFold(typ, "ContinuousArchiving") {
			continue
		}
		status, _ := m["status"].(string)
		reason, _ := m["reason"].(string)
		msg, _ := m["message"].(string)
		detail = strings.TrimSpace(strings.Join([]string{reason, msg}, " · "))
		return strings.EqualFold(status, "True"), detail
	}
	return false, "ContinuousArchiving condition missing"
}

// IsStuckBackupPhase says whether a Backup phase is failed or
// walArchivingFailing.
func IsStuckBackupPhase(phase string) bool { return isStuckBackupPhase(phase) }

// IsSafeBackupCRName says whether a Backup name is one of bifrost-postgres's,
// the only ones the backup actions touch.
func IsSafeBackupCRName(name string) bool { return isSafeBackupCRName(name) }

// ParseWalArchivingCondition reads the CNPG Cluster's ContinuousArchiving
// condition: whether it holds, and its reason and message.
func ParseWalArchivingCondition(obj *unstructured.Unstructured) (ok bool, detail string) {
	return parseWalArchivingCondition(obj)
}
