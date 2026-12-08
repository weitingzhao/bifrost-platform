package clusterops

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

func TestScaleDaemonFromZeroBlockedByD10(t *testing.T) {
	deploy := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Name: "daemon", Namespace: "bifrost-stg"},
		Spec:       appsv1.DeploymentSpec{Replicas: int32Ptr(0)},
	}
	clientset := fake.NewSimpleClientset(deploy)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) {
		return clientset, "fake", nil
	})

	resp, err := Scale(t.Context(), svc, cluster.ScaleRequest{
		Namespace: "bifrost-stg",
		Kind:      "Deployment",
		Name:      "daemon",
		Replicas:  2,
	})
	if err == nil {
		t.Fatal("expected D10 error")
	}
	if resp.OK {
		t.Fatalf("expected ok=false, got %+v", resp)
	}
	if !strings.Contains(resp.Message, "BLOCKED (D10)") {
		t.Fatalf("message=%q", resp.Message)
	}
}

func TestScaleDaemonDownAllowed(t *testing.T) {
	deploy := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Name: "daemon", Namespace: "bifrost-prod"},
		Spec:       appsv1.DeploymentSpec{Replicas: int32Ptr(2)},
	}
	clientset := fake.NewSimpleClientset(deploy)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) {
		return clientset, "fake", nil
	})

	resp, err := Scale(t.Context(), svc, cluster.ScaleRequest{
		Namespace: "bifrost-prod",
		Kind:      "Deployment",
		Name:      "daemon",
		Replicas:  0,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !resp.OK || !resp.Changed {
		t.Fatalf("unexpected response: %+v", resp)
	}
}

// TestScaleDaemonUpFromNonZeroBlocked is the TD-222 ratchet: PROD daemon
// already runs at 2, and 2→3 must be refused while D10 is not UNLOCKED.
func TestScaleDaemonUpFromNonZeroBlocked(t *testing.T) {
	resp, err := scaleDaemon(t, "bifrost-prod", 2, 3, "")
	if err == nil || resp.OK || !strings.Contains(resp.Message, "BLOCKED (D10)") {
		t.Fatalf("2→3 in bifrost-prod must be blocked, err=%v resp=%+v", err, resp)
	}
}

// TestScaleDaemonReplicaChanges covers 0→1, 1→2 and 2→3 in every Trade
// namespace, and allows scale-down. The spine is unread (fail closed).
func TestScaleDaemonReplicaChanges(t *testing.T) {
	cases := []struct {
		ns      string
		from    int32
		to      int32
		wantErr bool
	}{
		{"bifrost-dev", 0, 1, true},
		{"bifrost-stg", 0, 1, true},
		{"bifrost-prod", 0, 1, true},
		{"bifrost-dev", 1, 2, true},
		{"bifrost-stg", 1, 2, true},
		{"bifrost-prod", 1, 2, true},
		{"bifrost-dev", 2, 3, true},
		{"bifrost-stg", 2, 3, true},
		{"bifrost-prod", 2, 3, true},
		{"bifrost-dev", 1, 0, false},
		{"bifrost-stg", 2, 0, false},
		{"bifrost-prod", 2, 1, false},
		{"bifrost-prod", 3, 2, false},
	}
	for _, tc := range cases {
		t.Run(fmt.Sprintf("%s_%d_to_%d", tc.ns, tc.from, tc.to), func(t *testing.T) {
			resp, err := scaleDaemon(t, tc.ns, tc.from, tc.to, "")
			if tc.wantErr {
				if err == nil || resp.OK || !strings.Contains(resp.Message, "BLOCKED (D10)") {
					t.Fatalf("expected D10 block, err=%v resp=%+v", err, resp)
				}
				return
			}
			if err != nil || !resp.OK || !resp.Changed {
				t.Fatalf("scale-down must be allowed, err=%v resp=%+v", err, resp)
			}
		})
	}
}

func TestScaleDaemonUpAllowedWhenD10Unlocked(t *testing.T) {
	path := writeSpine(t, "UNLOCKED")
	for _, tc := range []struct{ from, to int32 }{{0, 1}, {1, 2}, {2, 3}} {
		resp, err := scaleDaemon(t, "bifrost-prod", tc.from, tc.to, path)
		if err != nil || !resp.OK || !resp.Changed {
			t.Fatalf("%d→%d with D10 UNLOCKED: err=%v resp=%+v", tc.from, tc.to, err, resp)
		}
	}
}

func TestScaleDaemonUpBlockedWhenSpineMissingD10(t *testing.T) {
	path := writeSpine(t, "")
	resp, err := scaleDaemon(t, "bifrost-dev", 1, 2, path)
	if err == nil || resp.OK {
		t.Fatalf("missing D10 must fail closed, resp=%+v", resp)
	}
}

// 决定 2026-12-01 #826: the guard reads d10.yaml; an UNLOCKED entry left in
// ops-context.yaml, or no d10.yaml at all, keeps it shut.
func TestScaleDaemonUpBlockedWithoutD10FileUnlocked(t *testing.T) {
	path := writeSpine(t, "UNLOCKED")
	d10 := "decisions:\n  - id: D10\n    status: BLOCKED\n    conclusion: test\n"
	if err := os.WriteFile(filepath.Join(filepath.Dir(path), "d10.yaml"), []byte(d10), 0o644); err != nil {
		t.Fatal(err)
	}
	resp, err := scaleDaemon(t, "bifrost-prod", 0, 1, path)
	if err == nil || resp.OK {
		t.Fatalf("d10.yaml BLOCKED must refuse scale-up, resp=%+v", resp)
	}
	if err := os.Remove(filepath.Join(filepath.Dir(path), "d10.yaml")); err != nil {
		t.Fatal(err)
	}
	resp, err = scaleDaemon(t, "bifrost-prod", 0, 1, path)
	if err == nil || resp.OK {
		t.Fatalf("missing d10.yaml must refuse scale-up, resp=%+v", resp)
	}
}

func TestScaleDaemonDownAllowedWhenSpineUnreadable(t *testing.T) {
	resp, err := scaleDaemon(t, "bifrost-prod", 2, 0, filepath.Join(t.TempDir(), "missing.yaml"))
	if err != nil || !resp.OK || !resp.Changed {
		t.Fatalf("scale-down must not depend on the spine, err=%v resp=%+v", err, resp)
	}
}

func scaleDaemon(t *testing.T, namespace string, from, to int32, spinePath string) (cluster.ActuationResponse, error) {
	t.Helper()
	deploy := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Name: "daemon", Namespace: namespace},
		Spec:       appsv1.DeploymentSpec{Replicas: int32Ptr(from)},
	}
	clientset := fake.NewSimpleClientset(deploy)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) {
		return clientset, "fake", nil
	})
	if spinePath != "" {
		svc.SetOpsContextPath(spinePath)
	}
	return Scale(t.Context(), svc, cluster.ScaleRequest{
		Namespace: namespace,
		Kind:      "Deployment",
		Name:      "daemon",
		Replicas:  to,
	})
}

