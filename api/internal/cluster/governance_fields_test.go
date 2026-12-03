package cluster

import (
	"errors"
	"testing"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	storagev1 "k8s.io/api/storage/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// LANE-FDNENGINE: the UI engine words a cluster capability row from these
// fields instead of the detail sentence; each case pins one field it reads.
func TestClusterCapabilityStructuredFields(t *testing.T) {
	retain := corev1.PersistentVolumeReclaimRetain
	scs := map[string]storagev1.StorageClass{"nfs-hot": {ObjectMeta: metav1.ObjectMeta{Name: "nfs-hot"}, Provisioner: "nfs.csi", ReclaimPolicy: &retain}}

	v := storageClassView(ClusterCapabilityView{}, scs, "nfs-hot", nil)
	if v.Probe != "storage_class" || v.Object != "nfs-hot" || v.Provisioner != "nfs.csi" || v.ReclaimPolicy != "Retain" || v.Error != "" {
		t.Fatalf("ready storage class: %+v", v)
	}
	v = storageClassView(ClusterCapabilityView{}, scs, "nfs-cold", nil)
	if v.Status != "missing" || v.Object != "nfs-cold" || v.Provisioner != "" {
		t.Fatalf("missing storage class: %+v", v)
	}
	v = storageClassView(ClusterCapabilityView{}, scs, "nfs-hot", errors.New("forbidden"))
	if v.Status != "unknown" || v.Error != "forbidden" {
		t.Fatalf("list error: %+v", v)
	}

	one := int32(1)
	deps := []appsv1.Deployment{{ObjectMeta: metav1.ObjectMeta{Name: "nfs-provisioner-hot-abc"}, Spec: appsv1.DeploymentSpec{Replicas: &one}, Status: appsv1.DeploymentStatus{ReadyReplicas: 0, Replicas: 0}}}
	v = nfsProvisionerView(ClusterCapabilityView{}, deps, "nfs-provisioner-hot", nil)
	if v.Probe != "deployment" || v.Object != "nfs-provisioner-hot-abc" || v.Ready == nil || *v.Ready != 0 || v.Desired == nil || *v.Desired != 1 {
		t.Fatalf("degraded deployment: %+v", v)
	}
	// A Deployment with no spec.replicas and no status used to dereference nil.
	deps = []appsv1.Deployment{{ObjectMeta: metav1.ObjectMeta{Name: "nfs-provisioner-cold-x"}}}
	v = nfsProvisionerView(ClusterCapabilityView{}, deps, "nfs-provisioner-cold", nil)
	if v.Desired == nil || *v.Desired != 0 {
		t.Fatalf("nil replicas: %+v", v)
	}
	v = nfsProvisionerView(ClusterCapabilityView{}, nil, "nfs-provisioner-cold", nil)
	if v.Status != "missing" || v.Object != "nfs-provisioner-cold" || v.Ready != nil {
		t.Fatalf("missing deployment: %+v", v)
	}

	if v = metricsServerCapabilityView(ClusterCapabilityView{}, false); v.Probe != "metrics_api" || v.Status != "missing" {
		t.Fatalf("metrics api: %+v", v)
	}
	for _, c := range missingClusterCapabilities("no kubeconfig") {
		if c.Probe != "none" || c.Error != "no kubeconfig" {
			t.Fatalf("no client: %+v", c)
		}
	}
}
