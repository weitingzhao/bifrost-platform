package checklist

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// fakePlatform serves the GET routes the prober reads, shaped like the live
// responses; bodies can be overridden per path.
func fakePlatform(t *testing.T, override map[string]string) *httptest.Server {
	t.Helper()
	bodies := map[string]string{
		"/api/v1/cluster": `{"api_reachability":"ok","detail":"1 elastic standby","nodes_ready":5,"nodes_total":5,"failing_pods":0}`,
		"/health":         `{"status":"ok"}`,
		"/console/":       `<html></html>`,
		"/api/v1/gitops/apps": `{"reachability":"ok","detail":"argocd-server ready","apps":[
			{"name":"app-a","sync_status":"Synced","health_status":"Healthy"},
			{"name":"app-b","sync_status":"Synced","health_status":"Progressing"}]}`,
		"/api/v1/cluster/postgres/backup-status": `{"signal":"ok","detail":"daily · last completed 1h ago"}`,
		"/api/v1/matrix": `{"matrices":[
			{"environment":"stg","targets":[{"id":"postgres","reachability":"fail"}]},
			{"environment":"prod","targets":[
				{"id":"nginx-spa","reachability":"ok","detail":"HTTP 200"},
				{"id":"api-monitor","reachability":"ok"},{"id":"api-market","reachability":"ok"},
				{"id":"postgres","reachability":"ok"},{"id":"redis","reachability":"ok"},
				{"id":"ib-operator-rpc","reachability":"unknown"}]}]}`,
		"/api/v1/delivery/pipelines":         `{"reachability":"ok","detail":"16 pipeline(s) in cicd"}`,
		"/api/v1/delivery/stg/smoke":         `{"reachability":"ok","detail":"stg 6/6 API domains reachable"}`,
		"/api/v1/plugins/market-data/status": `{"reachability":"ok","summary":"2/2 deployments ready"}`,
	}
	for k, v := range override {
		bodies[k] = v
	}
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, ok := bodies[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		if body == "500" {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		_, _ = w.Write([]byte(body))
	}))
}

func testProber(srv *httptest.Server) *Prober {
	return &Prober{
		Base:       srv.URL,
		APIHealth:  srv.URL + "/health",
		ConsoleURL: srv.URL + "/console/",
		Env:        "prod",
		Client:     &http.Client{Timeout: 5 * time.Second},
	}
}

func bySignalID(sigs []ItemSignal) map[string]ItemSignal {
	out := map[string]ItemSignal{}
	for _, s := range sigs {
		out[s.ItemID] = s
	}
	return out
}

func TestProberCoversTheCatalogExceptHusbandry(t *testing.T) {
	srv := fakePlatform(t, nil)
	defer srv.Close()
	got := bySignalID(testProber(srv).Probe(context.Background()))

	husbandry := map[string]bool{"market-batch-sla": true, "flex-tokens-secret": true, "research-batch-sla": true}
	for _, item := range CatalogItems {
		if husbandry[item.ID] {
			if _, ok := got[item.ID]; ok {
				t.Errorf("%s is overlaid live from data-husbandry; the prober must not write it", item.ID)
			}
			continue
		}
		if _, ok := got[item.ID]; !ok {
			t.Errorf("catalog item %s has no prober rule", item.ID)
		}
	}
	if len(got) != len(CatalogItems)-len(husbandry) {
		t.Errorf("prober wrote %d items, want %d", len(got), len(CatalogItems)-len(husbandry))
	}

	want := map[string]string{
		"cluster-api": SignalOK, "nodes-ready": SignalOK, "failing-pods": SignalOK,
		"platform-api": SignalOK, "platform-console": SignalOK, "argo-apps": SignalOK,
		"db-backup-fresh": SignalOK, "postgres": SignalOK, "redis": SignalOK,
		"nginx-edge": SignalOK, "trade-apis": SignalOK, "deliver-pipeline": SignalOK,
		"stg-smoke": SignalOK, "massive-polygon": SignalOK, "ib-feed": SignalUnknown,
	}
	for id, sig := range want {
		if got[id].Signal != sig {
			t.Errorf("%s = %s (%s), want %s", id, got[id].Signal, got[id].Detail, sig)
		}
		if got[id].Source != proberSource {
			t.Errorf("%s source = %q", id, got[id].Source)
		}
	}
}

func TestProberReadsOnlyItsOwnEnvironmentRow(t *testing.T) {
	// The stg row says postgres fails; a PROD prober must not report that.
	srv := fakePlatform(t, nil)
	defer srv.Close()
	got := bySignalID(testProber(srv).Probe(context.Background()))
	if got["postgres"].Signal != SignalOK {
		t.Fatalf("postgres = %s, read the wrong matrix row", got["postgres"].Signal)
	}
}

