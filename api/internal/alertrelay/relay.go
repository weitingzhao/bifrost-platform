// Package alertrelay pages the Owner through ntfy from outside the cluster.
//
// Until 2026-10-07 Alertmanager's only receiver was a webhook into STG
// platform-api's in-memory audit log, so a failed backup or a stalled WAL
// archive was "delivered" and nobody was told (TD-209). The relay runs in the
// operator plane on a Mac mini, which shares fate with neither the cluster nor
// the platform:
//
//   - POST /alerts/alertmanager takes Alertmanager's webhook body and publishes
//     one ntfy message per firing alert. A resolved alert, and the alerts that
//     only say this path is failing (notPaged), are counted, not pushed: a
//     push should ask for a hand. A failed publish is queued here and retried
//     with backoff, and the batch is answered 200, so Alertmanager does not
//     resend the whole batch on every failure (on 2026-12-03 that turned one
//     ntfy outage into 1,671 attempts in two hours). When the push
//     service says no more than Reserve messages are left in its quota, the
//     alerts are held (counted, answered 200 so Alertmanager does not retry
//     the batch) and the rest is kept for approval cards and the dead-man
//     page: public ntfy.sh allows 250 messages a day per IP, and one alert
//     storm used all of them on 2026-12-03 so no card reached the phone;
//   - POST /alerts/heartbeat takes the always-firing Watchdog alert. When none
//     arrives for HeartbeatMax, the relay pages that Alertmanager (or the path
//     to it) is down: a dead-man's switch, since a dead Alertmanager sends
//     nothing at all.
//   - POST /alerts/notify takes {title, message, click_url, priority} and
//     publishes one ntfy message. click_url is sent as the Click header so a
//     phone tap opens the Console approval. Same bearer as the other posts.
//     The answer carries one delivery per target ({channel, target, result,
//     error}) so the platform can store it on the approval; target is a hash,
//     never the topic.
//
// It is cluster-free (no client-go) like the rest of the operator plane.
package alertrelay

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
	"github.com/weitingzhao/bifrost-platform/api/internal/webpush"
)

// Config comes from the plane's environment; the relay is off unless Enabled.
type Config struct {
	Enabled      bool
	NtfyURL      string // e.g. https://ntfy.sh
	Topic        string // the topic is the read credential: never commit it
	Token        string // bearer token Alertmanager sends
	HeartbeatMax time.Duration
	RepeatEvery  time.Duration // re-page while the heartbeat stays missing
	// Reserve is how many messages of the push service's quota alerts leave
	// for /alerts/notify and the dead-man page. 0 never holds an alert.
	Reserve int
	// WebPushFile holds the Console web push key pair and subscriptions;
	// empty turns web push off. WebPushSubject is the VAPID contact.
	WebPushFile    string
	WebPushSubject string
}

// ConfigFromEnv reads ALERT_RELAY (on|off), NTFY_URL, NTFY_TOPIC,
// ALERT_RELAY_TOKEN, ALERT_RELAY_HEARTBEAT_MAX (Go duration, default 15m),
// ALERT_RELAY_NTFY_RESERVE (messages, default 50), ALERT_RELAY_WEBPUSH_FILE
// (deploy_mac_mini.sh sets it; unset or "off" turns web push off) and
// ALERT_RELAY_WEBPUSH_SUBJECT (default https://ops.bifrost.lan).
func ConfigFromEnv() Config {
	c := Config{
		Enabled:      strings.EqualFold(strings.TrimSpace(os.Getenv("ALERT_RELAY")), "on"),
		NtfyURL:      strings.TrimRight(strings.TrimSpace(os.Getenv("NTFY_URL")), "/"),
		Topic:        strings.TrimSpace(os.Getenv("NTFY_TOPIC")),
		Token:        strings.TrimSpace(os.Getenv("ALERT_RELAY_TOKEN")),
		HeartbeatMax: 15 * time.Minute,
		RepeatEvery:  time.Hour,
		Reserve:      50,
	}
	if c.NtfyURL == "" {
		c.NtfyURL = "https://ntfy.sh"
	}
	if d, err := time.ParseDuration(strings.TrimSpace(os.Getenv("ALERT_RELAY_HEARTBEAT_MAX"))); err == nil && d > 0 {
		c.HeartbeatMax = d
	}
	if n, err := strconv.Atoi(strings.TrimSpace(os.Getenv("ALERT_RELAY_NTFY_RESERVE"))); err == nil && n >= 0 {
		c.Reserve = n
	}
	if f := strings.TrimSpace(os.Getenv("ALERT_RELAY_WEBPUSH_FILE")); !strings.EqualFold(f, "off") {
		c.WebPushFile = f
	}
	c.WebPushSubject = strings.TrimSpace(os.Getenv("ALERT_RELAY_WEBPUSH_SUBJECT"))
	if c.WebPushSubject == "" {
		c.WebPushSubject = "https://ops.bifrost.lan"
	}
	return c
}

