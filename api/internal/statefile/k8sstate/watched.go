package k8sstate

import (
	"context"
	"io/fs"
	"strconv"
	"sync"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/tools/cache"

	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// watchSync bounds the first list; a read before it is synced goes to the
// API server as before.
const watchSync = 15 * time.Second

// readCache answers Read from one WATCH of the namespace's labelled state
// ConfigMaps instead of a GET per read (LANE-FDNSTATEREAD: the map scan read
// about 250 keys every 36 s, 2 GETs a second per pod). Write and Update still
// GET for the resourceVersion they write against.
type readCache struct {
	namespace string
	store     cache.Store
	synced    func() bool

	mu sync.Mutex
	// mine is what this process wrote last, until the watch carries a
	// version at least as new: a read right after a write sees the write.
	mine map[string]*corev1.ConfigMap
	// absent are names a GET found missing; the watch clears one when it
	// sees the name created. Unlabelled ConfigMaps never enter the cache
	// and are read with a GET each time.
	absent map[string]bool
}

// WithWatchedReads makes Read answer from a watch of the labelled state
// ConfigMaps, started on first use. Only the server's process-wide backend
// sets it; tests that write through the clientset and read at once keep the
// plain GET.
func (b *Backend) WithWatchedReads() *Backend {
	b.watched = true
	return b
}

func (b *Backend) cache() *readCache {
	if !b.watched {
		return nil
	}
	b.cacheOnce.Do(func() {
		core, err := b.clients()
		if err != nil {
			return
		}
		b.rc = startReadCache(core, b.ns)
	})
	return b.rc
}

func startReadCache(core kubernetes.Interface, ns string) *readCache {
	rc := &readCache{namespace: ns, mine: map[string]*corev1.ConfigMap{}, absent: map[string]bool{}}
	cms := core.CoreV1().ConfigMaps(ns)
	sel := labelKey + "=true"
	ctx := kubemetrics.WithSite(context.Background(), "statefile.watch")
	lw := &cache.ListWatch{
		ListFunc: func(o metav1.ListOptions) (runtime.Object, error) {
			o.LabelSelector = sel
			return cms.List(ctx, o)
		},
		WatchFunc: func(o metav1.ListOptions) (watch.Interface, error) {
			o.LabelSelector = sel
			return cms.Watch(ctx, o)
		},
	}
	inf := cache.NewSharedIndexInformer(lw, &corev1.ConfigMap{}, 0, cache.Indexers{})
	_, _ = inf.AddEventHandler(cache.ResourceEventHandlerFuncs{
		AddFunc: func(obj any) {
			if cm, ok := obj.(*corev1.ConfigMap); ok {
				rc.mu.Lock()
				delete(rc.absent, cm.Name)
				rc.mu.Unlock()
			}
		},
	})
	rc.store = inf.GetStore()
	rc.synced = inf.HasSynced
	safego.Go("k8sstate.watch", func() { inf.Run(make(chan struct{})) })
	deadline := time.Now().Add(watchSync)
	for !inf.HasSynced() && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
	}
	return rc
}

// get answers a read of name: the ConfigMap, whether it is known missing,
// and false when the cache cannot say (not synced, or never seen).
func (rc *readCache) get(name string) (cm *corev1.ConfigMap, missing, known bool) {
	if rc == nil || !rc.synced() {
		return nil, false, false
	}
	var watched *corev1.ConfigMap
	if obj, ok, _ := rc.store.GetByKey(rc.key(name)); ok {
		watched, _ = obj.(*corev1.ConfigMap)
	}
	rc.mu.Lock()
	defer rc.mu.Unlock()
	if m := rc.mine[name]; m != nil {
		if watched == nil || !caughtUp(watched, m) {
			return m, false, true
		}
		delete(rc.mine, name)
	}
	if watched != nil {
		return watched, false, true
	}
	if rc.absent[name] {
		return nil, true, true
	}
	return nil, false, false
}

func (rc *readCache) key(name string) string {
	return rc.namespace + "/" + name
}

func (rc *readCache) wrote(cm *corev1.ConfigMap) {
	if rc == nil || cm == nil {
		return
	}
	rc.mu.Lock()
	rc.mine[cm.Name] = cm.DeepCopy()
	delete(rc.absent, cm.Name)
	rc.mu.Unlock()
}

func (rc *readCache) missing(name string) {
	if rc == nil || !rc.synced() {
		return
	}
	rc.mu.Lock()
	defer rc.mu.Unlock()
	// The store is filled before the add handler clears absent, so a
	// ConfigMap created since the GET is either here now or clears the mark
	// after this.
	if _, ok, _ := rc.store.GetByKey(rc.key(name)); !ok {
		rc.absent[name] = true
	}
}

// caughtUp: the watched copy is at least as new as this process's write.
// Versions are opaque to clients, but the API server's are etcd revisions;
// when either does not parse, the write is kept.
func caughtUp(watched, mine *corev1.ConfigMap) bool {
	wv, err1 := strconv.ParseUint(watched.ResourceVersion, 10, 64)
	mv, err2 := strconv.ParseUint(mine.ResourceVersion, 10, 64)
	return err1 == nil && err2 == nil && wv >= mv
}

// readThrough is Read: from the cache when it can say, else one GET.
func (b *Backend) readThrough(ctx context.Context, core kubernetes.Interface, name string) (*corev1.ConfigMap, error) {
	rc := b.cache()
	if cm, missing, known := rc.get(name); known {
		if missing {
			return nil, fs.ErrNotExist
		}
		return cm, nil
	}
	cm, err := core.CoreV1().ConfigMaps(b.ns).Get(ctx, name, metav1.GetOptions{})
	if apierrors.IsNotFound(err) {
		rc.missing(name)
		return nil, fs.ErrNotExist
	}
	return cm, err
}
