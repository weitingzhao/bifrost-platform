package cluster

import (
	"context"
	"testing"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
)

// LANE-FDNENGINE: the UI engine words the postgres status from these codes
// instead of the summary and detail sentences.
func TestPostgresSummaryCodes(t *testing.T) {
	ok := ServiceDependencyView{Reachability: probe.ReachOK}
	base := PostgresStatusResponse{Operator: ok, CnpgCluster: ok, Backup: ok, InstancesSpec: 2, InstancesReady: 2}
	cases := []struct {
		name   string
		edit   func(*PostgresStatusResponse)
		code   string
		active int
	}{
		{"ready", func(*PostgresStatusResponse) {}, "ready", 0},
		{"cluster fail", func(r *PostgresStatusResponse) { r.CnpgCluster.Reachability = probe.ReachFail }, "cnpg_unavailable", 0},
		{"one ready", func(r *PostgresStatusResponse) { r.InstancesReady = 1 }, "ha_forming", 0},
		{"backup", func(r *PostgresStatusResponse) { r.Backup.Reachability = probe.ReachDegraded }, "backup_incomplete", 0},
		{"embedded", func(r *PostgresStatusResponse) {
			r.Embedded = []PostgresLegacyView{
				{Reach: probe.ReachDegraded, Observed: "counted"},
				{Reach: probe.ReachOK, Observed: "not_deployed"},
				{Reach: probe.ReachOK, Observed: "scaled_to_zero"},
			}
		}, "embedded_active", 1},
	}
	for _, c := range cases {
		r := base
		c.edit(&r)
		_, _, code, active := summarizePostgresStatus(r)
		if code != c.code || active != c.active {
			t.Errorf("%s: code %q active %d, want %q %d", c.name, code, active, c.code, c.active)
		}
	}
}

func TestPostgresLanAccessReason(t *testing.T) {
	if v := lanAccessProbe(context.Background(), fake.NewSimpleClientset()); v.Reason != "service_missing" {
		t.Fatalf("no service: %+v", v)
	}
	svc := &corev1.Service{ObjectMeta: metav1.ObjectMeta{Name: cnpgLanServiceName, Namespace: CNPGNamespace},
		Spec: corev1.ServiceSpec{Ports: []corev1.ServicePort{{Name: "postgres", Port: 5432, NodePort: 30432}}}}
	if v := lanAccessProbe(context.Background(), fake.NewSimpleClientset(svc)); v.Reason != "no_ready_node" || v.NodePort != 30432 {
		t.Fatalf("no node: %+v", v)
	}
	node := &corev1.Node{ObjectMeta: metav1.ObjectMeta{Name: "n1"}, Status: corev1.NodeStatus{
		Conditions: []corev1.NodeCondition{{Type: corev1.NodeReady, Status: corev1.ConditionTrue}},
		Addresses:  []corev1.NodeAddress{{Type: corev1.NodeInternalIP, Address: "10.0.0.9"}}}}
	if v := lanAccessProbe(context.Background(), fake.NewSimpleClientset(svc, node)); v.Reason != "ok" || v.Endpoint != "10.0.0.9:30432" {
		t.Fatalf("ok: %+v", v)
	}
}
