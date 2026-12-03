package k8sstate_test

import (
	"context"
	"errors"
	"io/fs"
	"sync/atomic"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/statefile/k8sstate"
)

// 2026-12-03, LANE-FDNSTATEREAD: PROD workers sent about 2 ConfigMap GETs a
// second, one per catalog key every 36 s; a watched backend answers reads
// from its watch and sends no GET for a key it has seen.
func TestWatchedReadsSendNoGetForSeenKeys(t *testing.T) {
	cs := fake.NewSimpleClientset()
	var gets atomic.Int64
	cs.PrependReactor("get", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
		gets.Add(1)
		return false, nil, nil
	})
	b := k8sstate.New(ns, func() (kubernetes.Interface, error) { return cs, nil }).WithWatchedReads()
	ctx := context.Background()
	if err := b.Write(ctx, "catalog/seats.json", []byte("v1")); err != nil {
		t.Fatal(err)
	}
	before := gets.Load()
	for i := 0; i < 20; i++ {
		got, err := b.Read(ctx, "catalog/seats.json")
		if err != nil || string(got) != "v1" {
			t.Fatalf("read %q %v", got, err)
		}
	}
	if n := gets.Load() - before; n != 0 {
		t.Fatalf("%d GETs for 20 reads of a key the watch holds, want 0", n)
	}
}

// Read right after this process's own write sees the write, before the
// watch has carried it.
func TestWatchedReadSeesOwnWrite(t *testing.T) {
	cs := fake.NewSimpleClientset()
	b := k8sstate.New(ns, func() (kubernetes.Interface, error) { return cs, nil }).WithWatchedReads()
	ctx := context.Background()
	for _, v := range []string{"a", "b", "c"} {
		if err := b.Write(ctx, "approvals", []byte(v)); err != nil {
			t.Fatal(err)
		}
		got, err := b.Read(ctx, "approvals")
		if err != nil || string(got) != v {
			t.Fatalf("after writing %q read %q %v", v, got, err)
		}
	}
}

// A missing key is asked once; a labelled ConfigMap created later by
// another process reaches the reader through the watch.
func TestWatchedMissingKeyThenCreatedElsewhere(t *testing.T) {
	cs := fake.NewSimpleClientset()
	var gets atomic.Int64
	cs.PrependReactor("get", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
		gets.Add(1)
		return false, nil, nil
	})
	b := k8sstate.New(ns, func() (kubernetes.Interface, error) { return cs, nil }).WithWatchedReads()
	ctx := context.Background()
	for i := 0; i < 5; i++ {
		if _, err := b.Read(ctx, "questions"); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("missing key: %v", err)
		}
	}
	if n := gets.Load(); n != 1 {
		t.Fatalf("%d GETs for 5 reads of a missing key, want 1", n)
	}
	_, err := cs.CoreV1().ConfigMaps(ns).Create(ctx, &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{Name: k8sstate.Name("questions"), Namespace: ns,
			Labels: map[string]string{"bifrost.io/platform-state": "true"}},
		Data: map[string]string{"state.json": "q1"},
	}, metav1.CreateOptions{})
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		got, err := b.Read(ctx, "questions")
		if err == nil && string(got) == "q1" {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("the watch never carried the created key: %q %v", got, err)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// Positive control for the first test: the plain backend GETs every read.
func TestPlainReadsGetEveryTime(t *testing.T) {
	cs := fake.NewSimpleClientset()
	var gets atomic.Int64
	cs.PrependReactor("get", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
		gets.Add(1)
		return false, nil, nil
	})
	b := k8sstate.New(ns, func() (kubernetes.Interface, error) { return cs, nil })
	ctx := context.Background()
	if err := b.Write(ctx, "catalog/seats.json", []byte("v1")); err != nil {
		t.Fatal(err)
	}
	before := gets.Load()
	for i := 0; i < 3; i++ {
		if _, err := b.Read(ctx, "catalog/seats.json"); err != nil {
			t.Fatal(err)
		}
	}
	if n := gets.Load() - before; n != 3 {
		t.Fatalf("%d GETs for 3 plain reads, want 3", n)
	}
}
