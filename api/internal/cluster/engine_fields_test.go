package cluster

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	appsv1 "k8s.io/api/apps/v1"
	"k8s.io/client-go/kubernetes"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// LANE-FDNENGINE (2026-12-02): the UI engine asked for structured fields on
// Deployment dependencies, embedded postgres, the external MinIO and the
// client error, and agreed cluster_capabilities[].detail is no longer served.

func TestDeploymentDepCarriesCounts(t *testing.T) {
	missing := deploymentDep(readinessSnapshot{}, "cicd", "gitea", "Gitea")
	if missing.Observed != "not_deployed" || missing.Object != "Deployment/gitea" || missing.Namespace != "cicd" || missing.Ready != nil {
		t.Fatalf("missing: %+v", missing)
	}
	d := appsv1.Deployment{Spec: appsv1.DeploymentSpec{Replicas: int32Ptr(3)}, Status: appsv1.DeploymentStatus{ReadyReplicas: 2}}
	got := deploymentDep(readinessSnapshot{deployments: map[string]appsv1.Deployment{"cicd/gitea": d}}, "cicd", "gitea", "Gitea")
	if got.Observed != "counted" || got.Ready == nil || *got.Ready != 2 || got.Total == nil || *got.Total != 3 {
		t.Fatalf("counted: %+v", got)
	}
}

func TestEmbeddedPostgresCarriesReadyDesired(t *testing.T) {
	d := appsv1.Deployment{Spec: appsv1.DeploymentSpec{Replicas: int32Ptr(1)}, Status: appsv1.DeploymentStatus{Replicas: 1, ReadyReplicas: 0}}
	snap := Snapshot{
		Environments:    []config.AppEnv{{ID: "stg", Namespace: "ns"}},
		Deployments:     map[string]appsv1.Deployment{"ns/postgres": d},
		DeploymentReach: deploymentReach,
	}
	out := embeddedPostgresProbe(snap)
	if len(out) != 1 || out[0].Observed != "counted" || out[0].Ready == nil || *out[0].Ready != 0 || out[0].Desired == nil || *out[0].Desired != 1 {
		t.Fatalf("embedded: %+v", out)
	}
}

func TestExternalMinioIssueCodes(t *testing.T) {
	for _, c := range []struct {
		status int
		err    error
		issue  string
		errStr string
	}{
		{http.StatusOK, nil, "", ""},
		{http.StatusServiceUnavailable, nil, "quorum_lost", "HTTP 503"},
		{http.StatusTeapot, nil, "unexpected_status", "HTTP 418"},
		{0, errors.New("dial tcp: refused"), "unreachable", "dial tcp: refused"},
	} {
		svc, clientset := externalMinioService(t, c.status)
		svc.minioHealthProbe = func(context.Context, string) (int, error) { return c.status, c.err }
		b := svc.resolveMinioBackend(t.Context(), clientset)
		if b.Issue != c.issue || b.Error != c.errStr {
			t.Fatalf("status %d err %v: issue %q error %q", c.status, c.err, b.Issue, b.Error)
		}
		dep := MinIODependency(Snapshot{MinIO: MinIOReading{External: true, Reach: b.Reach, Endpoint: b.Endpoint, Issue: b.Issue, Error: b.Error}}, "MinIO")
		if dep.Observed != "external" || dep.Object != "Service/"+minioServiceName || dep.Endpoint != "http://192.168.10.20:9000" || dep.Error != c.errStr {
			t.Fatalf("dep: %+v", dep)
		}
		if (c.issue == "") != (len(dep.Issues) == 0) {
			t.Fatalf("issues: %+v", dep.Issues)
		}
	}
}

func TestReadPostgresClientErrorIsStructured(t *testing.T) {
	resp := ReadPostgres(context.Background(), Source{Client: func() (kubernetes.Interface, error) { return nil, errors.New("no kubeconfig") }})
	if resp.SummaryCode != "client_unavailable" || resp.Error != "no kubeconfig" {
		t.Fatalf("got code %q error %q", resp.SummaryCode, resp.Error)
	}
}

func TestCapabilityDetailNotServed(t *testing.T) {
	b, err := json.Marshal(ClusterCapabilityView{ID: "x", Detail: "sentence"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "detail") || strings.Contains(string(b), "sentence") {
		t.Fatalf("detail served: %s", b)
	}
}