func TestProberRedWhenTheClusterSaysSo(t *testing.T) {
	srv := fakePlatform(t, map[string]string{
		"/api/v1/cluster": `{"api_reachability":"ok","nodes_ready":4,"nodes_total":5,"failing_pods":2,
			"failing_pod_details":[{"namespace":"ns","name":"p1","reason":"CrashLoopBackOff"}]}`,
		"/api/v1/gitops/apps":                    `{"reachability":"ok","apps":[{"name":"app-a","sync_status":"OutOfSync","health_status":"Healthy"}]}`,
		"/api/v1/cluster/postgres/backup-status": `{"signal":"fail","detail":"last completed 60h ago"}`,
	})
	defer srv.Close()
	got := bySignalID(testProber(srv).Probe(context.Background()))
	cases := map[string]string{
		"nodes-ready": SignalDegraded, "failing-pods": SignalDegraded, "argo-apps": SignalDegraded,
		"db-backup-fresh": SignalFail,
	}
	for id, sig := range cases {
		if got[id].Signal != sig {
			t.Errorf("%s = %s (%s), want %s", id, got[id].Signal, got[id].Detail, sig)
		}
	}
	if !strings.Contains(got["failing-pods"].Detail, "ns/p1 CrashLoopBackOff") {
		t.Errorf("failing-pods detail lost the pod: %q", got["failing-pods"].Detail)
	}
}

func TestProberIgnoresReclaimedDbInitJobDrift(t *testing.T) {
	srv := fakePlatform(t, map[string]string{
		"/api/v1/gitops/apps": `{
			"reachability":"ok",
			"apps":[
				{"name":"bifrost-prod","sync_status":"OutOfSync","health_status":"Healthy","resources":[
					{"kind":"Job","name":"db-init-trade","status":"OutOfSync"},
					{"kind":"Deployment","name":"trade-api","status":"Synced"}
				]},
				{"name":"bifrost-dev","sync_status":"OutOfSync","health_status":"Healthy","resources":[
					{"kind":"Job","name":"db-init-research","status":"OutOfSync"},
					{"kind":"Deployment","name":"research-api","status":"OutOfSync"}
				]}
			]}`,
	})
	defer srv.Close()
	got := bySignalID(testProber(srv).Probe(context.Background()))
	if got["argo-apps"].Signal != SignalDegraded {
		t.Fatalf("argo-apps = %s (%s), want degraded for the real OutOfSync", got["argo-apps"].Signal, got["argo-apps"].Detail)
	}
	if strings.Contains(got["argo-apps"].Detail, "bifrost-prod") {
		t.Fatalf("db-init-only drift was reported: %s", got["argo-apps"].Detail)
	}
	if !strings.Contains(got["argo-apps"].Detail, "bifrost-dev") {
		t.Fatalf("other OutOfSync was dropped: %s", got["argo-apps"].Detail)
	}
}

func TestProberDbInitOnlyDriftIsOK(t *testing.T) {
	srv := fakePlatform(t, map[string]string{
		"/api/v1/gitops/apps": `{
			"reachability":"ok",
			"apps":[
				{"name":"bifrost-prod","sync_status":"OutOfSync","health_status":"Healthy","resources":[
					{"kind":"Job","name":"db-init-trade","status":"OutOfSync"}
				]}
			]}`,
	})
	defer srv.Close()
	got := bySignalID(testProber(srv).Probe(context.Background()))
	if got["argo-apps"].Signal != SignalOK {
		t.Fatalf("argo-apps = %s (%s), want ok", got["argo-apps"].Signal, got["argo-apps"].Detail)
	}
	if !strings.Contains(got["argo-apps"].Detail, "db-init") && !strings.Contains(got["argo-apps"].Detail, "bifrost-prod") {
		t.Fatalf("detail should name the ignored drift: %s", got["argo-apps"].Detail)
	}
}

func TestProberSkipsRetiredAgentItems(t *testing.T) {
	// Runners and Hermes are retired; git-bridge and the Mac probe bridge are
	// laptop tools PROD does not depend on (ADR §4).
	srv := fakePlatform(t, nil)
	defer srv.Close()
	got := bySignalID(testProber(srv).Probe(context.Background()))
	for _, id := range []string{"runners-ha", "git-bridge", "mac-probe-bridge", "hermes-tooling"} {
		if _, ok := got[id]; ok {
			t.Errorf("prober wrote retired item %s", id)
		}
		if _, ok := ItemByID(id); ok {
			t.Errorf("catalog still lists retired item %s", id)
		}
	}
}

func TestProberUnknownWhenARouteCannotBeRead(t *testing.T) {
	srv := fakePlatform(t, map[string]string{"/api/v1/cluster": "500", "/api/v1/matrix": "500"})
	defer srv.Close()
	got := bySignalID(testProber(srv).Probe(context.Background()))
	for _, id := range []string{"cluster-api", "nodes-ready", "failing-pods", "postgres", "redis", "nginx-edge", "trade-apis"} {
		if got[id].Signal != SignalUnknown {
			t.Errorf("%s = %s, an unreadable route must read unknown", id, got[id].Signal)
		}
	}
}

