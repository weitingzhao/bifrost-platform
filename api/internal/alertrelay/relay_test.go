package alertrelay

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
)

type fakeNtfy struct {
	mu   sync.Mutex
	got  []Message
	fail bool
	code int // answer this status instead of publishing, when set
}

func (f *fakeNtfy) server(t *testing.T) *httptest.Server {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/topic-x" {
			t.Errorf("published to %s", r.URL.Path)
		}
		body, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		defer f.mu.Unlock()
		if f.fail {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		if f.code != 0 {
			w.WriteHeader(f.code)
			return
		}
		p := 0
		if v := r.Header.Get("Priority"); v != "" {
			p = int(v[0] - '0')
		}
		f.got = append(f.got, Message{
			Title: r.Header.Get("Title"), Body: string(body), Priority: p, ClickURL: r.Header.Get("Click"),
		})
	}))
	t.Cleanup(s.Close)
	return s
}

func (f *fakeNtfy) messages() []Message {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]Message(nil), f.got...)
}

func setup(t *testing.T) (*Relay, *fakeNtfy, http.Handler, *time.Time) {
	t.Helper()
	f := &fakeNtfy{}
	srv := f.server(t)
	now := time.Date(2026, 10, 7, 3, 0, 0, 0, time.UTC)
	r := New(Config{Enabled: true, NtfyURL: srv.URL, Topic: "topic-x", Token: "tok", HeartbeatMax: 15 * time.Minute, RepeatEvery: time.Hour})
	r.now = func() time.Time { return now }
	r.started = now
	router := chi.NewRouter()
	r.Mount(router)
	return r, f, router, &now
}

func post(h http.Handler, path, token, body string) int {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	h.ServeHTTP(rec, req)
	return rec.Code
}

const twoAlerts = `{"status":"firing","alerts":[
 {"status":"firing","fingerprint":"aa","labels":{"alertname":"BifrostLogicalBackupMissing","severity":"critical","namespace":"data"},
  "annotations":{"summary":"No logical backup in 26h"},"startsAt":"2026-10-06T22:03:00Z"},
 {"status":"firing","fingerprint":"bb","labels":{"alertname":"BifrostMinIONasDown","severity":"warning"},"annotations":{}}]}`

func TestAlertsNeedTheRelayToken(t *testing.T) {
	_, f, h, _ := setup(t)
	for _, tok := range []string{"", "wrong"} {
		if code := post(h, "/alerts/alertmanager", tok, twoAlerts); code != http.StatusUnauthorized {
			t.Fatalf("token %q: %d, want 401", tok, code)
		}
		if code := post(h, "/alerts/heartbeat", tok, `{}`); code != http.StatusUnauthorized {
			t.Fatalf("heartbeat token %q: %d, want 401", tok, code)
		}
	}
	if n := len(f.messages()); n != 0 {
		t.Fatalf("%d messages published without a token", n)
	}
}

func TestEachAlertIsPublishedOnceWithItsPriority(t *testing.T) {
	_, f, h, _ := setup(t)
	if code := post(h, "/alerts/alertmanager", "tok", twoAlerts); code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	// the same alert reaching the relay through a second route is not sent again
	if code := post(h, "/alerts/alertmanager", "tok", twoAlerts); code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	got := f.messages()
	if len(got) != 2 {
		t.Fatalf("published %d, want 2: %+v", len(got), got)
	}
	if got[0].Title != "CRITICAL BifrostLogicalBackupMissing · data" || got[0].Priority != 5 ||
		!strings.Contains(got[0].Body, "No logical backup in 26h") || !strings.Contains(got[0].Body, "since 2026-10-06 22:03Z") {
		t.Fatalf("firing message: %+v", got[0])
	}
	if got[1].Title != "WARNING BifrostMinIONasDown" || got[1].Priority != 4 {
		t.Fatalf("second message: %+v", got[1])
	}
}

