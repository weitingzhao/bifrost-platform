// Package webpush sends notifications to the Console home-screen app through
// the browser's push service (Apple's web.push.apple.com on an iPhone, FCM or
// Mozilla elsewhere). A notification shows under the Console's own icon and a
// tap opens the Console at the page it names, not a third-party app.
//
// The Pusher keeps a VAPID key pair and the subscriptions in one JSON file,
// mode 0600. The pair is made on first open and never leaves the file: the
// public half is what a browser subscribes with, the private half signs each
// push. Losing the file only means every device subscribes again.
//
// Messages are encrypted per subscription (RFC 8291) and signed with VAPID
// (RFC 8292) by github.com/SherClockHolmes/webpush-go. A subscription the
// push service answers 404 or 410 for is gone and is removed.
package webpush

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	wp "github.com/SherClockHolmes/webpush-go"
)

// Subscription is a browser's PushSubscription plus what we know about it.
type Subscription struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
	// Label names the device for the status page ("iPhone"); free text.
	Label     string    `json:"label,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	LastOK    time.Time `json:"last_ok,omitempty"`
	LastError string    `json:"last_error,omitempty"`
}

// ID is a short stable name for the subscription; the endpoint itself is a
// capability (whoever has it and the keys can push to the device).
func (s Subscription) ID() string {
	sum := sha256.Sum256([]byte(s.Endpoint))
	return hex.EncodeToString(sum[:])[:12]
}

// Notification is what the service worker shows. URL is a path on the
// Console's origin ("/#trace?id=…"), so the tap stays in the app.
type Notification struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	URL   string `json:"url,omitempty"`
	// Tag replaces an earlier notification with the same tag on the device.
	Tag string `json:"tag,omitempty"`
	// Urgent asks the push service to deliver at once even on low battery.
	Urgent bool `json:"-"`
}

type state struct {
	PublicKey     string                  `json:"public_key"`
	PrivateKey    string                  `json:"private_key"`
	Subscriptions map[string]Subscription `json:"subscriptions"`
}

// Pusher sends to every stored subscription.
type Pusher struct {
	path    string
	subject string
	client  wp.HTTPClient
	now     func() time.Time

	mu sync.Mutex
	st state
}

// pushHosts are the push services a subscription may point at. The relay
// POSTs to the endpoint, so an arbitrary URL would let a subscriber make it
// call anything on the network.
var pushHosts = []string{
	"web.push.apple.com",
	"fcm.googleapis.com",
	".push.services.mozilla.com",
	".notify.windows.com",
}

func allowedEndpoint(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("endpoint: %w", err)
	}
	if u.Scheme != "https" || u.Host == "" || u.User != nil {
		return errors.New("endpoint must be an https URL")
	}
	host := strings.ToLower(u.Hostname())
	for _, h := range pushHosts {
		if host == strings.TrimPrefix(h, ".") || (strings.HasPrefix(h, ".") && strings.HasSuffix(host, h)) {
			return nil
		}
	}
	return fmt.Errorf("endpoint host %s is not a known push service", host)
}

// Open loads the file at path, or makes a key pair and writes it there.
// subject is the VAPID contact, an https URL or an e-mail address.
func Open(path, subject string) (*Pusher, error) {
	p := &Pusher{path: path, subject: subject, client: &http.Client{Timeout: 10 * time.Second}, now: time.Now}
	raw, err := os.ReadFile(path)
	switch {
	case err == nil:
		if err := json.Unmarshal(raw, &p.st); err != nil {
			return nil, fmt.Errorf("webpush state %s: %w", path, err)
		}
	case errors.Is(err, os.ErrNotExist):
		priv, pub, err := wp.GenerateVAPIDKeys()
		if err != nil {
			return nil, fmt.Errorf("webpush keys: %w", err)
		}
		p.st = state{PublicKey: pub, PrivateKey: priv}
		if err := p.saveLocked(); err != nil {
			return nil, err
		}
	default:
		return nil, err
	}
	if p.st.PublicKey == "" || p.st.PrivateKey == "" {
		return nil, fmt.Errorf("webpush state %s has no key pair", path)
	}
	if p.st.Subscriptions == nil {
		p.st.Subscriptions = map[string]Subscription{}
	}
	return p, nil
}

func (p *Pusher) saveLocked() error {
	raw, err := json.MarshalIndent(p.st, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p.path), 0o700); err != nil {
		return err
	}
	tmp := p.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, p.path)
}

// UseClient replaces the HTTP client the pushes go through.
func (p *Pusher) UseClient(c wp.HTTPClient) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.client = c
}

// PublicKey is the applicationServerKey a browser subscribes with.
func (p *Pusher) PublicKey() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.st.PublicKey
}

// Add stores a subscription (replacing one with the same endpoint).
func (p *Pusher) Add(s Subscription) (string, error) {
	if err := allowedEndpoint(s.Endpoint); err != nil {
		return "", err
	}
	if s.Keys.P256dh == "" || s.Keys.Auth == "" {
		return "", errors.New("keys.p256dh and keys.auth are required")
	}
	if len(s.Label) > 64 {
		s.Label = s.Label[:64]
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	id := s.ID()
	if old, ok := p.st.Subscriptions[id]; ok {
		s.CreatedAt = old.CreatedAt
	} else {
		s.CreatedAt = p.now().UTC()
	}
	s.LastOK, s.LastError = time.Time{}, ""
	p.st.Subscriptions[id] = s
	return id, p.saveLocked()
}

// Remove drops the subscription with this endpoint; false if none.
func (p *Pusher) Remove(endpoint string) (bool, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	id := Subscription{Endpoint: endpoint}.ID()
	if _, ok := p.st.Subscriptions[id]; !ok {
		return false, nil
	}
	delete(p.st.Subscriptions, id)
	return true, p.saveLocked()
}

// Device is a subscription as the status page shows it: no endpoint, no keys.
type Device struct {
	ID        string    `json:"id"`
	Label     string    `json:"label,omitempty"`
	Service   string    `json:"service"`
	CreatedAt time.Time `json:"created_at"`
	LastOK    time.Time `json:"last_ok,omitempty"`
	LastError string    `json:"last_error,omitempty"`
}

// Devices lists the subscriptions, oldest first.
func (p *Pusher) Devices() []Device {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]Device, 0, len(p.st.Subscriptions))
	for id, s := range p.st.Subscriptions {
		host := ""
		if u, err := url.Parse(s.Endpoint); err == nil {
			host = u.Hostname()
		}
		out = append(out, Device{ID: id, Label: s.Label, Service: host, CreatedAt: s.CreatedAt, LastOK: s.LastOK, LastError: s.LastError})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.Before(out[j].CreatedAt) })
	return out
}

// Count is the number of subscriptions.
func (p *Pusher) Count() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.st.Subscriptions)
}

// ErrNoDevices is Send's answer when nothing is subscribed.
var ErrNoDevices = errors.New("webpush: no subscribed device")

// Send pushes n to every subscription. It returns how many push services
// accepted it; the error is nil when at least one did.
func (p *Pusher) Send(ctx context.Context, n Notification) (int, error) {
	payload, err := json.Marshal(n)
	if err != nil {
		return 0, err
	}
	p.mu.Lock()
	subs := make(map[string]Subscription, len(p.st.Subscriptions))
	for id, s := range p.st.Subscriptions {
		subs[id] = s
	}
	opts := wp.Options{
		HTTPClient:      p.client,
		Subscriber:      p.subject,
		VAPIDPublicKey:  p.st.PublicKey,
		VAPIDPrivateKey: p.st.PrivateKey,
		TTL:             24 * 60 * 60,
		Urgency:         wp.UrgencyNormal,
	}
	p.mu.Unlock()
	if len(subs) == 0 {
		return 0, ErrNoDevices
	}
	if n.Urgent {
		opts.Urgency = wp.UrgencyHigh
	}
	accepted := 0
	var errs []string
	results := map[string]error{}
	var gone []string
	for id, s := range subs {
		ws := &wp.Subscription{Endpoint: s.Endpoint, Keys: wp.Keys{Auth: s.Keys.Auth, P256dh: s.Keys.P256dh}}
		resp, err := wp.SendNotificationWithContext(ctx, payload, ws, &opts)
		if err == nil {
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()
			switch {
			case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
				gone = append(gone, id)
				err = fmt.Errorf("subscription gone (%d)", resp.StatusCode)
			case resp.StatusCode/100 != 2:
				err = fmt.Errorf("push service status %d", resp.StatusCode)
			}
		}
		results[id] = err
		if err != nil {
			errs = append(errs, id+": "+err.Error())
			continue
		}
		accepted++
	}
	p.mu.Lock()
	now := p.now().UTC()
	for id, err := range results {
		s, ok := p.st.Subscriptions[id]
		if !ok {
			continue
		}
		if err == nil {
			s.LastOK, s.LastError = now, ""
		} else {
			s.LastError = err.Error()
		}
		p.st.Subscriptions[id] = s
	}
	for _, id := range gone {
		delete(p.st.Subscriptions, id)
	}
	saveErr := p.saveLocked()
	p.mu.Unlock()
	if accepted == 0 {
		sort.Strings(errs)
		return 0, fmt.Errorf("webpush: %s", strings.Join(errs, "; "))
	}
	return accepted, saveErr
}

// ConsolePath turns a Console link into a path on the Console's origin:
// "http://ops.bifrost.lan/#trace?id=1" → "/#trace?id=1". A tap
// must open the home-screen app, and an absolute http link would leave it.
func ConsolePath(link string) string {
	link = strings.TrimSpace(link)
	if link == "" {
		return "/"
	}
	u, err := url.Parse(link)
	if err != nil {
		return "/"
	}
	path := u.EscapedPath()
	if path == "" {
		path = "/"
	}
	if u.RawQuery != "" {
		path += "?" + u.RawQuery
	}
	if u.Fragment != "" {
		path += "#" + u.EscapedFragment()
	}
	return path
}
