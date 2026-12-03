// Package k8sstate stores statefile keys in ConfigMaps of the pod's own
// namespace: one ConfigMap per key, named platform-state-<key>, so STG and PROD
// never share state, a rollout keeps it, and the api and workers pods read the
// same copy (TD-196).
//
// Write is last-writer-wins: on a conflict it retries with the same bytes the
// caller already built. Update re-reads and re-runs the caller's mutate on the
// latest contents, which is what a store must use when two processes share a key.
package k8sstate

import (
	"context"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	"io/fs"
	"log/slog"
	"os"
	"regexp"
	"strings"
	"sync"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
)

const (
	dataKey = "state.json"
	// A ConfigMap holds at most 1 MiB; leave room for metadata.
	MaxBytes  = 900 * 1024
	labelKey  = "bifrost.io/platform-state"
	keyAnnot  = "bifrost.io/state-key"
	namePrefx = "platform-state-"
)

// Backend implements statefile.Backend.
type Backend struct {
	ns      string
	clients func() (kubernetes.Interface, error)

	// watched: Read answers from a watch (WithWatchedReads).
	watched   bool
	cacheOnce sync.Once
	rc        *readCache
}

func New(namespace string, clients func() (kubernetes.Interface, error)) *Backend {
	return &Backend{ns: namespace, clients: clients}
}

var unsafe = regexp.MustCompile(`[^a-z0-9-]+`)

// Name is the ConfigMap that holds key: platform-state-checklist-signals-json.
func Name(key string) string {
	n := unsafe.ReplaceAllString(strings.ToLower(key), "-")
	n = strings.Trim(n, "-")
	if len(n) > 253-len(namePrefx) {
		n = n[len(n)-(253-len(namePrefx)):]
	}
	return namePrefx + n
}

// site names the key's first segment on the client's request counts
// (kubemetrics), statefile:catalog for catalog/seats.json: the series stay
// as few as the stores, not one per key.
func site(ctx context.Context, key string) context.Context {
	if i := strings.IndexByte(key, '/'); i > 0 {
		key = key[:i]
	}
	return kubemetrics.WithSite(ctx, "statefile:"+key)
}

func (b *Backend) Read(ctx context.Context, key string) ([]byte, error) {
	ctx = site(ctx, key)
	core, err := b.clients()
	if err != nil {
		return nil, err
	}
	cm, err := b.readThrough(ctx, core, Name(key))
	if err != nil {
		return nil, err
	}
	data, ok := cm.Data[dataKey]
	if !ok {
		return nil, fs.ErrNotExist
	}
	return []byte(data), nil
}

func (b *Backend) Write(ctx context.Context, key string, data []byte) error {
	ctx = site(ctx, key)
	warnIfLarge(key, len(data))
	if len(data) > MaxBytes {
		return fmt.Errorf("state %s is %d bytes, over the %d-byte ConfigMap budget", key, len(data), MaxBytes)
	}
	core, err := b.clients()
	if err != nil {
		return err
	}
	cms := core.CoreV1().ConfigMaps(b.ns)
	name := Name(key)
	for attempt := 0; attempt < 3; attempt++ {
		cm, err := cms.Get(ctx, name, metav1.GetOptions{})
		if apierrors.IsNotFound(err) {
			var made *corev1.ConfigMap
			made, err = cms.Create(ctx, &corev1.ConfigMap{
				ObjectMeta: metav1.ObjectMeta{
					Name: name, Namespace: b.ns,
					Labels:      map[string]string{labelKey: "true", "app.kubernetes.io/managed-by": "bifrost-platform"},
					Annotations: map[string]string{keyAnnot: key},
				},
				Data: map[string]string{dataKey: string(data)},
			}, metav1.CreateOptions{})
			if apierrors.IsAlreadyExists(err) {
				continue
			}
			if err == nil {
				b.cache().wrote(made)
			}
			return err
		}
		if err != nil {
			return err
		}
		if cm.Data == nil {
			cm.Data = map[string]string{}
		}
		cm.Data[dataKey] = string(data)
		done, err := cms.Update(ctx, cm, metav1.UpdateOptions{})
		if apierrors.IsConflict(err) {
			continue
		}
		if err == nil {
			b.cache().wrote(done)
		}
		return err
	}
	return fmt.Errorf("state %s: still conflicting after 3 attempts", key)
}