// 2026-12-03: of the pushes that day, resolved notices and the alerts saying
// alerts were not getting through (raised by the relay's own failures) asked
// for no hand; they are counted and left to the Console.
func TestResolvedAndSelfLoopAlertsAreNotPaged(t *testing.T) {
	r, f, h, _ := setup(t)
	body := `{"status":"firing","alerts":[
 {"status":"resolved","fingerprint":"r1","labels":{"alertname":"BifrostClusterNodeDown","severity":"critical"},"annotations":{}},
 {"status":"firing","fingerprint":"s1","labels":{"alertname":"BifrostAlertmanagerWebhookFailing","severity":"critical"},"annotations":{}},
 {"status":"firing","fingerprint":"s2","labels":{"alertname":"AlertmanagerClusterFailedToSendAlerts","severity":"critical","namespace":"monitoring"},"annotations":{}},
 {"status":"firing","fingerprint":"c1","labels":{"alertname":"BifrostRedisDown","severity":"critical"},"annotations":{}}]}`
	if code := post(h, "/alerts/alertmanager", "tok", body); code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	got := f.messages()
	if len(got) != 1 || got[0].Title != "CRITICAL BifrostRedisDown" {
		t.Fatalf("published %+v, want only the firing BifrostRedisDown", got)
	}
	if r.notPaged != 3 {
		t.Fatalf("not_paged %d, want 3", r.notPaged)
	}
}

// 2026-12-03: the relay answered 502 on a failed publish, so Alertmanager
// resent the whole batch again and again during an ntfy outage (1,671 tries
// in two hours, which also fired the "webhook failing" alerts). A failed
// alert is now queued in the relay and retried with backoff; the batch gets 200.
func TestNtfyFailureIsQueuedAndRetriedWithBackoff(t *testing.T) {
	r, f, h, now := setup(t)
	f.fail = true
	if code := post(h, "/alerts/alertmanager", "tok", twoAlerts); code != http.StatusOK {
		t.Fatalf("status %d, want 200: Alertmanager must not resend the batch", code)
	}
	if len(r.outbox) != 2 {
		t.Fatalf("queued %d, want 2", len(r.outbox))
	}
	// due after a minute; still down: one try ends the pass, the wait doubles
	*now = now.Add(retryFirst)
	r.Retry(context.Background())
	for _, q := range r.outbox {
		if q.wait != 2*retryFirst {
			t.Fatalf("wait %s, want %s", q.wait, 2*retryFirst)
		}
	}
	// back up: the next due pass sends both, once
	f.fail = false
	*now = now.Add(2 * retryFirst)
	r.Retry(context.Background())
	r.Retry(context.Background())
	if got := len(f.messages()); got != 2 || len(r.outbox) != 0 {
		t.Fatalf("sent %d, outbox %d; want 2 and 0", got, len(r.outbox))
	}
	// the alerts are not sent again when Alertmanager repeats them
	if code := post(h, "/alerts/alertmanager", "tok", twoAlerts); code != http.StatusOK || len(f.messages()) != 2 {
		t.Fatalf("repeat published again: %d messages", len(f.messages()))
	}
}

// Positive control for the backoff test: a message waiting longer than
// retryGiveUp is dropped and counted, so the outbox cannot grow forever.
func TestQueuedMessagesAreDroppedAfterGiveUp(t *testing.T) {
	r, f, h, now := setup(t)
	f.fail = true
	post(h, "/alerts/alertmanager", "tok", twoAlerts)
	*now = now.Add(retryGiveUp)
	r.Retry(context.Background())
	if len(r.outbox) != 0 || r.dropped != 2 {
		t.Fatalf("outbox %d dropped %d, want 0 and 2", len(r.outbox), r.dropped)
	}
}

