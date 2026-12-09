package computenodes

import (
	"context"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// restart_k3s_service (question:296, 6-compute/I52): restart the k3s
// (control-plane) or k3s-agent (worker) systemd service of one node, one node
// at a time, never while a land or deliver PipelineRun runs in cicd, and
// verify the service (and for a control-plane node the apiserver's /readyz)
// within a minute. There is no rescue step: a failed verification is
// reported, nothing else is touched.
//
// The SSH path is the GPU poweroff's (gpu_poweroff.go): its own key and
// pinned host keys in K3S_RESTART_SSH_DIR (id_ed25519, known_hosts), the
// account bifrost-k3s-restart on the node's IPv4 address, whose
// authorized_keys forced command (scripts/k3s/bifrost-k3s-restart-ssh.sh)
// accepts only the verbs restart and status.

const (
	k3sRestartDirEnv  = "K3S_RESTART_SSH_DIR"
	k3sRestartAccount = "bifrost-k3s-restart"
	// K3sRestartRunWait bounds the wait for land and deliver runs to finish;
	// past it the restart is refused, nothing restarted. Kept, with the check below, under the MCP client's 120 s so the
	// HTTP call (MCP, proxies) does not outlive its client: a busy cicd reads
	// as a refusal naming the runs, and the caller calls again later.
	K3sRestartRunWait = 45 * time.Second
	// k3sRestartVerify bounds the check after the restart.
	k3sRestartVerify = 60 * time.Second
	k3sRestartPoll   = 15 * time.Second
	k3sVerifyPoll    = 3 * time.Second

	k3sVerbRestart = "restart"
	k3sVerbStatus  = "status"
	k3sAckRestart  = "restarted"
	k3sAckStatus   = "active"

	labelControlPlane = "node-role.kubernetes.io/control-plane"
	labelMaster       = "node-role.kubernetes.io/master"
)

// LandDeliverRuns names the unfinished land and deliver PipelineRuns of cicd
// (delivery's Service.LandOrDeliverRunsInFlight; the server binds it).
type LandDeliverRuns func(ctx context.Context) ([]string, error)

var landDeliverRuns atomic.Pointer[LandDeliverRuns]

// BindLandDeliverRuns sets the reader of running land and deliver runs, once
// at start-up. Unbound, every k3s restart is refused.
func BindLandDeliverRuns(f LandDeliverRuns) { landDeliverRuns.Store(&f) }

// k3sRestartBusy makes restarts process-wide one at a time.
var k3sRestartBusy sync.Mutex

// k3sRestarter is one restart's dependencies; tests replace them.
type k3sRestarter struct {
	runs      LandDeliverRuns
	remote    func(ctx context.Context, addr netip.Addr, verb string) (string, error)
	readyz    func(ctx context.Context) error
	runWait   time.Duration
	runPoll   time.Duration
	verify    time.Duration
	checkPoll time.Duration
}

// RestartK3s is the action behind POST /cluster/nodes/{name}/restart-k3s.
func RestartK3s(ctx context.Context, c *cluster.Service, nodeName string) (cluster.ActuationResponse, error) {
	if c == nil {
		return k3sRestartFail(nodeName, errors.New("cluster is not configured"))
	}
	clientset, _, err := c.KubernetesClient()
	if err != nil {
		return k3sRestartFail(nodeName, err)
	}
	var runs LandDeliverRuns
	if p := landDeliverRuns.Load(); p != nil {
		runs = *p
	}
	r := k3sRestarter{
		runs:      runs,
		remote:    k3sRemoteCommand,
		readyz:    func(ctx context.Context) error { return apiserverReadyz(ctx, clientset) },
		runWait:   K3sRestartRunWait,
		runPoll:   k3sRestartPoll,
		verify:    k3sRestartVerify,
		checkPoll: k3sVerifyPoll,
	}
	node, err := clientset.CoreV1().Nodes().Get(ctx, nodeName, metav1.GetOptions{})
	if err != nil {
		return k3sRestartFail(nodeName, fmt.Errorf("get node: %w", err))
	}
	addr, err := k3sNodeAddress(c, node)
	if err != nil {
		return k3sRestartFail(nodeName, err)
	}
	return r.restart(ctx, nodeName, addr, isControlPlane(node))
}

func (r k3sRestarter) restart(ctx context.Context, nodeName string, addr netip.Addr, controlPlane bool) (cluster.ActuationResponse, error) {
	if !k3sRestartBusy.TryLock() {
		return k3sRestartFail(nodeName, errors.New("another k3s restart is in flight; one node at a time"))
	}
	defer k3sRestartBusy.Unlock()
	if _, _, err := k3sCredential(); err != nil {
		return k3sRestartFail(nodeName, err)
	}
	if err := r.waitNoLandDeliver(ctx); err != nil {
		return k3sRestartFail(nodeName, err)
	}
	out, err := r.remote(ctx, addr, k3sVerbRestart)
	if err != nil {
		return k3sRestartFail(nodeName, fmt.Errorf("k3s restart: %w", err))
	}
	if err := checkK3sAck(k3sVerbRestart, out); err != nil {
		return k3sRestartFail(nodeName, err)
	}
	if err := r.verifyUp(ctx, addr, controlPlane); err != nil {
		return k3sRestartFail(nodeName, fmt.Errorf("restarted, but %w", err))
	}
	role := "k3s-agent (worker)"
	if controlPlane {
		role = "k3s (control plane), apiserver /readyz ok"
	}
	return cluster.ActuationResponse{
		OK:          true,
		Action:      "cluster.node.restart_k3s",
		Target:      nodeName,
		Changed:     true,
		Message:     fmt.Sprintf("restarted %s on %s; service active", role, nodeName),
		GeneratedAt: time.Now().UTC(),
	}, nil
}

// waitNoLandDeliver returns once no land or deliver run is unfinished, or an
// error when the reader is unbound or fails, or the wait passes runWait.
func (r k3sRestarter) waitNoLandDeliver(ctx context.Context) error {
	if r.runs == nil {
		return errors.New("the land/deliver run reader is not wired on this platform; refusing to restart k3s")
	}
	deadline := time.Now().Add(r.runWait)
	for {
		names, err := r.runs(ctx)
		if err != nil {
			return fmt.Errorf("read land/deliver runs: %w", err)
		}
		if len(names) == 0 {
			return nil
		}
		if !time.Now().Add(r.runPoll).Before(deadline) {
			return fmt.Errorf("land/deliver runs still running after %s, k3s not restarted: %s", r.runWait, strings.Join(names, ", "))
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(r.runPoll):
		}
	}
}

// verifyUp waits, up to verify, for the node to report the service active
// and, on a control-plane node, for the apiserver's /readyz to answer ok.
func (r k3sRestarter) verifyUp(ctx context.Context, addr netip.Addr, controlPlane bool) error {
	ctx, cancel := context.WithTimeout(ctx, r.verify)
	defer cancel()
	var last error
	serviceOK := false
	for {
		if !serviceOK {
			out, err := r.remote(ctx, addr, k3sVerbStatus)
			if err == nil {
				err = checkK3sAck(k3sVerbStatus, out)
			}
			serviceOK, last = err == nil, err
		}
		if serviceOK {
			if !controlPlane {
				return nil
			}
			err := r.readyz(ctx)
			if err == nil {
				return nil
			}
			last = fmt.Errorf("apiserver /readyz: %w", err)
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("not verified within %s: %v", r.verify, last)
		case <-time.After(r.checkPoll):
		}
	}
}

// checkK3sAck accepts only the forced command's acknowledgment of verb.
func checkK3sAck(verb, out string) error {
	want := map[string]string{k3sVerbRestart: k3sAckRestart, k3sVerbStatus: k3sAckStatus}[verb]
	if want == "" {
		return fmt.Errorf("k3s verb %q is outside the restart scope", verb)
	}
	if got := strings.TrimSpace(out); got != want {
		return fmt.Errorf("k3s %s returned %q, want %q", verb, got, want)
	}
	return nil
}

// k3sCredential is the key and pinned known_hosts, or "not configured".
func k3sCredential() (key, knownHosts string, err error) {
	dir := os.Getenv(k3sRestartDirEnv)
	if !filepath.IsAbs(dir) {
		return "", "", fmt.Errorf("k3s restart credential is not configured (%s)", k3sRestartDirEnv)
	}
	key = filepath.Join(dir, "id_ed25519")
	knownHosts = filepath.Join(dir, "known_hosts")
	for _, file := range []string{key, knownHosts} {
		info, err := os.Stat(file)
		if err != nil || !info.Mode().IsRegular() {
			return "", "", fmt.Errorf("k3s restart credential is not configured: key or pinned host key missing in %s", k3sRestartDirEnv)
		}
	}
	return key, knownHosts, nil
}

// k3sRemoteCommand runs one fixed verb as bifrost-k3s-restart@addr.
func k3sRemoteCommand(ctx context.Context, addr netip.Addr, verb string) (string, error) {
	if verb != k3sVerbRestart && verb != k3sVerbStatus {
		return "", fmt.Errorf("k3s verb %q is outside the restart scope", verb)
	}
	key, knownHosts, err := k3sCredential()
	if err != nil {
		return "", err
	}
	if !addr.Is4() {
		return "", errors.New("k3s restart requires the node's IPv4 address")
	}
	cmd := exec.CommandContext(ctx, "ssh", "-F", "/dev/null", "-T",
		"-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "IdentitiesOnly=yes",
		"-o", "IdentityAgent=none", "-o", "StrictHostKeyChecking=yes",
		"-o", "GlobalKnownHostsFile=/dev/null", "-o", "UserKnownHostsFile="+knownHosts,
		"-i", key, k3sRestartAccount+"@"+addr.String(), verb)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("%s: %w (%s)", verb, err, strings.TrimSpace(string(out)))
	}
	return string(out), nil
}