// Problem says why an enabled relay cannot work, or "" when it can.
func (c Config) Problem() string {
	switch {
	case c.Topic == "":
		return "NTFY_TOPIC is not set"
	case c.Token == "":
		return "ALERT_RELAY_TOKEN is not set"
	}
	return ""
}

// Message is one ntfy publication.
type Message struct {
	Title    string
	Body     string
	Priority int // 1..5
	Tags     []string
	ClickURL string // ntfy Click header; empty means no header
}

// Delivery is the outcome of one publication to one target, as returned by
// POST /alerts/notify.
type Delivery struct {
	Channel string `json:"channel"`
	// Target names the destination without revealing it: ntfy:<hash>.
	Target string `json:"target"`
	// Result is accepted (the push service took it) or failed.
	Result string `json:"result"`
	Error  string `json:"error,omitempty"`
}

const (
	DeliveryAccepted = "accepted"
	DeliveryFailed   = "failed"
)

// Relay receives alerts and publishes them.
type Relay struct {
	cfg    Config
	client *http.Client
	now    func() time.Time
	// target is the ntfy destination as a hash (the topic is a credential).
	target string

	mu          sync.Mutex
	started     time.Time
	lastBeat    time.Time
	missingFrom time.Time // zero while the heartbeat is healthy
	lastPage    time.Time
	sent        int
	held        int
	notPaged    int
	dropped     int
	outbox      map[string]*queued // fingerprint|status -> waiting retry
	lastErr     string
	seen        map[string]time.Time // fingerprint|status -> sent at

	// quota reads how many messages the push service still accepts; ok is
	// false when it cannot tell, and then no alert is held.
	quota      func(ctx context.Context) (remaining int, ok bool)
	quotaAt    time.Time
	quotaLeft  int
	quotaKnown bool

	// push is the Console web push channel; nil when off or not opened.
	push     *webpush.Pusher
	pushSent int
	pushErr  string
}

func New(cfg Config) *Relay {
	r := &Relay{cfg: cfg, client: &http.Client{Timeout: 10 * time.Second}, now: time.Now, seen: map[string]time.Time{}, outbox: map[string]*queued{}}
	r.quota = r.ntfyQuota
	r.started = r.now()
	sum := sha256.Sum256([]byte(cfg.NtfyURL + "/" + cfg.Topic))
	r.target = "ntfy:" + hex.EncodeToString(sum[:])[:12]
	if cfg.WebPushFile != "" {
		p, err := webpush.Open(cfg.WebPushFile, cfg.WebPushSubject)
		if err != nil {
			slog.Error("alert relay web push off", "err", err)
		} else {
			r.push = p
		}
	}
	return r
}

// Mount registers the relay's routes on an /api/v1 router.
func (r *Relay) Mount(rt chi.Router) {
	rt.Get("/alerts/relay", r.handleStatus)
	rt.Post("/alerts/alertmanager", r.authed(r.handleAlerts))
	rt.Post("/alerts/heartbeat", r.authed(r.handleHeartbeat))
	rt.Post("/alerts/notify", r.authed(r.handleNotify))
	rt.Get("/alerts/webpush", r.authed(r.handleWebPush))
	rt.Post("/alerts/webpush/subscriptions", r.authed(r.handleSubscribe))
	rt.Delete("/alerts/webpush/subscriptions", r.authed(r.handleUnsubscribe))
	rt.Post("/alerts/webpush/test", r.authed(r.handleWebPushTest))
}

// not-a-wall: authenticates the relay's caller; what an alert may do is decided elsewhere
func (r *Relay) authed(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		got := strings.TrimSpace(strings.TrimPrefix(req.Header.Get("Authorization"), "Bearer "))
		if r.cfg.Token == "" || subtle.ConstantTimeCompare([]byte(got), []byte(r.cfg.Token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "relay token required"})
			return
		}
		next(w, req)
	}
}