func TestMissingHeartbeatPagesThenRepeatsThenResolves(t *testing.T) {
	r, f, h, now := setup(t)
	ctx := context.Background()
	step := func(d time.Duration) { *now = now.Add(d); r.Check(ctx) }

	step(10 * time.Minute) // inside HeartbeatMax since start
	if len(f.messages()) != 0 {
		t.Fatal("paged before HeartbeatMax")
	}
	if post(h, "/alerts/heartbeat", "tok", `{}`) != http.StatusOK {
		t.Fatal("heartbeat refused")
	}
	step(14 * time.Minute)
	if len(f.messages()) != 0 {
		t.Fatal("paged while heartbeats arrive")
	}
	step(2 * time.Minute) // 16 min since the beat
	if got := f.messages(); len(got) != 1 || got[0].Priority != 5 || !strings.Contains(got[0].Title, "heartbeat missing") {
		t.Fatalf("want one urgent page, got %+v", got)
	}
	step(30 * time.Minute)
	if len(f.messages()) != 1 {
		t.Fatal("re-paged before RepeatEvery")
	}
	step(31 * time.Minute)
	if len(f.messages()) != 2 {
		t.Fatal("no repeat page after RepeatEvery")
	}
	if post(h, "/alerts/heartbeat", "tok", `{}`) != http.StatusOK {
		t.Fatal("heartbeat refused")
	}
	got := f.messages()
	if len(got) != 3 || !strings.HasPrefix(got[2].Title, "RESOLVED") {
		t.Fatalf("want a resolved message when the heartbeat returns, got %+v", got)
	}
	step(time.Minute)
	if len(f.messages()) != 3 {
		t.Fatal("paged right after the heartbeat came back")
	}
}

func TestNoHeartbeatSinceStartAlsoPages(t *testing.T) {
	r, f, _, now := setup(t)
	*now = now.Add(16 * time.Minute)
	r.Check(context.Background())
	if got := f.messages(); len(got) != 1 || !strings.Contains(got[0].Body, "never since the relay started") {
		t.Fatalf("a relay that never heard Alertmanager must page: %+v", got)
	}
}

func TestConfigProblem(t *testing.T) {
	if p := (Config{Enabled: true, Token: "x"}).Problem(); p == "" {
		t.Fatal("missing topic not reported")
	}
	if p := (Config{Enabled: true, Topic: "x"}).Problem(); p == "" {
		t.Fatal("missing token not reported")
	}
}

const notifyBody = `{"title":"Approval needed","message":"sess requested gitops","click_url":"http://ops.bifrost.lan/#approvals?id=ap-1","priority":4}`

func TestNotifyRejectsABadToken(t *testing.T) {
	_, f, h, _ := setup(t)
	for _, tok := range []string{"", "wrong"} {
		if code := post(h, "/alerts/notify", tok, notifyBody); code != http.StatusUnauthorized {
			t.Fatalf("token %q: %d, want 401", tok, code)
		}
	}
	if n := len(f.messages()); n != 0 {
		t.Fatalf("%d messages published without a token", n)
	}
}

func TestNotifyNtfyFailureIs502(t *testing.T) {
	_, f, h, _ := setup(t)
	f.fail = true
	if code := post(h, "/alerts/notify", "tok", notifyBody); code != http.StatusBadGateway {
		t.Fatalf("status %d, want 502", code)
	}
	if n := len(f.messages()); n != 0 {
		t.Fatalf("failed ntfy still recorded %d messages", n)
	}
}

func postBody(h http.Handler, path, token, body string) (int, string) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	h.ServeHTTP(rec, req)
	return rec.Code, rec.Body.String()
}

func notifyDeliveries(t *testing.T, raw string) []Delivery {
	t.Helper()
	var out struct {
		Deliveries []Delivery `json:"deliveries"`
	}
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		t.Fatalf("decode %s: %v", raw, err)
	}
	return out.Deliveries
}

