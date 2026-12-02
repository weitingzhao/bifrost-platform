package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
)

// 2026-12-01, console survey: three console pages kept their own plugin
// lists, so a new plugin never showed. GET /api/v1/plugins lists them, and
// every status_path it names is a route the server serves.
func TestPluginsListNamesServedStatusRoutes(t *testing.T) {
	srv := newTestServer(t, newTestConfig(t))
	router := srv.Router()
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/plugins", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Plugins []map[string]any `json:"plugins"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Plugins) == 0 {
		t.Fatal("no plugins listed")
	}
	mux, ok := router.(chi.Routes)
	if !ok {
		t.Skip("router is not a chi router")
	}
	for _, p := range body.Plugins {
		if p["id"] == "" || p["name"] == "" || p["status_path"] == "" || len(asList(p["restart"])) == 0 {
			t.Errorf("incomplete plugin %v", p)
			continue
		}
		if path, _ := p["status_path"].(string); !mux.Match(chi.NewRouteContext(), http.MethodGet, path) {
			t.Errorf("%s: status_path %s is not served", p["id"], p["status_path"])
		}
	}
}

func asList(v any) []any { l, _ := v.([]any); return l }