// Update applies mutate to the current value and writes it with the
// resourceVersion from that Get. A conflict or an AlreadyExists on create
// reads again and runs mutate on the new bytes.
func (b *Backend) Update(ctx context.Context, key string, mutate func(old []byte) ([]byte, error)) error {
	ctx = site(ctx, key)
	core, err := b.clients()
	if err != nil {
		return err
	}
	cms := core.CoreV1().ConfigMaps(b.ns)
	name := Name(key)
	for attempt := 0; attempt < 5; attempt++ {
		cm, err := cms.Get(ctx, name, metav1.GetOptions{})
		if apierrors.IsNotFound(err) {
			next, err := mutate(nil)
			if err != nil {
				return err
			}
			if err := tooBig(key, next); err != nil {
				return err
			}
			made, err := cms.Create(ctx, newConfigMap(b.ns, name, key, next), metav1.CreateOptions{})
			if apierrors.IsAlreadyExists(err) {
				continue
			}
			if err == nil {
				b.cache().wrote(made)
			}
			return err
		}
		if err != nil {
			return err
		}
		var old []byte
		if cm.Data != nil {
			if s, ok := cm.Data[dataKey]; ok {
				old = append([]byte(nil), s...)
			}
		}
		next, err := mutate(old)
		if err != nil {
			return err
		}
		if err := tooBig(key, next); err != nil {
			return err
		}
		if cm.Data == nil {
			cm.Data = map[string]string{}
		}
		warnIfLarge(key, len(next))
		cm.Data[dataKey] = string(next)
		done, err := cms.Update(ctx, cm, metav1.UpdateOptions{})
		if apierrors.IsConflict(err) {
			continue
		}
		if err == nil {
			b.cache().wrote(done)
		}
		return err
	}
	return fmt.Errorf("state %s: still conflicting after 5 attempts", key)
}

func tooBig(key string, data []byte) error {
	if len(data) > MaxBytes {
		return fmt.Errorf("state %s is %d bytes, over the %d-byte ConfigMap budget", key, len(data), MaxBytes)
	}
	return nil
}

func newConfigMap(ns, name, key string, data []byte) *corev1.ConfigMap {
	return &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Name: name, Namespace: ns,
			Labels:      map[string]string{labelKey: "true", "app.kubernetes.io/managed-by": "bifrost-platform"},
			Annotations: map[string]string{keyAnnot: key},
		},
		Data: map[string]string{dataKey: string(data)},
	}
}

// Namespace is PLATFORM_STATE_NAMESPACE, else the pod's own namespace.
func Namespace() string {
	if ns := strings.TrimSpace(os.Getenv("PLATFORM_STATE_NAMESPACE")); ns != "" {
		return ns
	}
	raw, err := os.ReadFile("/var/run/secrets/kubernetes.io/serviceaccount/namespace")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

// ClientsFromEnv builds a client from PLATFORM_KUBECONFIG (what the rest of
// platform-api uses), else from the pod's in-cluster service account. The
// client is built once, on first use.
func ClientsFromEnv() func() (kubernetes.Interface, error) {
	var (
		once sync.Once
		core kubernetes.Interface
		err  error
	)
	return func() (kubernetes.Interface, error) {
		once.Do(func() {
			var cfg *rest.Config
			if path := strings.TrimSpace(os.Getenv("PLATFORM_KUBECONFIG")); path != "" {
				cfg, err = clientcmd.BuildConfigFromFlags("", path)
			} else {
				cfg, err = rest.InClusterConfig()
			}
			if err == nil {
				core, err = kubernetes.NewForConfig(kubemetrics.Instrument(limited(cfg)))
			}
		})
		return core, err
	}
}

// The state store's request budget. Every domain's state (approvals,
// mailbox, questions, plans) shares this one client, so client-go's default
// of 5 requests a second with a burst of 10 queued page reads behind each
// other for 1-2 seconds. The API server's priority and fairness still
// bounds the client.
const (
	stateQPS   = 50
	stateBurst = 100
)

// limited sets the state store's request budget on a client config.
func limited(cfg *rest.Config) *rest.Config {
	cfg.QPS = stateQPS
	cfg.Burst = stateBurst
	return cfg
}

// Wanted: PLATFORM_STATE_BACKEND=configmap|file overrides; otherwise
// ConfigMaps in the cluster, files elsewhere.
func Wanted() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("PLATFORM_STATE_BACKEND"))) {
	case "configmap":
		return true
	case "file":
		return false
	}
	return os.Getenv("KUBERNETES_SERVICE_HOST") != ""
}

// largeState is where a state document is reported as large: a ConfigMap
// holds at most 1MiB, and a document past this half needs moving to a table
// before it reaches that (TD-602).
const largeState = 512 << 10

// warnIfLarge reports a state document over largeState; it never refuses the
// write.
func warnIfLarge(key string, n int) {
	if n > largeState {
		slog.Warn("state document is large; a ConfigMap holds at most 1MiB", "key", key, "bytes", n)
	}
}
