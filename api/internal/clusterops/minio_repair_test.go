package clusterops

import (
	"context"
	"net/http"
	"strings"
	"testing"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	discoveryv1 "k8s.io/api/discovery/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// Moved from cluster/minio_backend_test.go on 2026-12-08 with the WAL repair
// it tests; the fixtures are that file's.

func strPtr(s string) *string { return &s }
func boolPtr(b bool) *bool    { return &b }

// externalMinioService is a cluster whose Service data/minio has no selector
// and an EndpointSlice on the NAS, and whose in-cluster minio Deployment is at
// 0; the MinIO health probe answers status.
func externalMinioService(t *testing.T, status int) (*cluster.Service, *fake.Clientset) {
	t.Helper()
	deploy := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Name: minioDeployName, Namespace: cluster.CNPGNamespace},
		Spec:       appsv1.DeploymentSpec{Replicas: int32Ptr(0)},
	}
	svcObj := &corev1.Service{ObjectMeta: metav1.ObjectMeta{Name: "minio", Namespace: cluster.CNPGNamespace}}
	slice := &discoveryv1.EndpointSlice{
		ObjectMeta: metav1.ObjectMeta{
			Name: "minio-nas", Namespace: cluster.CNPGNamespace,
			Labels: map[string]string{discoveryv1.LabelServiceName: "minio"},
		},
		AddressType: discoveryv1.AddressTypeIPv4,
		Ports: []discoveryv1.EndpointPort{
			{Name: strPtr("console"), Port: int32Ptr(9001)},
			{Name: strPtr("api"), Port: int32Ptr(9000)},
		},
		Endpoints: []discoveryv1.Endpoint{{Addresses: []string{"192.168.10.20"}, Conditions: discoveryv1.EndpointConditions{Ready: boolPtr(true)}}},
	}
	clientset := fake.NewSimpleClientset(svcObj, slice, deploy)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) { return clientset, "fake", nil })
	svc.SetMinioHealthProbeForTest(func(_ context.Context, endpoint string) (int, error) {
		if endpoint != "http://192.168.10.20:9000" {
			t.Fatalf("probed %q", endpoint)
		}
		return status, nil
	})
	return svc, clientset
}

// The case that matters: MinIO on the NAS is down. The repair must stop and say
// so, and must not restart (or otherwise touch) the in-cluster minio Deployment,
// which is 0 on purpose — a pod there would share the NAS MinIO's data directory.
func TestRepairWithUnhealthyExternalMinioLeavesDeploymentAlone(t *testing.T) {
	svc, clientset := externalMinioService(t, http.StatusServiceUnavailable)
	resp, err := RepairPostgresWalStore(t.Context(), svc)
	if err == nil || resp.OK {
		t.Fatalf("expected an error for an unhealthy external MinIO, got %+v", resp)
	}
	if !resp.MinIOExternal || resp.MinIOEndpoint != "http://192.168.10.20:9000" {
		t.Fatalf("response should name the external endpoint, got %+v", resp)
	}
	if !strings.Contains(resp.Message, "not touching the in-cluster minio Deployment") {
		t.Fatalf("message=%q", resp.Message)
	}
	d, gerr := clientset.AppsV1().Deployments(cluster.CNPGNamespace).Get(t.Context(), minioDeployName, metav1.GetOptions{})
	if gerr != nil {
		t.Fatal(gerr)
	}
	if *d.Spec.Replicas != 0 || len(d.Spec.Template.Annotations) != 0 {
		t.Fatalf("minio Deployment was touched: replicas=%d annotations=%v", *d.Spec.Replicas, d.Spec.Template.Annotations)
	}
	for _, a := range clientset.Actions() {
		if a.GetVerb() != "get" && a.GetVerb() != "list" {
			t.Fatalf("unexpected write to the cluster: %s %s", a.GetVerb(), a.GetResource().Resource)
		}
	}
}
