//bifrost:owner delivery

package server

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

// Without a database GET /delivery refuses the anonymous caller as such
// and answers a reader 503.
func TestDeliveryRouteNotConfigured(t *testing.T) {
	s := server(t, nil)
	if code, _ := call(t, s, "", "GET", "delivery?commit="+pushedAt, nil); code != http.StatusUnauthorized {
		t.Fatalf("anonymous %d", code)
	}
	if code, out := call(t, s, "viewer", "GET", "delivery?commit="+pushedAt, nil); code != http.StatusServiceUnavailable || out["error"] != "not_configured" {
		t.Fatalf("no database %d %v", code, out)
	}
}

// GET /delivery names one commit. The route once also read by task; with the
// dispatch lane retired (2026-11-13) a task is refused with a reason, so the
// Console and MCP callers that still send one are told why, not given a 404.
// The 200 answer is store.TestReadExternalDelivery's.
func TestDeliveryRoute(t *testing.T) {
	pool, task := world(t)
	s := server(t, pool)
	for _, q := range []string{"", "?task=" + task, "?commit=" + pushedAt + "&task=" + task} {
		if code, out := call(t, s, "viewer", "GET", "delivery"+q, nil); code != http.StatusBadRequest || out["error"] != "bad_request" {
			t.Fatalf("delivery%s: %d %v", q, code, out)
		}
	}
	if code, out := call(t, s, "viewer", "GET", "delivery?commit=XYZ", nil); code != http.StatusUnprocessableEntity || out["error"] != "invalid" {
		t.Fatalf("a bad commit %d %v", code, out)
	}
	// A commit no work named, asked without its repository: still not found
	// (a reader takes 404 as none), and the answer says to name repo=.
	if code, out := call(t, s, "viewer", "GET", "delivery?commit=fedcba9876543", nil); code != http.StatusNotFound || !strings.Contains(fmt.Sprint(out["message"]), "repo=") {
		t.Fatalf("an unknown commit %d %v", code, out)
	}
	for _, q := range []string{"?commit=fedcba9876543&repo=bifrost-platform", "?commit=" + pushedAt + "&repo=../x", "?commit=" + pushedAt + "&repo="} {
		if code, out := call(t, s, "viewer", "GET", "delivery"+q, nil); code != http.StatusBadRequest {
			t.Fatalf("delivery%s: %d %v", q, code, out)
		}
	}
	if code, _ := call(t, s, "", "GET", "delivery?commit="+pushedAt, nil); code != http.StatusUnauthorized {
		t.Fatalf("anonymous %d", code)
	}
}

func TestDeliveryRouteCurrentEvidenceIsServerSupplied(t *testing.T) {
	pool, _ := world(t)
	called := false
	s := server(t, pool, func(a *agentrtAPI) {
		a.ProductionDelivery = func(context.Context) deliveryview.DeliveryProduction {
			called = true
			return deliveryview.DeliveryProduction{Reason: "unsettled"}
		}
	})
	code, _ := call(t, s, "viewer", "GET", "delivery?commit=fedcba9876543&production=done", nil)
	if code != http.StatusNotFound || !called {
		t.Fatalf("trusted reader not called: status=%d called=%v", code, called)
	}
	called = false
	code, _ = call(t, s, "", "GET", "delivery?commit=fedcba9876543", nil)
	if code != http.StatusUnauthorized || called {
		t.Fatal("anonymous request reached release reader")
	}
}

// Any commit of a named repository is answered: the eight stages from its
// recorded runs and the server's reach of main and the environments; without
// the reach wired, those stages are unknown and say so.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestDeliveryRouteAnswersAnyCommitOfARepository(t *testing.T) {
	pool, _ := world(t)
	asked := strings.Repeat("c", 40)
	var got []string
	s := server(t, pool, func(a *agentrtAPI) {
		a.CommitReach = func(_ context.Context, repo, commit string) deliveryview.CommitReach {
			got = append(got, repo+"@"+commit)
			return deliveryview.CommitReach{Main: deliveryview.MainReach{Read: true, On: true},
				Placements: []deliveryview.Placement{{Deliverable: "platform-stg", Has: true, Running: asked, Run: "bifrost-deliver-platform-1"}}}
		}
	})
	code, out := call(t, s, "viewer", "GET", "delivery?repo=bifrost-platform&commit="+asked, nil)
	if code != http.StatusOK || out["schema"] != "agentrt.delivery_response/v1" || out["repo"] != "bifrost-platform" || out["commit"] != asked ||
		len(got) != 1 || got[0] != "bifrost-platform@"+asked {
		t.Fatalf("%d %v %v", code, out, got)
	}
	states := map[string]string{}
	for _, x := range out["stages"].([]any) {
		st := x.(map[string]any)
		states[st["stage"].(string)] = st["state"].(string)
	}
	if states["on_main"] != "done" || states["stg"] != "done" || states["prod_release"] != "unknown" || len(states) != 8 {
		t.Errorf("states %v", states)
	}
	unwired := server(t, pool)
	if code, out = call(t, unwired, "viewer", "GET", "delivery?repo=bifrost-platform&commit="+asked, nil); code != http.StatusOK {
		t.Fatalf("unwired %d %v", code, out)
	}
	for _, x := range out["stages"].([]any) {
		if st := x.(map[string]any); st["stage"] == "on_main" && (st["state"] != "unknown" || !strings.Contains(fmt.Sprint(st["reason"]), "not connected")) {
			t.Errorf("unwired on_main %v", st)
		}
	}
}