func TestNotifyAnswersOneDeliveryPerTarget(t *testing.T) {
	_, _, h, _ := setup(t)
	code, raw := postBody(h, "/alerts/notify", "tok", notifyBody)
	ds := notifyDeliveries(t, raw)
	if code != http.StatusOK || !strings.Contains(raw, `"status":"sent"`) || len(ds) != 1 {
		t.Fatalf("status %d %s", code, raw)
	}
	d := ds[0]
	if d.Channel != "ntfy" || d.Result != DeliveryAccepted || d.Error != "" || !strings.HasPrefix(d.Target, "ntfy:") || len(d.Target) != len("ntfy:")+12 {
		t.Fatalf("delivery %+v", d)
	}
	if strings.Contains(raw, "topic-x") {
		t.Fatalf("the topic leaked into the answer: %s", raw)
	}
}

func TestNotifyFailureNamesTheReasonWithoutTheTopic(t *testing.T) {
	_, f, h, _ := setup(t)
	f.fail = true
	code, raw := postBody(h, "/alerts/notify", "tok", notifyBody)
	ds := notifyDeliveries(t, raw)
	if code != http.StatusBadGateway || len(ds) != 1 || ds[0].Result != DeliveryFailed || !strings.Contains(ds[0].Error, "status 500") {
		t.Fatalf("status %d %s", code, raw)
	}

	// A transport error quotes the URL; the topic must not come back.
	dead := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	dead.Close()
	r := New(Config{Enabled: true, NtfyURL: dead.URL, Topic: "secret-topic-123", Token: "tok"})
	router := chi.NewRouter()
	r.Mount(router)
	code, raw = postBody(router, "/alerts/notify", "tok", notifyBody)
	ds = notifyDeliveries(t, raw)
	if code != http.StatusBadGateway || len(ds) != 1 || ds[0].Result != DeliveryFailed || ds[0].Error == "" {
		t.Fatalf("status %d %s", code, raw)
	}
	if strings.Contains(raw, "secret-topic-123") {
		t.Fatalf("the topic leaked into the answer: %s", raw)
	}
	status := httptest.NewRecorder()
	router.ServeHTTP(status, httptest.NewRequest(http.MethodGet, "/alerts/relay", nil))
	if strings.Contains(status.Body.String(), "secret-topic-123") {
		t.Fatalf("the topic leaked into the status: %s", status.Body.String())
	}
}

func TestNotifySetsTheClickHeader(t *testing.T) {
	_, f, h, _ := setup(t)
	if code := post(h, "/alerts/notify", "tok", notifyBody); code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	got := f.messages()
	const click = "http://ops.bifrost.lan/#approvals?id=ap-1"
	if len(got) != 1 || got[0].ClickURL != click || got[0].Title != "Approval needed" || got[0].Priority != 4 ||
		!strings.Contains(got[0].Body, "sess requested gitops") {
		t.Fatalf("published %+v", got)
	}
}

// 2026-12-03: an alert storm spent public ntfy.sh's 250 messages a day for the
// relay's IP by 08:58 CT, and approval cards stopped reaching the phone until
// the quota reset. Alerts now leave Reserve messages for cards.
func TestAlertsAreHeldAtTheReserveAndCardsStillGo(t *testing.T) {
	r, f, h, now := setup(t)
	r.cfg.Reserve = 2
	left, reads := 3, 0
	r.quota = func(context.Context) (int, bool) { reads++; return left, true }

	// One message above the reserve: the first alert goes, the second is held,
	// and the batch is answered 200 so Alertmanager does not retry it.
	if code := post(h, "/alerts/alertmanager", "tok", twoAlerts); code != http.StatusOK {
		t.Fatalf("code %d", code)
	}
	if got := len(f.messages()); got != 1 {
		t.Fatalf("published %d alerts, want 1 (the second must be held)", got)
	}
	if r.held != 1 || reads != 1 {
		t.Fatalf("held=%d reads=%d, want 1 and 1 (the cached quota counts the sent one)", r.held, reads)
	}
	// A card is never held.
	if code := post(h, "/alerts/notify", "tok", notifyBody); code != http.StatusOK {
		t.Fatalf("notify code %d", code)
	}
	if got := len(f.messages()); got != 2 {
		t.Fatalf("messages %d, want the card published", got)
	}
	// After the quota resets the next batch goes again.
	left = 250
	*now = now.Add(2 * quotaTTL)
	r.seen = map[string]time.Time{}
	if code := post(h, "/alerts/alertmanager", "tok", twoAlerts); code != http.StatusOK {
		t.Fatalf("code %d", code)
	}
	if got := len(f.messages()); got != 4 {
		t.Fatalf("messages %d, want both alerts after the reset", got)
	}
}

