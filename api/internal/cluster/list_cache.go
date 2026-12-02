package cluster

import (
	"context"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
)

// listTTL is how long a cluster-wide list is shared between requests. A page
// opens several cluster reads at once; without sharing, each lists every pod
// and node itself, in parallel, with a copy of each list in memory.
const listTTL = 5 * time.Second

// listCache shares the cluster-wide pod and node lists: one list in flight
// at a time (singleflight), reused for listTTL.
type listCache struct {
	group singleflight.Group
	mu    sync.Mutex
	pods  cachedList[*corev1.PodList]
	nodes cachedList[*corev1.NodeList]
}

type cachedList[T any] struct {
	at  time.Time
	val T
}

func (s *Service) lists() *listCache {
	s.listOnce.Do(func() { s.listCache = &listCache{} })
	return s.listCache
}

// allPods lists the pods of every namespace, shared for listTTL.
func (s *Service) allPods(ctx context.Context, cs kubernetes.Interface) (*corev1.PodList, error) {
	c := s.lists()
	c.mu.Lock()
	if c.pods.val != nil && time.Since(c.pods.at) < listTTL {
		v := c.pods.val
		c.mu.Unlock()
		return v, nil
	}
	c.mu.Unlock()
	// The list outlives the caller that started it: other requests wait on it.
	shared := context.WithoutCancel(ctx)
	v, err, _ := c.group.Do("pods", func() (any, error) {
		c.mu.Lock()
		if c.pods.val != nil && time.Since(c.pods.at) < listTTL {
			v := c.pods.val
			c.mu.Unlock()
			return v, nil
		}
		c.mu.Unlock()
		list, err := cs.CoreV1().Pods("").List(shared, metav1.ListOptions{})
		if err != nil {
			return nil, err
		}
		c.mu.Lock()
		c.pods = cachedList[*corev1.PodList]{at: time.Now(), val: list}
		c.mu.Unlock()
		return list, nil
	})
	if err != nil {
		return nil, err
	}
	return v.(*corev1.PodList), nil
}

// allNodes lists the nodes, shared for listTTL.
func (s *Service) allNodes(ctx context.Context, cs kubernetes.Interface) (*corev1.NodeList, error) {
	c := s.lists()
	c.mu.Lock()
	if c.nodes.val != nil && time.Since(c.nodes.at) < listTTL {
		v := c.nodes.val
		c.mu.Unlock()
		return v, nil
	}
	c.mu.Unlock()
	shared := context.WithoutCancel(ctx)
	v, err, _ := c.group.Do("nodes", func() (any, error) {
		c.mu.Lock()
		if c.nodes.val != nil && time.Since(c.nodes.at) < listTTL {
			v := c.nodes.val
			c.mu.Unlock()
			return v, nil
		}
		c.mu.Unlock()
		list, err := cs.CoreV1().Nodes().List(shared, metav1.ListOptions{})
		if err != nil {
			return nil, err
		}
		c.mu.Lock()
		c.nodes = cachedList[*corev1.NodeList]{at: time.Now(), val: list}
		c.mu.Unlock()
		return list, nil
	})
	if err != nil {
		return nil, err
	}
	return v.(*corev1.NodeList), nil
}
