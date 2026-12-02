package probe

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// 2026-12-02: each environment also says whether the Owner's stop may be set
// from it and which Deployments the Trade daemon runs as (names only).
// 2026-12-01, console survey round 2 item 4: GET /api/v1/environments gave
// only id and label, so four console pages kept their own environment →
// namespace tables. It now carries where each environment runs; the second
// environment is the control for one that names none.
func TestEnvironmentsSayWhereEachRuns(t *testing.T) {
	rt := Routes{Cfg: &config.Config{Environments: []config.Environment{
		{ID: "stg", Label: "Staging", Namespace: "bifrost-stg", Database: "bifrost_stg", IngressHost: "stg.trader.bifrost.lan", OpsTokenEnv: "X", Stoppable: true, DaemonWorkloads: []string{"daemon", "account-sync"}},
		{ID: "dev-local", Label: "Mac"},
	}}}
	rec := httptest.NewRecorder()
	rt.HandleEnvironments(rec, httptest.NewRequest(http.MethodGet, "/api/v1/environments", nil))
	var got struct {
		Environments []map[string]any `json:"environments"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"id": "stg", "label": "Staging", "namespace": "bifrost-stg", "database": "bifrost_stg", "ingress_host": "stg.trader.bifrost.lan", "stoppable": true}
	if len(got.Environments) != 2 || len(got.Environments[0]) != len(want)+1 {
		t.Fatalf("environments = %v", got.Environments)
	}
	for k, v := range want {
		if got.Environments[0][k] != v {
			t.Errorf("%s = %q, want %q", k, got.Environments[0][k], v)
		}
	}
	if wl, _ := got.Environments[0]["daemon_workloads"].([]any); len(wl) != 2 {
		t.Errorf("daemon_workloads = %v", got.Environments[0]["daemon_workloads"])
	}
	if len(got.Environments[1]) != 3 || got.Environments[1]["stoppable"] != false {
		t.Errorf("an environment naming no place should carry id, label and stoppable only: %v", got.Environments[1])
	}
}
