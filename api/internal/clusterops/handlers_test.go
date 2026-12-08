package clusterops

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// Origin: 2026-12-08, the write handlers' bodies moved here from
// cluster/handler.go. The audit record and the response are what the action
// wiring and its callers read: one record per call with the response's
// action, target and message, 200 with the response when it worked, 502 when
// the cluster refused, 400 for a body that cannot be read (and no record).
func TestHandleScaleRecordsAndAnswersAsBefore(t *testing.T) {
	deploy := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Name: "api", Namespace: "bifrost-dev"},
		Spec:       appsv1.DeploymentSpec{Replicas: int32Ptr(3)},
	}
	clientset := fake.NewSimpleClientset(deploy)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) { return clientset, "fake", nil })
	type entry struct{ action, target, status, detail string }
	var records []entry
	record := func(_ *http.Request, action, target, status, detail string) {
		records = append(records, entry{action, target, status, detail})
	}

	rec := httptest.NewRecorder()
	HandleScale(svc, record, rec, httptest.NewRequest(http.MethodPost, "/api/v1/cluster/workloads/scale",
		strings.NewReader(`{"namespace":"bifrost-dev","kind":"Deployment","name":"api","replicas":1}`)))
	var resp cluster.ActuationResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if rec.Code != http.StatusOK || !resp.OK || resp.Action != "scale" {
		t.Fatalf("scale: %d %+v", rec.Code, resp)
	}
	if len(records) != 1 || records[0] != (entry{"scale", resp.Target, "ok", resp.Message}) {
		t.Fatalf("records = %+v, want one matching %+v", records, resp)
	}

	records = nil
	rec = httptest.NewRecorder()
	HandleScale(svc, record, rec, httptest.NewRequest(http.MethodPost, "/api/v1/cluster/workloads/scale",
		strings.NewReader(`{"namespace":"bifrost-dev","kind":"Deployment","name":"missing","replicas":1}`)))
	if rec.Code != http.StatusBadGateway || len(records) != 1 || records[0].status != "failed" {
		t.Fatalf("missing deployment: %d, records %+v", rec.Code, records)
	}

	records = nil
	rec = httptest.NewRecorder()
	HandleScale(svc, record, rec, httptest.NewRequest(http.MethodPost, "/api/v1/cluster/workloads/scale", strings.NewReader(`not json`)))
	if rec.Code != http.StatusBadRequest || len(records) != 0 {
		t.Fatalf("bad body: %d, records %+v", rec.Code, records)
	}
}

// The port carries every write the forwarders of cluster name.
func TestClusterPortBindsEveryWrite(t *testing.T) {
	p := New().ClusterPort()
	for name, bound := range map[string]bool{
		"trigger": p.HandleTriggerPostgresBackup != nil, "repair": p.HandleRepairPostgresWalStore != nil, "sweep": p.HandleSweepExpiredFailedBackups != nil,
		"ensure": p.HandleEnsureBifrost != nil, "restart": p.HandleRolloutRestart != nil, "scale": p.HandleScale != nil, "delete": p.HandleDeletePod != nil,
		"cordon": p.HandleCordonNode != nil, "label": p.HandleLabelNode != nil, "uncordon": p.HandleUncordonNode != nil, "drain": p.HandleDrainNode != nil,
	} {
		if !bound {
			t.Errorf("%s is not bound", name)
		}
	}
	if p.RolloutRestart == nil || p.Scale == nil {
		t.Error("RolloutRestart or Scale is not bound")
	}
}