func TestProberMergesFreshSignalsWithoutDispatch(t *testing.T) {
	srv := fakePlatform(t, nil)
	defer srv.Close()
	h := NewHandler(t.TempDir(), nil)
	h.probeAndMerge(context.Background(), testProber(srv))

	resp, err := h.store.Get()
	if err != nil {
		t.Fatal(err)
	}
	if resp.Source != proberSource {
		t.Errorf("source = %q", resp.Source)
	}
	if len(resp.LastDispatch) != 0 {
		t.Errorf("the prober dispatched %d action(s); it must only record", len(resp.LastDispatch))
	}
	for _, s := range resp.Signals {
		if s.Stale || s.ObservedAt == "" {
			t.Errorf("%s: stale=%v observed_at=%q", s.ItemID, s.Stale, s.ObservedAt)
		}
	}
}

func TestProberWaitsForItsOwnListener(t *testing.T) {
	srv := fakePlatform(t, nil)
	defer srv.Close()
	p := testProber(srv)
	start := time.Now()
	p.waitReady(context.Background(), 5*time.Second)
	if time.Since(start) > time.Second {
		t.Fatalf("waitReady took %s against a ready server", time.Since(start))
	}
	p.Base = "http://127.0.0.1:1"
	start = time.Now()
	p.waitReady(context.Background(), 3*time.Second)
	if time.Since(start) < 2*time.Second {
		t.Fatalf("waitReady returned after %s against a closed port", time.Since(start))
	}
}

// A release rolls platform-api with Recreate, so its Service has no ready
// endpoint for ~30s, and the workers' first run lands there. The item must
// ride that gap out instead of standing red for a whole interval.
func TestProberSelfHealthRidesOutARolloutGap(t *testing.T) {
	srv := fakePlatform(t, nil)
	defer srv.Close()
	var hits atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if hits.Add(1) <= 2 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	}))
	defer api.Close()
	p := testProber(srv)
	p.APIHealth = api.URL + "/health"
	p.SelfRetry, p.SelfRetryEvery = 5*time.Second, 20*time.Millisecond
	got := bySignalID(p.Probe(context.Background()))
	if s := got["platform-api"]; s.Signal != SignalOK {
		t.Fatalf("platform-api = %s (%s), want ok after the gap", s.Signal, s.Detail)
	}
	if n := hits.Load(); n != 3 {
		t.Errorf("platform-api asked %d times, want 3 (two misses, then 200)", n)
	}
}

// The detail reports the target's own answer, not this item's deadline cutting
// the last try short: under CI load (ci-full-5e7703078bb2, 12-02) the last try
// read "context deadline exceeded" and the refusal was lost.
func TestProberSelfHealthKeepsTheTargetsAnswerOverItsOwnDeadline(t *testing.T) {
	srv := fakePlatform(t, nil)
	defer srv.Close()
	var hits atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if hits.Add(1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		<-r.Context().Done() // later tries hang until the item's deadline
	}))
	defer api.Close()
	p := testProber(srv)
	p.APIHealth = api.URL + "/health"
	p.SelfRetry, p.SelfRetryEvery = 300*time.Millisecond, 20*time.Millisecond
	s := bySignalID(p.Probe(context.Background()))["platform-api"]
	if s.Signal != SignalFail || !strings.Contains(s.Detail, "HTTP 503") || strings.Contains(s.Detail, "deadline") {
		t.Fatalf("platform-api = %s (%s), want fail with the 503, not the deadline", s.Signal, s.Detail)
	}
}

func TestProberSelfHealthRedWhenItStaysDown(t *testing.T) {
	srv := fakePlatform(t, nil)
	defer srv.Close()
	p := testProber(srv)
	p.APIHealth = "http://127.0.0.1:1/health" // refused, like a Service with no endpoint
	p.SelfRetry, p.SelfRetryEvery = 300*time.Millisecond, 50*time.Millisecond
	got := bySignalID(p.Probe(context.Background()))
	s := got["platform-api"]
	if s.Signal != SignalFail {
		t.Fatalf("platform-api = %s, want fail when it never answers", s.Signal)
	}
	if !strings.Contains(s.Detail, "refused") || !strings.Contains(s.Detail, "tries over 300ms") {
		t.Errorf("detail = %q, want the refusal and how long it was tried", s.Detail)
	}
	if got["platform-console"].Signal != SignalOK {
		t.Errorf("platform-console = %s", got["platform-console"].Signal)
	}
}

// A target that hangs costs at most SelfRetry, not the client timeout per try.
func TestProberSelfHealthBoundedByItsWindow(t *testing.T) {
	hang := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	defer hang.Close()
	p := &Prober{Client: &http.Client{Timeout: 5 * time.Second}, SelfRetry: 300 * time.Millisecond, SelfRetryEvery: 50 * time.Millisecond}
	start := time.Now()
	sig, _ := p.httpOKWithin(context.Background(), hang.URL)
	if sig != SignalFail {
		t.Fatalf("signal = %s, want fail", sig)
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Fatalf("a hung target took %s; the window is 300ms", d)
	}
}
