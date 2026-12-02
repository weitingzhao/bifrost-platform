package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// 2026-12-02, console survey: the console wrote the platform's repository and
// namespace into its pages. /health says them.
func TestHealthSaysWhichPlatformAnswers(t *testing.T) {
	srv := newTestServer(t, newTestConfig(t))
	rec := httptest.NewRecorder()
	srv.Router().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["repo"] != "bifrost-platform" {
		t.Errorf("repo = %v", body["repo"])
	}
	if _, ok := body["namespace"]; !ok {
		t.Errorf("no namespace in %v", body)
	}
}
