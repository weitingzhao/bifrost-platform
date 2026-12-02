package probe

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// 2026-12-01, console survey round 2 item 4: GET /api/v1/environments gave
// only id and label, so four console pages kept their own environment →
// namespace tables. It now carries where each environment runs; the second
// environment is the control for one that names none.
func TestEnvironmentsSayWhereEachRuns(t *testing.T) {
	rt := Routes{Cfg: &config.Config{Environments: []config.Environment{
		{ID: "stg", Label: "Staging", Namespace: "bifrost-stg", Database: "bifrost_stg", IngressHost: "stg.trader.bifrost.lan", OpsTokenEnv: "X"},
		{ID: "dev-local", Label: "Mac"},
	}}}
	rec := httptest.NewRecorder()
	rt.HandleEnvironments(rec, httptest.NewRequest(http.MethodGet, "/api/v1/environments", nil))
	var got struct {
		Environments []map[string]string `json:"environments"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"id": "stg", "label": "Staging", "namespace": "bifrost-stg", "database": "bifrost_stg", "ingress_host": "stg.trader.bifrost.lan"}
	if len(got.Environments) != 2 || len(got.Environments[0]) != len(want) {
		t.Fatalf("environments = %v", got.Environments)
	}
	for k, v := range want {
		if got.Environments[0][k] != v {
			t.Errorf("%s = %q, want %q", k, got.Environments[0][k], v)
		}
	}
	if len(got.Environments[1]) != 2 {
		t.Errorf("an environment naming no place should carry id and label only: %v", got.Environments[1])
	}
}