// k3sNodeAddress is the IPv4 address of the node's compute spec SSHHost
// (user@ip) when it has one, else its InternalIP.
func k3sNodeAddress(c *cluster.Service, node *corev1.Node) (netip.Addr, error) {
	if spec := computeNodeSpec(c, node.Name); spec != nil && strings.TrimSpace(spec.SSHHost) != "" {
		host := strings.TrimSpace(spec.SSHHost)
		if _, after, ok := strings.Cut(host, "@"); ok {
			host = after
		}
		if addr, err := netip.ParseAddr(host); err == nil && addr.Is4() {
			return addr, nil
		}
	}
	for _, a := range node.Status.Addresses {
		if a.Type == corev1.NodeInternalIP {
			if addr, err := netip.ParseAddr(a.Address); err == nil && addr.Is4() {
				return addr, nil
			}
		}
	}
	return netip.Addr{}, fmt.Errorf("node %q has no IPv4 address (compute ssh_host or InternalIP)", node.Name)
}

func isControlPlane(node *corev1.Node) bool {
	_, cp := node.Labels[labelControlPlane]
	_, master := node.Labels[labelMaster]
	return cp || master
}

// apiserverReadyz is GET /readyz through the platform's Kubernetes client.
func apiserverReadyz(ctx context.Context, clientset kubernetes.Interface) error {
	rc := clientset.Discovery().RESTClient()
	if rc == nil {
		return errors.New("no REST client")
	}
	body, err := rc.Get().AbsPath("/readyz").DoRaw(ctx)
	if err != nil {
		return err
	}
	if strings.TrimSpace(string(body)) != "ok" {
		return fmt.Errorf("answered %q", strings.TrimSpace(string(body)))
	}
	return nil
}

func k3sRestartFail(nodeName string, err error) (cluster.ActuationResponse, error) {
	return cluster.ActuationResponse{
		Action:      "cluster.node.restart_k3s",
		Target:      nodeName,
		Message:     err.Error(),
		GeneratedAt: time.Now().UTC(),
	}, err
}
