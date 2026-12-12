package hostdeploy

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares the body
)

// The body an approved deploy card writes (Mac mini deploy from Console,
// 2026-12-03): every field is checked before the ledger sees it.
func TestBodyRefusesWhatTheHostCannotPull(t *testing.T) {
	ok := Desired{Host: "primary", Component: ComponentOperatorPlane, Version: "4f0bf512b0aa", Digest: "sha256:" + strings.Repeat("a", 64), RequestID: "appr_f6e6bd57db65dccb"}
	b, err := Body(ok)
	if err != nil || b["subject"] != "primary/operator-plane" || b["change"] != "desired" || b["ref"] != Ref("primary") {
		t.Fatalf("good desire: %v %v", b, err)
	}
	if err := eventlog.CheckBody(Type, b); err != nil {
		t.Fatalf("the registered body refuses Body's output: %v", err)
	}
	for name, d := range map[string]Desired{
		"host":      {Host: "Mac Mini", Component: ok.Component, Version: ok.Version, Digest: ok.Digest, RequestID: ok.RequestID},
		"component": {Host: ok.Host, Component: "peer-watchdog", Version: ok.Version, Digest: ok.Digest, RequestID: ok.RequestID},
		"version":   {Host: ok.Host, Component: ok.Component, Version: "main", Digest: ok.Digest, RequestID: ok.RequestID},
		"digest":    {Host: ok.Host, Component: ok.Component, Version: ok.Version, Digest: "sha256:abc", RequestID: ok.RequestID},
		"request":   {Host: ok.Host, Component: ok.Component, Version: ok.Version, Digest: ok.Digest},
	} {
		if _, err := Body(d); err == nil {
			t.Errorf("%s: a bad desire was accepted", name)
		}
	}
}

// The running half is read from the plane when asked; an unreachable plane is
// an error in the answer, not a failed route.
func TestReadPlane(t *testing.T) {
	plane := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"status":"ok","version":"4f0bf512b0aa","update":{"result":"applied"}}`))
	}))
	defer plane.Close()
	got := ReadPlane(context.Background(), plane.Client(), plane.URL)
	if got.Version != "4f0bf512b0aa" || !strings.Contains(string(got.Update), "applied") || got.Error != "" {
		t.Fatalf("running: %+v", got)
	}
	plane.Close()
	if gone := ReadPlane(context.Background(), http.DefaultClient, plane.URL); gone.Error == "" {
		t.Fatal("a closed plane read as running")
	}
}

func TestUnknownHostIsNotFound(t *testing.T) {
	a := API{DB: func() eventlog.DB { return nil }, Planes: DefaultPlanes}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/hosts/elsewhere/desired", nil)
	a.HandleDesired(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unknown host: %d", rec.Code)
	}
}

func TestPlanesFromEnv(t *testing.T) {
	t.Setenv("HOST_DEPLOY_PLANES", "primary=http://10.0.0.1:8783/, bad id=http://x, standby=ftp://x")
	got := PlanesFromEnv()
	if len(got) != 1 || got["primary"] != "http://10.0.0.1:8783" {
		t.Fatalf("planes: %v", got)
	}
}