// Positive control for the test above: when the quota cannot be read the
// relay behaves as before and holds nothing.
func TestAnUnknownQuotaHoldsNothing(t *testing.T) {
	r, f, h, _ := setup(t)
	r.cfg.Reserve = 50
	r.quota = func(context.Context) (int, bool) { return 0, false }
	if code := post(h, "/alerts/alertmanager", "tok", twoAlerts); code != http.StatusOK {
		t.Fatalf("code %d", code)
	}
	if got := len(f.messages()); got != 2 || r.held != 0 {
		t.Fatalf("published %d held %d, want 2 and 0", got, r.held)
	}
}

func TestNtfyQuotaReadsTheAccountAnswer(t *testing.T) {
	for _, c := range []struct {
		name, body string
		status     int
		left       int
		ok         bool
	}{
		{"anonymous answer", `{"role":"anonymous","stats":{"messages":251,"messages_remaining":0}}`, 200, 0, true},
		{"room left", `{"stats":{"messages_remaining":120}}`, 200, 120, true},
		{"no stats", `{"role":"anonymous"}`, 200, 0, false},
		{"not served", `not found`, 404, 0, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
				if req.URL.Path != "/v1/account" || req.Method != http.MethodGet {
					t.Errorf("%s %s", req.Method, req.URL.Path)
				}
				w.WriteHeader(c.status)
				_, _ = io.WriteString(w, c.body)
			}))
			defer s.Close()
			r := New(Config{NtfyURL: s.URL, Topic: "topic-x"})
			left, ok := r.ntfyQuota(context.Background())
			if left != c.left || ok != c.ok {
				t.Fatalf("got %d %v, want %d %v", left, ok, c.left, c.ok)
			}
		})
	}
}

func TestReserveComesFromTheEnvironment(t *testing.T) {
	t.Setenv("ALERT_RELAY_NTFY_RESERVE", "")
	if c := ConfigFromEnv(); c.Reserve != 50 {
		t.Fatalf("default reserve %d", c.Reserve)
	}
	t.Setenv("ALERT_RELAY_NTFY_RESERVE", "0")
	if c := ConfigFromEnv(); c.Reserve != 0 {
		t.Fatalf("reserve %d, want 0 (off)", c.Reserve)
	}
}

// 2026-12-03: ntfy.sh answered 429 for hours while the relay kept posting. A
// 429 now counts as a spent quota: the next alert is held, and approval
// cards (/alerts/notify) are never held.
func TestA429HoldsTheNextAlerts(t *testing.T) {
	r, f, h, _ := setup(t)
	r.cfg.Reserve = 50
	r.quota = func(context.Context) (int, bool) { return 0, false }
	f.code = http.StatusTooManyRequests
	post(h, "/alerts/alertmanager", "tok", `{"alerts":[{"status":"firing","fingerprint":"x1","labels":{"alertname":"A","severity":"critical"}}]}`)
	f.code = 0
	post(h, "/alerts/alertmanager", "tok", `{"alerts":[{"status":"firing","fingerprint":"x2","labels":{"alertname":"B","severity":"critical"}}]}`)
	if r.held != 1 || len(f.messages()) != 0 {
		t.Fatalf("held %d published %d, want 1 and 0", r.held, len(f.messages()))
	}
	if code := post(h, "/alerts/notify", "tok", notifyBody); code != http.StatusOK || len(f.messages()) != 1 {
		t.Fatalf("a card after a 429: code %d, %d messages", code, len(f.messages()))
	}
}
