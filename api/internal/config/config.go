package config

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/opscontext"
	"gopkg.in/yaml.v3"
)

type HostPort struct {
	Host string `yaml:"host"`
	Port int    `yaml:"port"`
}

type Environment struct {
	ID             string   `yaml:"id" json:"id"`
	Label          string   `yaml:"label" json:"label"`
	NginxBase      string   `yaml:"nginx_base" json:"nginx_base"`
	IngressHost    string   `yaml:"ingress_host" json:"ingress_host,omitempty"`
	IngressNodeIP  string   `yaml:"ingress_node_ip" json:"ingress_node_ip,omitempty"`
	ProbeMode      string   `yaml:"probe_mode" json:"probe_mode,omitempty"`             // pull (default) | bridge
	TradeBridgeURL string   `yaml:"trade_bridge_url" json:"trade_bridge_url,omitempty"` // override; falls back to SATELLITE_PROBE_BRIDGE_URL
	Postgres       HostPort `yaml:"postgres" json:"postgres"`
	Redis          HostPort `yaml:"redis" json:"redis"`
	OpsTokenEnv    string   `yaml:"ops_token_env" json:"ops_token_env,omitempty"`
	// Namespace and Database name where this environment's application runs.
	// They are the application's names, so they live here and not in Go.
	Namespace string `yaml:"namespace" json:"namespace,omitempty"`
	Database  string `yaml:"database" json:"database,omitempty"`
	// Stoppable says the Owner's global stop may be set from this
	// environment's console; PROD's is not.
	Stoppable bool `yaml:"stoppable" json:"stoppable,omitempty"`
	// DaemonWorkloads are the Deployments the Trade daemon runs as here (a
	// co-scaled pair); names only, scaling stays under D10.
	DaemonWorkloads []string `yaml:"daemon_workloads" json:"daemon_workloads,omitempty"`
}

// AppEnv is one environment's workload namespace and logical database.
type AppEnv struct {
	ID        string
	Namespace string
	Database  string
}

// AppEnvs lists the environments that declare a namespace, in file order, one
// per namespace (a bridge entry such as dev-local shares dev's and declares none).
func (c *Config) AppEnvs() []AppEnv {
	out := []AppEnv{}
	seen := map[string]bool{}
	for _, e := range c.Environments {
		ns := strings.TrimSpace(e.Namespace)
		if ns == "" || seen[ns] {
			continue
		}
		seen[ns] = true
		out = append(out, AppEnv{ID: e.ID, Namespace: ns, Database: strings.TrimSpace(e.Database)})
	}
	return out
}

type File struct {
	Environments []Environment `yaml:"environments"`
}

type Config struct {
	Environments     []Environment
	Topology         *TopologyFile
	Clusters         *ClustersFile
	OpsContext       *opscontext.File
	Listen           string
	ConfigPath       string
	TopologyPath     string
	ClustersPath     string
	PlatformAuthPath string
	OpsContextPath   string
}

func Load() (*Config, error) {
	configPath := os.Getenv("PLATFORM_CONFIG")
	if configPath == "" {
		configPath = defaultConfigPath()
	}

	data, err := os.ReadFile(configPath)
	if err != nil {
		return nil, fmt.Errorf("read config %s: %w", configPath, err)
	}

	var file File
	if unmarshalErr := yaml.Unmarshal(data, &file); unmarshalErr != nil {
		return nil, fmt.Errorf("parse config: %w", unmarshalErr)
	}
	if len(file.Environments) == 0 {
		return nil, fmt.Errorf("no environments in %s", configPath)
	}

	listen := os.Getenv("PLATFORM_LISTEN")
	if listen == "" {
		listen = ":8780"
	}

	topo, topoPath, err := LoadTopology(TopologyDirFromConfigPath(configPath))
	if err != nil {
		return nil, err
	}

	configDir := TopologyDirFromConfigPath(configPath)
	clusters, clustersPath, err := LoadClusters(configDir)
	if err != nil {
		return nil, err
	}
	platformAuthPath := ResolvePlatformAuthPath(configDir)

	opsCtxPath := opscontext.ResolvePath(configPath)
	opsCtx, err := opscontext.Load(opsContextFile(opsCtxPath))
	if err != nil {
		return nil, err
	}
	// D10 lives in d10.yaml beside ops-context.yaml; readers see it among the
	// decisions. An unreadable d10.yaml serves BLOCKED and does not stop startup.
	d10, _ := opscontext.LoadD10(opscontext.D10PathBeside(opsCtxPath))
	opscontext.MergeD10(opsCtx, d10)

	return &Config{
		Environments:     file.Environments,
		Topology:         topo,
		Clusters:         clusters,
		OpsContext:       opsCtx,
		Listen:           listen,
		ConfigPath:       configPath,
		TopologyPath:     topoPath,
		ClustersPath:     clustersPath,
		PlatformAuthPath: platformAuthPath,
		OpsContextPath:   opsCtxPath,
	}, nil
}

