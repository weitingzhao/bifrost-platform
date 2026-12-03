package actions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
)

// DeployHostBinaryAction asks a host outside the cluster to run one signed
// build of a component. The platform records the desired version
// (bus/hostdeploy); the host pulls, verifies and swaps it itself, so the card
// carries no token and the executor never reaches the host.
const DeployHostBinaryAction = "deploy_host_binary"

var (
	hostDeployVersion = regexp.MustCompile(`^[0-9a-f]{12}$`)
	hostDeployDigest  = regexp.MustCompile(`^sha256:[0-9a-f]{64}$`)
)

// HostDeployRegistry is where the signed builds are, by component
// (<registry>/v2/bifrost-<component>/manifests/<version>).
// HOST_DEPLOY_REGISTRY replaces the default.
func HostDeployRegistry() string {
	if v := strings.TrimSpace(os.Getenv("HOST_DEPLOY_REGISTRY")); v != "" {
		return strings.TrimRight(v, "/")
	}
	return "http://registry.cicd.svc.cluster.local:5000"
}

// HostDeployCheck refuses a deploy_host_binary card before it is written:
// host must be one the platform knows, component operator-plane, version a
// 12-character commit, and digest the first layer of the build the registry
// holds for that version, so the Owner never approves a build that is not there.
type HostDeployCheck struct {
	Hosts    map[string]string // host id -> plane base URL
	Registry string
	Client   *http.Client
}

func (c HostDeployCheck) Check(ctx context.Context, params map[string]any) error {
	host, component := str(params["host"]), str(params["component"])
	version, digest := str(params["version"]), str(params["digest"])
	if _, ok := c.Hosts[host]; !ok {
		return fmt.Errorf("host is one of %s", strings.Join(sortedKeys(c.Hosts), ", "))
	}
	switch {
	case component != "operator-plane":
		return errors.New("component is operator-plane")
	case !hostDeployVersion.MatchString(version):
		return errors.New("version is the build's 12-character commit")
	case !hostDeployDigest.MatchString(digest):
		return errors.New("digest is sha256:<64 hex>")
	}
	got, err := c.layerDigest(ctx, component, version)
	if err != nil {
		return fmt.Errorf("registry has no build %s of %s: %w", version, component, err)
	}
	if got != digest {
		return fmt.Errorf("digest %s is not the build %s of %s (registry: %s)", digest, version, component, got)
	}
	return nil
}

func (c HostDeployCheck) layerDigest(ctx context.Context, component, version string) (string, error) {
	client := c.Client
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	u := fmt.Sprintf("%s/v2/bifrost-%s/manifests/%s", c.Registry, component, version)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json")
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("status %d", resp.StatusCode)
	}
	var m struct {
		Layers []struct {
			Digest string `json:"digest"`
		} `json:"layers"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&m); err != nil {
		return "", err
	}
	if len(m.Layers) == 0 {
		return "", errors.New("manifest has no layers")
	}
	return m.Layers[0].Digest, nil
}

// hostRunning answers the version a host's component runs now, for the card
// face; nil or "" shows the change without the current version.
var hostRunning func(ctx context.Context, host, component string) string

// SetHostRunning installs how the card face reads a host's running version.
func SetHostRunning(fn func(ctx context.Context, host, component string) string) { hostRunning = fn }

func describeHostDeploy(ctx context.Context, params map[string]any) string {
	host, component, version := str(params["host"]), str(params["component"]), str(params["version"])
	from := ""
	if hostRunning != nil {
		from = hostRunning(ctx, host, component)
	}
	if from == "" {
		return fmt.Sprintf("Deploy %s %s on %s", component, version, host)
	}
	if from == version {
		return fmt.Sprintf("Deploy %s %s on %s (already running)", component, version, host)
	}
	return fmt.Sprintf("Deploy %s on %s: %s → %s", component, host, from, version)
}

func sortedKeys(m map[string]string) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j] < out[j-1]; j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	return out
}