// webhook is the part of Alertmanager's webhook body (version 4) the relay reads.
type webhook struct {
	Status string `json:"status"`
	Alerts []struct {
		Status      string            `json:"status"`
		Labels      map[string]string `json:"labels"`
		Annotations map[string]string `json:"annotations"`
		StartsAt    time.Time         `json:"startsAt"`
		Fingerprint string            `json:"fingerprint"`
	} `json:"alerts"`
}

const dedupeWindow = 30 * time.Minute

func (r *Relay) handleAlerts(w http.ResponseWriter, req *http.Request) {
	var body webhook
	if err := json.NewDecoder(io.LimitReader(req.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "alertmanager body: " + err.Error()})
		return
	}
	published, held, skipped, queuedN := 0, 0, 0, 0
	for _, a := range body.Alerts {
		if notPaged(a.Status, a.Labels["alertname"]) {
			skipped++
			continue
		}
		// Two routes (critical, backup) can both carry one alert: send it once.
		key := a.Fingerprint + "|" + a.Status
		if a.Fingerprint != "" && r.recentlySent(key) {
			continue
		}
		m := FormatAlert(a.Status, a.Labels, a.Annotations, a.StartsAt)
		if err := r.publishAlert(req.Context(), m); err != nil {
			if errors.Is(err, errHeld) {
				held++
				continue
			}
			r.enqueue(key, m)
			queuedN++
			continue
		}
		published++
		if a.Fingerprint != "" {
			r.markSent(key)
		}
	}
	r.mu.Lock()
	r.notPaged += skipped
	r.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"published": published, "held": held, "not_paged": skipped, "queued": queuedN})
}

// selfLoop are the alerts that only say alerts are not getting through. They
// are raised when this relay or the push service fails, so paging them goes
// down the same failing path and adds to the storm; the Console shows them.
var selfLoop = map[string]bool{
	"AlertmanagerClusterFailedToSendAlerts": true,
	"AlertmanagerFailedToSendAlerts":        true,
	"BifrostAlertmanagerWebhookFailing":     true,
}

// notPaged reports whether an alert is kept off the phone: a resolved alert
// asks for no hand, and a self-loop alert cannot be delivered by the path it
// reports on.
func notPaged(status, alertname string) bool {
	return status == "resolved" || selfLoop[alertname]
}

// queued is a message whose publish failed, waiting for its next try.
type queued struct {
	msg   Message
	first time.Time
	next  time.Time
	wait  time.Duration
}

const (
	retryFirst  = time.Minute
	retryMax    = 30 * time.Minute
	retryGiveUp = 6 * time.Hour
	outboxMax   = 100
)

// enqueue keeps m for retry under key; a newer message for the same key
// replaces the older one. A full outbox drops the new message.
func (r *Relay) enqueue(key string, m Message) {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	if q, ok := r.outbox[key]; ok {
		q.msg = m
		return
	}
	if len(r.outbox) >= outboxMax {
		r.dropped++
		return
	}
	r.outbox[key] = &queued{msg: m, first: now, next: now.Add(retryFirst), wait: retryFirst}
}

// Retry publishes the queued messages that are due. The first failure ends
// the pass and pushes every due message back: while the push service is down
// one try per pass is enough to tell. A message older than retryGiveUp is
// dropped and counted.
func (r *Relay) Retry(ctx context.Context) {
	r.mu.Lock()
	now := r.now()
	var due []string
	for k, q := range r.outbox {
		if now.Sub(q.first) >= retryGiveUp {
			delete(r.outbox, k)
			r.dropped++
			continue
		}
		if !q.next.After(now) {
			due = append(due, k)
		}
	}
	sort.Strings(due)
	r.mu.Unlock()
	for i, k := range due {
		r.mu.Lock()
		q, ok := r.outbox[k]
		var m Message
		if ok {
			m = q.msg
		}
		r.mu.Unlock()
		if !ok {
			continue
		}
		if err := r.publishAlert(ctx, m); err != nil {
			if errors.Is(err, errHeld) {
				// the reserve is kept for cards: the rest waits for the quota
				return
			}
			r.mu.Lock()
			for _, rest := range due[i:] {
				if q, ok := r.outbox[rest]; ok {
					q.wait *= 2
					if q.wait > retryMax {
						q.wait = retryMax
					}
					q.next = now.Add(q.wait)
				}
			}
			r.mu.Unlock()
			return
		}
		r.mu.Lock()
		delete(r.outbox, k)
		r.mu.Unlock()
		r.markSent(k)
	}
}

