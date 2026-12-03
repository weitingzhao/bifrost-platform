package cluster

import (
	"context"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/kubernetes"

	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
)

// The PostgreSQL and Redis status reads (postgres_status.go, redis_status.go,
// matrix_datastore.go; package datastore until 2026-11-20). This file is the
// rest of cluster's side of them: the connection and readiness snapshot they read
// through, and the names the backup, WAL repair and pod exec code here shares
// with them.

const (
	cnpgClusterName    = CNPGClusterName
	cnpgNamespace      = CNPGNamespace
	cnpgOperatorNS     = CNPGOperatorNamespace
	cnpgOperatorDeploy = CNPGOperatorDeployment
)

var cnpgClusterGVR = CNPGClusterGVR

// PostgresStatus answers GET /cluster/postgres.
func (s *Service) PostgresStatus(ctx context.Context) PostgresStatusResponse {
	return ReadPostgres(ctx, s.datastoreSource())
}

// RedisStatus answers GET /cluster/redis.
func (s *Service) RedisStatus(ctx context.Context) RedisStatusResponse {
	return ReadRedis(ctx, s.datastoreSource())
}

// DatastoreSnapshot is the connectivity matrix's reading of the datastores.
func (s *Service) DatastoreSnapshot(ctx context.Context) probe.DatastoreSnapshot {
	return MatrixSnapshot(ctx, s.datastoreSource())
}

// datastores is the cluster entry's datastores block; empty without an entry.
func (s *Service) datastores() config.DatastoreSpec {
	if s.entry == nil {
		return config.DatastoreSpec{}
	}
	return s.entry.Datastores
}

func (s *Service) datastoreSource() Source {
	return Source{
		ClusterID:    s.baseMeta(time.Now().UTC()).ClusterID,
		Environments: s.appEnvs,
		Client: func() (kubernetes.Interface, error) {
			clientset, _, err := s.buildClient()
			return clientset, err
		},
		Dynamic: s.buildDynamicClient,
		Snapshot: func(ctx context.Context) Snapshot {
			snap, _ := s.buildReadinessSnapshot(ctx)
			return snap.datastoreSnapshot()
		},
	}
}

func (snap readinessSnapshot) datastoreSnapshot() Snapshot {
	return Snapshot{
		Environments:    snap.appEnvs,
		Datastores:      snap.datastores,
		Deployments:     snap.deployments,
		MinIO:           MinIOReading{External: snap.minio.External, Reach: snap.minio.Reach, Detail: snap.minio.Detail, Endpoint: snap.minio.Endpoint, Issue: snap.minio.Issue, Error: snap.minio.Error},
		NFSHot:          clusterCapDep(snap, "storage-class-nfs-hot", "nfs-hot"),
		PostgresRole:    nodeCovDep(snap, "postgres-role", "PostgreSQL host nodes"),
		DeploymentReach: deploymentReach,
		DeploymentDep: func(namespace, name, label string) ServiceDependencyView {
			return deploymentDep(snap, namespace, name, label)
		},
	}
}

func minioDepLabeled(snap readinessSnapshot, label string) ServiceDependencyView {
	return MinIODependency(snap.datastoreSnapshot(), label)
}

func stringFromUnstructured(obj *unstructured.Unstructured, fields ...string) string {
	v, found, _ := unstructured.NestedString(obj.Object, fields...)
	if !found {
		return ""
	}
	return v
}
