package actions

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

// Origin 2026-12-01: the Console decided whether to show a control by
// copying ProdApp's naming rule (Console hard-coded ledger item 16). The
// classify read point must answer what a new request would get, from the
// same normalising and levelling, without creating anything.
func classify(t *testing.T, id, body string) (int, ClassifyView, string) {
	t.Helper()
	r := chi.NewRouter()
	r.Post("/actions/{id}/classify", HandleClassify)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/actions/"+id+"/classify", strings.NewReader(body)))
	var v ClassifyView
	_ = json.Unmarshal(rec.Body.Bytes(), &v)
	return rec.Code, v, rec.Body.String()
}

func TestHandleClassifyFollowsParams(t *testing.T) {
	prodApp, nonProd := "", ""
	for _, name := range []string{"bifrost-prod", "bifrost-platform-prod", "bifrost-stg", "bifrost-platform-stg"} {
		if ProdApp(name) && prodApp == "" {
			prodApp = name
		}
		if !ProdApp(name) && nonProd == "" {
			nonProd = name
		}
	}
	if prodApp == "" || nonProd == "" {
		t.Fatalf("fixture names no longer split by ProdApp: prod=%q other=%q", prodApp, nonProd)
	}
	code, v, raw := classify(t, "gitops_sync_app", `{"params":{"name":"`+prodApp+`"}}`)
	if code != 200 || v.Tier != TierC || v.BaseTier != TierB || v.Action != "gitops_sync_app" {
		t.Fatalf("PROD app: %d %s", code, raw)
	}
	// Positive control for the case above: the same action on a non-PROD
	// application stays at its base level.
	code, v, raw = classify(t, "gitops_sync_app", `{"params":{"name":"`+nonProd+`"}}`)
	if code != 200 || v.Tier != TierB {
		t.Fatalf("non-PROD app: %d %s", code, raw)
	}
}

func TestHandleClassifyRefuses(t *testing.T) {
	if code, _, raw := classify(t, "no_such_action", `{}`); code != 404 {
		t.Fatalf("unknown action: %d %s", code, raw)
	}
	if code, _, raw := classify(t, "gitops_sync_app", `{"params":{}}`); code != 400 || !strings.Contains(raw, "missing param") {
		t.Fatalf("missing name: %d %s", code, raw)
	}
	if code, _, raw := classify(t, "gitops_sync_app", `not json`); code != 400 {
		t.Fatalf("bad body: %d %s", code, raw)
	}
}
