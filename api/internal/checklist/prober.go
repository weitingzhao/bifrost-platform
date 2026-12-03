package checklist

import (
	"context"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/netobservations"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/maintainer"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// The checklist prober fills the catalog from the platform's own read API, in
// process, on a timer (TD-253). Before it the signals came only from an LLM
// runner that stopped reporting on 09-08, so the patrol autopilot kept acting
// on observations weeks old. It probes and records; it never dispatches — what
// to do about a red item stays with the autopilot and its PATROL_MODE.
//
// Each rule reads one GET route the Console already shows. A route that cannot
// be read makes its items unknown, never ok.

const proberSource = "checklist-prober"

// ProberWanted reports whether CHECKLIST_PROBER=on. Off by default: only the
// PROD workers overlay turns it on, so maintenance signals have one producer.
func ProberWanted() bool {
	return strings.EqualFold(strings.TrimSpace(os.Getenv("CHECKLIST_PROBER")), "on")
}

// ProberInterval reads CHECKLIST_PROBER_INTERVAL (Go duration), default 10m,
// floor 1m.
func ProberInterval() time.Duration {
	d, err := time.ParseDuration(strings.TrimSpace(os.Getenv("CHECKLIST_PROBER_INTERVAL")))
	if err != nil || d <= 0 {
		return 10 * time.Minute
	}
	if d < time.Minute {
		return time.Minute
	}
	return d
}

// Prober reads the platform API and maps responses to checklist signals.
type Prober struct {
	Base       string // the platform's own API, e.g. http://127.0.0.1:8780
	APIHealth  string // platform-api /health as seen from this pod
	ConsoleURL string
	Env        string // matrix environment the Trade items describe
	Client     *http.Client
	// SelfRetry is how long the platform-api and platform-console items keep
	// asking before they read red; SelfRetryEvery is the spacing. platform-api
	// rolls with Recreate, so a release leaves its Service with no ready
	// endpoint for ~30s and kube-proxy refuses the ClusterIP. The workers pod
	// rolls in the same release and its first run lands in that gap: one
	// refused read then stood as red on Status for a whole interval (10-22
	// 21:27 CDT, 10-23 15:18 UTC). Zero means one try.
	SelfRetry      time.Duration
	SelfRetryEvery time.Duration
}

// NewProberFromEnv builds a Prober for the in-cluster workers pod.
func NewProberFromEnv() *Prober {
	base := strings.TrimRight(strings.TrimSpace(os.Getenv("PLATFORM_API_URL")), "/")
	if base == "" {
		base = "http://127.0.0.1:8780"
	}
	env := ViewerEnv()
	return &Prober{
		Base:           base,
		APIHealth:      envOr("CHECKLIST_PROBER_API_HEALTH_URL", "http://platform-api:8780/health"),
		ConsoleURL:     envOr("CHECKLIST_PROBER_CONSOLE_URL", "http://platform-console/"),
		Env:            env,
		Client:         &http.Client{Timeout: 45 * time.Second},
		SelfRetry:      45 * time.Second,
		SelfRetryEvery: 5 * time.Second,
	}
}

// ViewerEnv is the environment this process describes (OPS_VIEWER_ENV, default dev).
func ViewerEnv() string {
	if env := strings.ToLower(strings.TrimSpace(os.Getenv("OPS_VIEWER_ENV"))); env != "" {
		return env
	}
	return "dev"
}

func envOr(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

// StartProber probes now and then every interval until ctx ends.
func (h *Handler) StartProber(ctx context.Context, p *Prober, interval time.Duration) {
	slog.Info("checklist prober on", "interval", interval.String(), "base", p.Base, "env", p.Env)
	safego.Go("checklist.prober", func() {
		// The prober starts before the listener it reads; a first run against a
		// closed port reports unknown for everything it asked.
		p.waitReady(ctx, 2*time.Minute)
		t := time.NewTicker(interval)
		defer t.Stop()
		for {
			// A panic in one run is contained and the next tick runs again.
			safego.Do("checklist.prober.run", func() { h.probeAndMerge(ctx, p) })
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	})
}

func (h *Handler) probeAndMerge(ctx context.Context, p *Prober) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	sigs := p.Probe(ctx)
	runID := "prober-" + time.Now().UTC().Format("20060102T150405Z")
	if _, err := h.store.Merge(MergeRequest{RunID: runID, Source: proberSource, Signals: sigs}); err != nil {
		slog.Warn("checklist prober merge failed", "err", err)
		maintainer.Failure(maintainer.PlatformID(maintainer.LoopChecklistProber))
		return
	}
	bad := []string{}
	for _, s := range sigs {
		if s.Signal == SignalFail || s.Signal == SignalDegraded {
			bad = append(bad, s.ItemID)
		}
	}
	slog.Info("checklist prober run", "run_id", runID, "items", len(sigs), "red", strings.Join(bad, ","))
	h.sayFlips(ctx, append(p.watchedItems(sigs), p.watchedExtras(ctx)...))
	maintainer.Success(maintainer.PlatformID(maintainer.LoopChecklistProber))
}

// Probe returns one signal per catalog item it covers. The data-husbandry items
// (market-batch-sla, flex-tokens-secret, research-batch-sla) are left out: GET
// /checklist/signals overlays them live on every read.
func (p *Prober) Probe(ctx context.Context) []ItemSignal {
	out := []ItemSignal{}
	add := func(id, signal, detail string) {
		out = append(out, ItemSignal{ItemID: id, Signal: signal, Detail: truncate(detail, 240), Env: p.Env, Source: proberSource})
	}

	// cluster-api · nodes-ready · failing-pods
	var cl struct {
		APIReachability string `json:"api_reachability"`
		Detail          string `json:"detail"`
		NodesReady      int    `json:"nodes_ready"`
		NodesTotal      int    `json:"nodes_total"`
		FailingPods     int    `json:"failing_pods"`
		FailingDetails  []struct {
			Namespace string `json:"namespace"`
			Name      string `json:"name"`
			Reason    string `json:"reason"`
		} `json:"failing_pod_details"`
	}
	if err := p.getJSON(ctx, "/api/v1/cluster", &cl); err != nil {
		for _, id := range []string{"cluster-api", "nodes-ready", "failing-pods"} {
			add(id, SignalUnknown, "GET /api/v1/cluster: "+err.Error())
		}
	} else {
		add("cluster-api", okIf(cl.APIReachability == "ok", SignalFail), "api_reachability="+cl.APIReachability)
		nodes := fmt.Sprintf("%d/%d nodes ready", cl.NodesReady, cl.NodesTotal)
		if cl.Detail != "" {
			nodes += " · " + cl.Detail
		}
		add("nodes-ready", okIf(cl.NodesTotal > 0 && cl.NodesReady == cl.NodesTotal, SignalDegraded), nodes)
		pods := fmt.Sprintf("%d failing pod(s)", cl.FailingPods)
		for i, d := range cl.FailingDetails {
			if i == 3 {
				pods += " …"
				break
			}
			pods += fmt.Sprintf(" · %s/%s %s", d.Namespace, d.Name, d.Reason)
		}
		add("failing-pods", okIf(cl.FailingPods == 0, SignalDegraded), pods)
	}

	// platform-api · platform-console: plain HTTP 200, retried through a
	// rollout gap (see SelfRetry).
	sig, detail := p.httpOKWithin(ctx, p.APIHealth)
	add("platform-api", sig, detail)
	sig, detail = p.httpOKWithin(ctx, p.ConsoleURL)
	add("platform-console", sig, detail)

	// argo-apps
	var argo struct {
		Reachability string        `json:"reachability"`
		Detail       string        `json:"detail"`
		Apps         []argoAppView `json:"apps"`
	}
	if err := p.getJSON(ctx, "/api/v1/gitops/apps", &argo); err != nil {
		add("argo-apps", SignalUnknown, "GET /api/v1/gitops/apps: "+err.Error())
	} else if argo.Reachability != "ok" || len(argo.Apps) == 0 {
		add("argo-apps", SignalUnknown, "argocd "+argo.Reachability+": "+argo.Detail)
	} else {
		// Progressing is a rollout in flight, not a fault: Argo turns a rollout
		// that misses its deadline into Degraded on its own.
		// OutOfSync that is only a finished one-shot Job (db-init-*) reclaimed
		// by TTL is not a fault either; any other OutOfSync still is.
		off, moving, ignored := []string{}, []string{}, []string{}
		for _, a := range argo.Apps {
			switch {
			case a.Sync == "Synced" && a.Health == "Healthy":
			case a.Sync == "Synced" && a.Health == "Progressing":
				moving = append(moving, a.Name)
			case a.Sync == "OutOfSync" && (a.Health == "Healthy" || a.Health == "Progressing" || a.Health == "") && onlyReclaimedJobDrift(a.Resources):
				ignored = append(ignored, a.Name)
				if a.Health == "Progressing" {
					moving = append(moving, a.Name)
				}
			default:
				off = append(off, a.Name+" "+a.Sync+"/"+a.Health)
			}
		}
		switch {
		case len(off) > 0:
			add("argo-apps", SignalDegraded, strings.Join(off, " · "))
		case len(moving) > 0:
			detail := fmt.Sprintf("%d app(s) Synced; progressing: %s", len(argo.Apps), strings.Join(moving, ", "))
			if len(ignored) > 0 {
				detail += "; ignored reclaimed one-shot job drift: " + strings.Join(ignored, ", ")
			}
			add("argo-apps", SignalOK, detail)
		default:
			detail := fmt.Sprintf("%d app(s) Synced/Healthy", len(argo.Apps))
			if len(ignored) > 0 {
				detail += "; ignored reclaimed one-shot job drift: " + strings.Join(ignored, ", ")
			}
			add("argo-apps", SignalOK, detail)
		}
	}

	// db-backup-fresh
	var bk struct {
		Signal string `json:"signal"`
		Detail string `json:"detail"`
	}
	if err := p.getJSON(ctx, "/api/v1/cluster/postgres/backup-status", &bk); err != nil {
		add("db-backup-fresh", SignalUnknown, "GET backup-status: "+err.Error())
	} else {
		add("db-backup-fresh", normalizeSignal(bk.Signal), bk.Detail)
	}

	// postgres · redis · nginx-edge · trade-apis — the connectivity matrix row
	// for this environment.
	var mx struct {
		Matrices []struct {
			Environment string `json:"environment"`
			Targets     []struct {
				ID           string `json:"id"`
				Reachability string `json:"reachability"`
				Detail       string `json:"detail"`
			} `json:"targets"`
		} `json:"matrices"`
	}
	matrixItems := []string{"postgres", "redis", "nginx-edge", "trade-apis"}
	if err := p.getJSON(ctx, "/api/v1/matrix", &mx); err != nil {
		for _, id := range matrixItems {
			add(id, SignalUnknown, "GET /api/v1/matrix: "+err.Error())
		}
	} else {
		found := false
		for _, m := range mx.Matrices {
			if m.Environment != p.Env {
				continue
			}
			found = true
			byID := map[string]string{}
			detail := map[string]string{}
			apis, apiBad := 0, []string{}
			for _, t := range m.Targets {
				byID[t.ID] = t.Reachability
				detail[t.ID] = t.Detail
				if strings.HasPrefix(t.ID, "api-") {
					apis++
					if t.Reachability != "ok" {
						apiBad = append(apiBad, t.ID+" "+t.Reachability)
					}
				}
			}
			for _, pair := range [][2]string{{"postgres", "postgres"}, {"redis", "redis"}, {"nginx-edge", "nginx-spa"}} {
				r, ok := byID[pair[1]]
				if !ok {
					add(pair[0], SignalUnknown, pair[1]+" not in the "+p.Env+" matrix")
					continue
				}
				add(pair[0], reachSignal(r), pair[1]+" "+r+": "+detail[pair[1]])
			}
			switch {
			case apis == 0:
				add("trade-apis", SignalUnknown, "no api-* targets in the "+p.Env+" matrix")
			case len(apiBad) == 0:
				add("trade-apis", SignalOK, fmt.Sprintf("%d/%d api targets ok", apis, apis))
			default:
				sort.Strings(apiBad)
				add("trade-apis", SignalDegraded, strings.Join(apiBad, " · "))
			}
		}
		if !found {
			for _, id := range matrixItems {
				add(id, SignalUnknown, "no "+p.Env+" matrix")
			}
		}
	}

	// deliver-pipeline · stg-smoke
	var dp struct {
		Reachability string `json:"reachability"`
		Detail       string `json:"detail"`
	}
	if err := p.getJSON(ctx, "/api/v1/delivery/pipelines", &dp); err != nil {
		add("deliver-pipeline", SignalUnknown, "GET /api/v1/delivery/pipelines: "+err.Error())
	} else {
		add("deliver-pipeline", reachSignal(dp.Reachability), dp.Detail)
	}
	var sm struct {
		Reachability string `json:"reachability"`
		Detail       string `json:"detail"`
	}
	if err := p.getJSON(ctx, "/api/v1/delivery/stg/smoke", &sm); err != nil {
		add("stg-smoke", SignalUnknown, "GET /api/v1/delivery/stg/smoke: "+err.Error())
	} else {
		add("stg-smoke", reachSignal(sm.Reachability), sm.Detail)
	}

	// massive-polygon — the market-data plugin's workers and freshness.
	var md struct {
		Reachability string `json:"reachability"`
		Summary      string `json:"summary"`
	}
	if err := p.getJSON(ctx, "/api/v1/plugins/market-data/status", &md); err != nil {
		add("massive-polygon", SignalUnknown, "GET market-data status: "+err.Error())
	} else {
		add("massive-polygon", reachSignal(md.Reachability), md.Summary)
	}

	// ib-feed is observe-only under D10: say so rather than guess.
	add("ib-feed", SignalUnknown, "observe-only (D10); not probed")

	return out
}

// waitReady polls Base/health until it answers 200 or max passes.
func (p *Prober) waitReady(ctx context.Context, max time.Duration) {
	deadline := time.Now().Add(max)
	for time.Now().Before(deadline) {
		if sig, _ := p.httpOK(ctx, p.Base+"/health"); sig == SignalOK {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

func (p *Prober) getJSON(ctx context.Context, path string, v any) error {
	return netobservations.GetJSON(ctx, p.client(), p.Base+path, v)
}

func (p *Prober) httpOK(ctx context.Context, url string) (string, string) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return SignalUnknown, err.Error()
	}
	resp, err := netobservations.DoAndClose(p.client(), req)
	if err != nil {
		return SignalFail, url + ": " + err.Error()
	}
	if resp.StatusCode != http.StatusOK {
		return SignalFail, fmt.Sprintf("%s: HTTP %d", url, resp.StatusCode)
	}
	return SignalOK, url + ": HTTP 200"
}

// httpOKWithin is httpOK asked again every SelfRetryEvery until it reads 200
// or SelfRetry has passed since the first try. Every try, the first included,
// ends by that deadline, so one item costs at most SelfRetry.
func (p *Prober) httpOKWithin(ctx context.Context, url string) (string, string) {
	if p.SelfRetry <= 0 {
		return p.httpOK(ctx, url)
	}
	every := p.SelfRetryEvery
	if every <= 0 {
		every = 5 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, p.SelfRetry)
	defer cancel()
	tries := 0
	last := ""
	for {
		tries++
		sig, detail := p.httpOK(ctx, url)
		if sig != SignalFail {
			return sig, detail
		}
		// A try cut short by this item's own deadline says nothing about the
		// target; report the last answer it really gave.
		if ctx.Err() == nil || last == "" {
			last = detail
		}
		select {
		case <-ctx.Done():
			return sig, fmt.Sprintf("%s (%d tries over %s)", last, tries, p.SelfRetry)
		case <-time.After(every):
		}
	}
}

func (p *Prober) client() *http.Client {
	if p.Client != nil {
		return p.Client
	}
	return http.DefaultClient
}

func okIf(cond bool, otherwise string) string {
	if cond {
		return SignalOK
	}
	return otherwise
}

// reachSignal maps a Console reachability word to a checklist signal.
func reachSignal(r string) string {
	switch strings.ToLower(strings.TrimSpace(r)) {
	case "ok":
		return SignalOK
	case "degraded", "warn", "partial":
		return SignalDegraded
	case "fail", "failed", "unreachable", "unavailable", "error", "down":
		return SignalFail
	default:
		return SignalUnknown
	}
}

func truncate(s string, n int) string {
	s = strings.TrimSpace(s)
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

type argoAppView struct {
	Name      string             `json:"name"`
	Sync      string             `json:"sync_status"`
	Health    string             `json:"health_status"`
	Resources []argoResourceView `json:"resources"`
}

type argoResourceView struct {
	Kind   string `json:"kind"`
	Name   string `json:"name"`
	Status string `json:"status"`
}

// onlyReclaimedJobDrift is true when every non-Synced resource is a one-shot
// Job whose name is db-init-* (it runs, then TTL deletes it, and Argo reports
// the Application OutOfSync). An empty resource list is not enough to ignore
// an app-level OutOfSync.
func onlyReclaimedJobDrift(resources []argoResourceView) bool {
	if len(resources) == 0 {
		return false
	}
	nonSynced := 0
	for _, r := range resources {
		if r.Status == "" || r.Status == "Synced" {
			continue
		}
		nonSynced++
		if r.Kind != "Job" || !strings.HasPrefix(r.Name, "db-init-") {
			return false
		}
	}
	return nonSynced > 0
}
