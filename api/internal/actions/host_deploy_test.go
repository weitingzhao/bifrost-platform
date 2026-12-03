package actions

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// deploy_host_binary (2026-12-03): the Owner approves a build by its digest;
// a card naming a build the registry does not hold, or a digest that is not
// that build, must be refused when it is created, not after he approved it.

const (
	testHostVersion = "ce4f45c0536f"
	testHostDigest  = "sha256:1111111111111111111111111111111111111111111111111111111111111111"
)

func hostDeployRegistry(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v2/bifrost-operator-plane/manifests/"+testHostVersion {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"layers":[{"digest":"` + testHostDigest + `"}]}`))
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestHostDeployCheck(t *testing.T) {
	reg := hostDeployRegistry(t)
	c := HostDeployCheck{Hosts: map[string]string{"primary": "http://p", "standby": "http://s"}, Registry: reg.URL, Client: reg.Client()}
	ok := map[string]any{"host": "primary", "component": "operator-plane", "version": testHostVersion, "digest": testHostDigest}
	if err := c.Check(context.Background(), ok); err != nil {
		t.Fatalf("a build the registry holds was refused: %v", err)
	}
	for name, change := range map[string][2]string{
		"unknown host":     {"host", "mac-mini-50"},
		"other component":  {"component", "peer-watchdog"},
		"short version":    {"version", "ce4f45c"},
		"bad digest":       {"digest", "sha256:abc"},
		"other digest":     {"digest", "sha256:" + strings.Repeat("2", 64)},
		"build not pushed": {"version", "000000000000"},
	} {
		p := map[string]any{}
		for k, v := range ok {
			p[k] = v
		}
		p[change[0]] = change[1]
		if err := c.Check(context.Background(), p); err == nil {
			t.Errorf("%s: card was not refused", name)
		}
	}
}

func TestHostDeployCardFace(t *testing.T) {
	a, ok := ByID(DeployHostBinaryAction)
	if !ok {
		t.Fatal("deploy_host_binary is not in the catalog")
	}
	if a.Tier != TierC {
		t.Fatalf("tier %s, want C", a.Tier)
	}
	p := map[string]any{"host": "primary", "component": "operator-plane", "version": testHostVersion, "digest": testHostDigest}
	SetHostRunning(func(context.Context, string, string) string { return "e46dfa81a0b1" })
	t.Cleanup(func() { SetHostRunning(nil) })
	d := a.Describe(context.Background(), p, "")
	if d.Summary != "Deploy operator-plane on primary: e46dfa81a0b1 → "+testHostVersion {
		t.Fatalf("summary %q", d.Summary)
	}
	SetHostRunning(nil)
	if d := a.Describe(context.Background(), p, ""); !strings.Contains(d.Summary, testHostVersion) {
		t.Fatalf("summary without the running version %q", d.Summary)
	}
}
