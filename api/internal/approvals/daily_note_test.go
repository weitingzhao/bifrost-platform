package approvals

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
)

// 2026-11-25, ISSUE-4/ISSUE-5: cards
// that are neither law tickets nor six-class kept reaching his phone (27 daily
// cards #722–#767 after LAW-6 二 took effect, none carried owner_class). The
// requesting thread is told at create time, in the answer it reads back.
func TestADailyCardTellsItsRequesterItShouldNotReachTheOwner(t *testing.T) {
	svc, _ := lifetimeService(t)
	create := func(body string) map[string]any {
		req := httptest.NewRequest(http.MethodPost, "/approvals", strings.NewReader(body))
		w := httptest.NewRecorder()
		svc.HandleCreate(w, req.WithContext(actuation.WithPrincipal(req.Context(), actuation.Principal{Role: actuation.RoleOperator})))
		if w.Code != http.StatusCreated {
			t.Fatalf("create %s = %d %s", body, w.Code, w.Body.String())
		}
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return out
	}
	daily := create(`{"action":"ib_maintenance","reason":"backup"}`)
	if daily["track"] != TrackDaily || daily["to_owner"] != DailyCardNote {
		t.Fatalf("daily card answer = %v", daily)
	}
	// Positive control for the case above: the same action claimed as one
	// of the six carries no note.
	six := create(`{"action":"ib_maintenance","reason":"backup","owner_class":"H3"}`)
	if six["owner_class"] != "H3" || six["to_owner"] != "" {
		t.Fatalf("six-class answer = %v", six)
	}
	// 2026-12-01: cards #827, #828 (auto mode, H6) and #830, #831 (trust root,
	// Secrets) were created from MCP clients started before owner_class was in
	// their schema; the field was dropped and the readings counted them daily.
	// Such a client can still send params, so owner_class there is honoured
	// and kept out of the signed params.
	inParams := create(`{"action":"ib_maintenance","reason":"backup","params":{"owner_class":"H2"}}`)
	if inParams["owner_class"] != "H2" || inParams["to_owner"] != "" {
		t.Fatalf("owner_class in params answer = %v", inParams)
	}
	if inParams["params_hash"] != daily["params_hash"] {
		t.Fatalf("owner_class stayed in the signed params: hash %v, want %v", inParams["params_hash"], daily["params_hash"])
	}
	bad := httptest.NewRecorder()
	badReq := httptest.NewRequest(http.MethodPost, "/approvals", strings.NewReader(`{"action":"ib_maintenance","reason":"backup","params":{"owner_class":"H9"}}`))
	svc.HandleCreate(bad, badReq.WithContext(actuation.WithPrincipal(badReq.Context(), actuation.Principal{Role: actuation.RoleOperator})))
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("owner_class H9 in params = %d, want 400", bad.Code)
	}
	law := create(`{"action":"law_amend","reason":"law","params":{"op":"repeal","law":"1","before":"old text","revert":"add it again"}}`)
	if law["track"] != TrackLaw || law["to_owner"] != "" {
		t.Fatalf("law ticket answer = %v", law)
	}
}