// writeSpine writes a minimal ops-context.yaml and d10.yaml beside it with
// d10Status (the ops-context entry shows it is ignored). An empty d10Status
// omits D10 from both.
func writeSpine(t *testing.T, d10Status string) string {
	t.Helper()
	decisions := ""
	if d10Status != "" {
		decisions = fmt.Sprintf("  - id: D10\n    status: %s\n    conclusion: test\n", d10Status)
	}
	body := fmt.Sprintf(`meta:
  version: "1"
  catalog_version: "test"
deployment:
  phase: test
focus:
  headline: test focus
milestones:
  - id: m
    status: OPEN
decisions:
%s`, decisions)
	dir := t.TempDir()
	path := filepath.Join(dir, "ops-context.yaml")
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if d10Status != "" {
		d10 := fmt.Sprintf("decisions:\n  - id: D10\n    status: %s\n    conclusion: test\n", d10Status)
		if err := os.WriteFile(filepath.Join(dir, "d10.yaml"), []byte(d10), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return path
}

func TestScaleAccountSyncAllowedFromZero(t *testing.T) {
	deploy := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Name: "account-sync", Namespace: "bifrost-prod"},
		Spec:       appsv1.DeploymentSpec{Replicas: int32Ptr(0)},
	}
	clientset := fake.NewSimpleClientset(deploy)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) {
		return clientset, "fake", nil
	})

	resp, err := Scale(t.Context(), svc, cluster.ScaleRequest{
		Namespace: "bifrost-prod",
		Kind:      "Deployment",
		Name:      "account-sync",
		Replicas:  1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !resp.OK || !resp.Changed {
		t.Fatalf("unexpected response: %+v", resp)
	}
}

// Decision 2026-11-25 #783 (wall:106): scaling is tier B because it is undone
// by scaling back, so the record (the response message the audit keeps)
// names the replicas before as the way back.
func TestScaleRecordsTheReplicasBefore(t *testing.T) {
	deploy := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Name: "api", Namespace: "bifrost-dev"},
		Spec:       appsv1.DeploymentSpec{Replicas: int32Ptr(3)},
	}
	clientset := fake.NewSimpleClientset(deploy)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) { return clientset, "fake", nil })
	resp, err := Scale(t.Context(), svc, cluster.ScaleRequest{Namespace: "bifrost-dev", Kind: "Deployment", Name: "api", Replicas: 1})
	if err != nil || !resp.OK {
		t.Fatalf("scale: %v %+v", err, resp)
	}
	if !strings.Contains(resp.Message, "from 3 to 1") || !strings.Contains(resp.Message, "undo: scale back to 3") {
		t.Fatalf("message = %q, want the replicas before and the way back", resp.Message)
	}
}

func int32Ptr(v int32) *int32 { return &v }