// quotaTTL is how long one read of the push service's quota is trusted.
const quotaTTL = time.Minute

// errHeld is publishAlert's answer for an alert kept off ntfy to leave the
// reserve for cards and the dead-man page.
var errHeld = errors.New("held for the ntfy reserve")

// publishAlert sends one alert. At the reserve it goes by web push alone
// (when a device is subscribed) or is held, so neither a fresh alert nor a
// queued retry spends the quota kept for cards.
func (r *Relay) publishAlert(ctx context.Context, m Message) error {
	if r.atReserve(ctx) {
		if r.push != nil && r.push.Count() > 0 {
			if d, ok := r.sendPush(ctx, m); ok {
				return nil
			} else if d.Error != "" {
				slog.Warn("alert relay held: web push failed at the ntfy reserve", "title", m.Title)
			}
		}
		r.mu.Lock()
		r.held++
		r.mu.Unlock()
		return errHeld
	}
	if err := r.publish(ctx, m); err != nil {
		return err
	}
	r.spendQuota()
	return nil
}

// atReserve reports whether the ntfy quota left is at or under the reserve.
// Unknown quota is not at the reserve.
func (r *Relay) atReserve(ctx context.Context) bool {
	if r.cfg.Reserve <= 0 {
		return false
	}
	r.mu.Lock()
	fresh := r.quotaKnown && r.now().Sub(r.quotaAt) < quotaTTL
	r.mu.Unlock()
	if !fresh {
		left, ok := r.quota(ctx)
		r.mu.Lock()
		r.quotaAt, r.quotaLeft, r.quotaKnown = r.now(), left, ok
		r.mu.Unlock()
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.quotaKnown && r.quotaLeft <= r.cfg.Reserve
}

// spendQuota lowers the cached remaining quota by the message just sent, so a
// burst inside one quotaTTL cannot run past the reserve.
func (r *Relay) spendQuota() {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.quotaKnown && r.quotaLeft > 0 {
		r.quotaLeft--
	}
}

// ntfyQuota reads GET <ntfy>/v1/account: for an anonymous publisher ntfy
// answers the quota of the caller's IP. Any failure means "cannot tell".
func (r *Relay) ntfyQuota(ctx context.Context) (int, bool) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, r.cfg.NtfyURL+"/v1/account", nil)
	if err != nil {
		return 0, false
	}
	resp, err := r.client.Do(req)
	if err != nil {
		return 0, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, false
	}
	var acct struct {
		Stats *struct {
			MessagesRemaining *int `json:"messages_remaining"`
		} `json:"stats"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&acct); err != nil || acct.Stats == nil || acct.Stats.MessagesRemaining == nil {
		return 0, false
	}
	return *acct.Stats.MessagesRemaining, true
}

// FormatAlert turns one Alertmanager alert into an ntfy message.
func FormatAlert(status string, labels, annotations map[string]string, startsAt time.Time) Message {
	name := labels["alertname"]
	sev := labels["severity"]
	title := name
	if ns := labels["namespace"]; ns != "" {
		title += " · " + ns
	}
	var b strings.Builder
	if s := annotations["summary"]; s != "" {
		b.WriteString(s)
	}
	if d := annotations["description"]; d != "" {
		if b.Len() > 0 {
			b.WriteString("\n")
		}
		b.WriteString(d)
	}
	keys := make([]string, 0, len(labels))
	for k := range labels {
		if k != "alertname" && k != "severity" && k != "namespace" && k != "prometheus" {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	if len(keys) > 0 {
		parts := make([]string, 0, len(keys))
		for _, k := range keys {
			parts = append(parts, k+"="+labels[k])
		}
		b.WriteString("\n" + strings.Join(parts, " "))
	}
	if !startsAt.IsZero() {
		b.WriteString("\nsince " + startsAt.UTC().Format("2006-01-02 15:04Z"))
	}
	m := Message{Title: title, Body: b.String()}
	if status == "resolved" {
		m.Title = "RESOLVED " + title
		m.Priority = 2
		m.Tags = []string{"white_check_mark"}
		return m
	}
	switch sev {
	case "critical":
		m.Priority = 5
		m.Tags = []string{"rotating_light"}
	case "warning":
		m.Priority = 4
		m.Tags = []string{"warning"}
	default:
		m.Priority = 3
	}
	if sev != "" {
		m.Title = strings.ToUpper(sev) + " " + m.Title
	}
	return m
}

func (r *Relay) recentlySent(key string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	at, ok := r.seen[key]
	return ok && r.now().Sub(at) < dedupeWindow
}

func (r *Relay) markSent(key string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	for k, at := range r.seen {
		if now.Sub(at) >= dedupeWindow {
			delete(r.seen, k)
		}
	}
	r.seen[key] = now
}

// notifyRequest is the body of POST /alerts/notify.
type notifyRequest struct {
	Title    string `json:"title"`
	Message  string `json:"message"`
	ClickURL string `json:"click_url"`
	Priority int    `json:"priority"`
}

func (r *Relay) handleNotify(w http.ResponseWriter, req *http.Request) {
	var body notifyRequest
	if err := json.NewDecoder(io.LimitReader(req.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "notify body: " + err.Error()})
		return
	}
	title := strings.TrimSpace(body.Title)
	message := strings.TrimSpace(body.Message)
	if title == "" || message == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "title and message are required"})
		return
	}
	priority := body.Priority
	if priority == 0 {
		priority = 3
	}
	if priority < 1 || priority > 5 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "priority must be 1..5"})
		return
	}
	ds, err := r.deliver(req.Context(), Message{
		Title:    title,
		Body:     message,
		Priority: priority,
		ClickURL: strings.TrimSpace(body.ClickURL),
	})
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error(), "deliveries": ds})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "sent", "deliveries": ds})
}

func (r *Relay) handleHeartbeat(w http.ResponseWriter, req *http.Request) {
	_, _ = io.Copy(io.Discard, io.LimitReader(req.Body, 1<<20))
	r.mu.Lock()
	r.lastBeat = r.now()
	wasMissing := !r.missingFrom.IsZero()
	since := r.missingFrom
	r.missingFrom = time.Time{}
	r.mu.Unlock()
	if wasMissing {
		_ = r.publish(req.Context(), Message{
			Title:    "RESOLVED Alertmanager heartbeat is back",
			Body:     "Watchdog arrives again; it was missing since " + since.UTC().Format("2006-01-02 15:04Z") + ".",
			Priority: 2, Tags: []string{"white_check_mark"},
		})
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// Check pages when the heartbeat has been missing for HeartbeatMax, and again
// every RepeatEvery while it stays missing. Before the first heartbeat, the
// relay's own start time stands in for it.
func (r *Relay) Check(ctx context.Context) {
	r.mu.Lock()
	now := r.now()
	last := r.lastBeat
	if last.IsZero() {
		last = r.started
	}
	if now.Sub(last) < r.cfg.HeartbeatMax {
		r.mu.Unlock()
		return
	}
	if r.missingFrom.IsZero() {
		r.missingFrom = last
	} else if now.Sub(r.lastPage) < r.cfg.RepeatEvery {
		r.mu.Unlock()
		return
	}
	r.lastPage = now
	r.mu.Unlock()

	seen := "never since the relay started at " + r.started.UTC().Format("2006-01-02 15:04Z")
	if !r.lastBeatTime().IsZero() {
		seen = "last at " + last.UTC().Format("2006-01-02 15:04Z")
	}
	_ = r.publish(ctx, Message{
		Title: "CRITICAL Alertmanager heartbeat missing",
		Body: fmt.Sprintf("No Watchdog for %s (%s). Alertmanager, Prometheus or the path to this Mac mini is down: "+
			"no other alert can reach you until it is back.", now.Sub(last).Round(time.Minute), seen),
		Priority: 5, Tags: []string{"rotating_light", "skull"},
	})
}

func (r *Relay) lastBeatTime() time.Time {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.lastBeat
}

// Start runs Check and Retry every minute until ctx ends.
func (r *Relay) Start(ctx context.Context) {
	safego.Go("alertrelay.heartbeat", func() {
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				safego.Do("alertrelay.check", func() { r.Check(ctx) })
				safego.Do("alertrelay.retry", func() { r.Retry(ctx) })
			}
		}
	})
}

// publish delivers m on every channel and succeeds when one took it: a
// device that got the web push needs no ntfy retry.
func (r *Relay) publish(ctx context.Context, m Message) error {
	_, err := r.deliver(ctx, m)
	return err
}

// deliver sends m by web push (when a device is subscribed) and by ntfy,
// and reports each channel. The error is nil when any channel accepted.
func (r *Relay) deliver(ctx context.Context, m Message) ([]Delivery, error) {
	var out []Delivery
	pushed := false
	if r.push != nil && r.push.Count() > 0 {
		d, ok := r.sendPush(ctx, m)
		pushed = ok
		out = append(out, d)
	}
	err := r.publishNtfy(ctx, m)
	d := Delivery{Channel: "ntfy", Target: r.target, Result: DeliveryAccepted}
	if err != nil {
		d.Result, d.Error = DeliveryFailed, err.Error()
	}
	out = append(out, d)
	if pushed {
		return out, nil
	}
	return out, err
}

// sendPush sends m to every subscribed device and reports the delivery.
func (r *Relay) sendPush(ctx context.Context, m Message) (Delivery, bool) {
	n, err := r.push.Send(ctx, webpush.Notification{
		Title: m.Title, Body: m.Body, URL: webpush.ConsolePath(m.ClickURL), Urgent: m.Priority >= 4,
	})
	d := Delivery{Channel: "webpush", Target: fmt.Sprintf("webpush:%d", n), Result: DeliveryAccepted}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err != nil {
		d.Result, d.Error = DeliveryFailed, err.Error()
		r.pushErr = err.Error()
		slog.Warn("alert relay web push failed", "title", m.Title, "err", err)
		return d, false
	}
	r.pushSent++
	return d, true
}

func (r *Relay) publishNtfy(ctx context.Context, m Message) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.cfg.NtfyURL+"/"+r.cfg.Topic, bytes.NewBufferString(m.Body))
	if err != nil {
		return err
	}
	req.Header.Set("Title", m.Title)
	if m.Priority > 0 {
		req.Header.Set("Priority", fmt.Sprint(m.Priority))
	}
	if len(m.Tags) > 0 {
		req.Header.Set("Tags", strings.Join(m.Tags, ","))
	}
	if m.ClickURL != "" {
		req.Header.Set("Click", m.ClickURL)
	}
	resp, err := r.client.Do(req)
	quotaGone := false
	if err == nil {
		_ = resp.Body.Close()
		if resp.StatusCode/100 != 2 {
			err = fmt.Errorf("ntfy: status %d", resp.StatusCode)
		}
		// not-a-wall: reads ntfy's 429 to our own publish; it refuses no request made to us
		quotaGone = resp.StatusCode == http.StatusTooManyRequests
	} else if r.cfg.Topic != "" {
		// A transport error quotes the URL, and the topic in it is the read
		// credential; the error reaches /alerts/relay and approval records.
		err = fmt.Errorf("%s", strings.ReplaceAll(err.Error(), r.cfg.Topic, "<topic>"))
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if quotaGone {
		// the push service says the quota is spent: alerts are held until a
		// later read of the quota says otherwise
		r.quotaAt, r.quotaLeft, r.quotaKnown = r.now(), 0, true
	}
	if err != nil {
		r.lastErr = err.Error()
		slog.Warn("alert relay publish failed", "title", m.Title, "err", err)
		return err
	}
	r.sent++
	return nil
}

func (r *Relay) handleStatus(w http.ResponseWriter, _ *http.Request) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := map[string]any{
		"enabled":         r.cfg.Enabled,
		"started_at":      r.started.UTC(),
		"heartbeat_max_s": int(r.cfg.HeartbeatMax / time.Second),
		"published":       r.sent,
		"held":            r.held,
		"not_paged":       r.notPaged,
		"queued":          len(r.outbox),
		"dropped":         r.dropped,
		"reserve":         r.cfg.Reserve,
		"heartbeat_ok":    r.missingFrom.IsZero(),
	}
	if r.quotaKnown {
		out["ntfy_remaining"] = r.quotaLeft
		out["ntfy_remaining_at"] = r.quotaAt.UTC()
	}
	if !r.lastBeat.IsZero() {
		out["last_heartbeat"] = r.lastBeat.UTC()
	}
	if r.lastErr != "" {
		out["last_error"] = r.lastErr
	}
	if r.push != nil {
		wpo := map[string]any{"devices": len(r.push.Devices()), "sent": r.pushSent}
		if r.pushErr != "" {
			wpo["last_error"] = r.pushErr
		}
		out["webpush"] = wpo
	}
	writeJSON(w, http.StatusOK, out)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