// opsContextFile is where the spine is read: PLATFORM_OPS_CONTEXT as set, else
// the mounted ops-context.yaml or, when the mount lacks it, the image's copy
// (SharedConfigFile). opsCtxPath itself stays the mounted path: d10.yaml is
// read beside it and never from the image.
func opsContextFile(opsCtxPath string) string {
	if strings.TrimSpace(os.Getenv("PLATFORM_OPS_CONTEXT")) != "" {
		return opsCtxPath
	}
	return SharedConfigFile(filepath.Dir(opsCtxPath), filepath.Base(opsCtxPath))
}

func defaultConfigPath() string {
	if wd, err := os.Getwd(); err == nil {
		candidates := []string{
			filepath.Join(wd, "config", "environments.yaml"),
			filepath.Join(wd, "..", "config", "environments.yaml"),
		}
		for _, p := range candidates {
			if _, err := os.Stat(p); err == nil {
				return p
			}
		}
	}
	return "config/environments.yaml"
}

func (c *Config) ConfigDir() string {
	return TopologyDirFromConfigPath(c.ConfigPath)
}

func (c *Config) GetEnvironment(id string) (*Environment, bool) {
	for i := range c.Environments {
		if c.Environments[i].ID == id {
			return &c.Environments[i], true
		}
	}
	return nil, false
}

func (e *Environment) OpsToken() string {
	if e.OpsTokenEnv == "" {
		return ""
	}
	return os.Getenv(e.OpsTokenEnv)
}

// EffectiveProbeMode returns pull unless probe_mode is explicitly bridge.
func (e *Environment) EffectiveProbeMode() string {
	if e == nil {
		return "pull"
	}
	switch strings.ToLower(strings.TrimSpace(e.ProbeMode)) {
	case "bridge":
		return "bridge"
	default:
		return "pull"
	}
}

// EffectiveTradeBridgeURL resolves per-env override then SATELLITE_PROBE_BRIDGE_URL.
func (e *Environment) EffectiveTradeBridgeURL() string {
	if e == nil {
		return strings.TrimRight(strings.TrimSpace(os.Getenv("SATELLITE_PROBE_BRIDGE_URL")), "/")
	}
	if u := strings.TrimRight(strings.TrimSpace(e.TradeBridgeURL), "/"); u != "" {
		return u
	}
	return strings.TrimRight(strings.TrimSpace(os.Getenv("SATELLITE_PROBE_BRIDGE_URL")), "/")
}

// NeedsTraefikHostHeader is false for IP NodePort gateways (:30880/:30881/:30882) and bare-IP :80 routes.
func NeedsTraefikHostHeader(gatewayURL string) bool {
	u := strings.TrimSpace(gatewayURL)
	if u == "" {
		return false
	}
	if strings.Contains(u, ":30880") || strings.Contains(u, ":30881") || strings.Contains(u, ":30882") {
		return false
	}
	// Prod Traefik matches Host(`192.168.10.70`) — bare node-IP :80 needs no Host header.
	// VIP 192.168.10.100 is shared across envs — callers must set Host via ingress_host / gateway_host.
	if strings.Contains(u, "192.168.10.70") {
		return false
	}
	return true
}

// ApplyIngressHost sets Traefik Host routing when nginx_base is an IP but ingress uses a hostname.
func (e *Environment) ApplyIngressHost(req *http.Request) {
	if req == nil || e == nil {
		return
	}
	if !NeedsTraefikHostHeader(e.NginxBase) {
		return
	}
	h := strings.TrimSpace(e.IngressHost)
	if h == "" {
		return
	}
	req.Host = h
	req.Header.Set("Host", h)
}
