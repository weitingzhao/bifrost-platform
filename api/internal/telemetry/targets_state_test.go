package telemetry

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

// 2026-12-02, STG: a page fanning out to GET /telemetry/targets with no state
// got 5.4MB (every dropped target with its discovered labels) and the API was
// OOMKilled. No state now asks Prometheus for the active targets; "any" (the
// control) still asks for both.
func TestTargetsWithoutAStateAskForTheActiveOnly(t *testing.T) {
	var asked string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = r.URL.RawQuery
		_, _ = w.Write([]byte(`{"status":"success","data":{"activeTargets":[],"droppedTargets":[]}}`))
	}))
	defer srv.Close()
	c := NewClient(srv.URL)
	if _, err := c.QueryTargets(context.Background(), ""); err != nil {
		t.Fatal(err)
	}
	if asked != "state=active" {
		t.Errorf("no state asked %q", asked)
	}
	if _, err := c.QueryTargets(context.Background(), "any"); err != nil {
		t.Fatal(err)
	}
	if asked != "" {
		t.Errorf("any asked %q", asked)
	}
}
