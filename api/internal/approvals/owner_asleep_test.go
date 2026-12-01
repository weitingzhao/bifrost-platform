package approvals

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
)

// 2026-12-01, LAW-6.5: a card created while the Owner sleeps goes to his
// phone and wakes him; until now only the seats' instructions said not to.
// The platform now knows when he has said he is going to bed
// (lawstore.PresenceOf), so creation refuses then. A drill reaches no phone
// and is still made.
func TestNoCardIsCreatedWhileTheOwnerSleeps(t *testing.T) {
	svc, _ := lifetimeService(t)
	create := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/approvals", strings.NewReader(body))
		w := httptest.NewRecorder()
		svc.HandleCreate(w, req.WithContext(actuation.WithPrincipal(req.Context(), actuation.Principal{Role: actuation.RoleOperator})))
		return w
	}
	since := time.Date(2026, 12, 1, 6, 10, 0, 0, time.UTC)
	svc.OwnerAsleep = func(context.Context) (bool, time.Time) { return true, since }
	w := create(`{"action":"ib_maintenance","reason":"backup","owner_class":"H3"}`)
	if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "2026-12-01T06:10:00Z") {
		t.Fatalf("create while asleep = %d %s, want 409 naming since", w.Code, w.Body.String())
	}
	if w := create(`{"action":"ib_maintenance","reason":"backup","drill":true}`); w.Code != http.StatusCreated {
		t.Fatalf("drill while asleep = %d %s, want 201", w.Code, w.Body.String())
	}
	// Positive control for the refusal above: the same card once he is awake.
	svc.OwnerAsleep = func(context.Context) (bool, time.Time) { return false, time.Time{} }
	if w := create(`{"action":"ib_maintenance","reason":"backup","owner_class":"H3"}`); w.Code != http.StatusCreated {
		t.Fatalf("create while awake = %d %s, want 201", w.Code, w.Body.String())
	}
	// A reader that does not answer within its deadline counts as awake.
	svc.OwnerAsleep = func(ctx context.Context) (bool, time.Time) { <-ctx.Done(); return false, time.Time{} }
	if w := create(`{"action":"ib_maintenance","reason":"backup","owner_class":"H3","work_id":"TD-1"}`); w.Code != http.StatusCreated {
		t.Fatalf("create with a slow reader = %d %s, want 201", w.Code, w.Body.String())
	}
}
