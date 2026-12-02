package observe

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"time"
)

// Cache keeps the answer of each window (hours): the picture is a day of
// ledger, receipts and letters, about a second to compute, and it moves
// little within minutes. An answer younger than TTL is served as it is. One
// older than TTL but younger than MaxStale is served at once while a
// background computation replaces it, so a page that reads every few
// minutes, past the TTL each time, still answers from memory. An answer older
// than MaxStale, or none, is computed for the request; one computation of a
// window runs at a time and a request that comes meanwhile takes its answer.
// Only a 200 is kept. The answer's generated_at says when it was computed.
type Cache struct {
	TTL      time.Duration
	MaxStale time.Duration
	// async runs a background refresh (go f() unless a test replaces it).
	async func(f func())

	mu         sync.Mutex
	by         map[int]cachedPicture
	refreshing map[int]bool
	computing  sync.Mutex
}

type cachedPicture struct {
	at   time.Time
	body []byte
}

// refreshTimeout bounds a background computation, which has no request.
const refreshTimeout = 30 * time.Second

// NewCache keeps an answer fresh for ttl and serves it while it refreshes up to maxStale.
func NewCache(ttl, maxStale time.Duration) *Cache {
	return &Cache{TTL: ttl, MaxStale: maxStale, async: func(f func()) { go f() }}
}

func (c *Cache) get(ctx context.Context, hours int, now time.Time, compute func(context.Context, time.Time) (int, any)) (int, []byte) {
	c.mu.Lock()
	p, ok := c.by[hours]
	age := now.Sub(p.at)
	switch {
	case ok && age >= 0 && age < c.TTL:
		c.mu.Unlock()
		return http.StatusOK, p.body
	case ok && age >= 0 && age < c.MaxStale:
		if !c.refreshing[hours] {
			if c.refreshing == nil {
				c.refreshing = map[int]bool{}
			}
			c.refreshing[hours] = true
			c.async(func() { c.refresh(hours, compute) })
		}
		c.mu.Unlock()
		return http.StatusOK, p.body
	}
	c.mu.Unlock()
	c.computing.Lock()
	defer c.computing.Unlock()
	// Another request may have computed it while this one waited.
	c.mu.Lock()
	if p, ok := c.by[hours]; ok && now.Sub(p.at) < c.TTL && !now.Before(p.at) {
		c.mu.Unlock()
		return http.StatusOK, p.body
	}
	c.mu.Unlock()
	code, v := compute(ctx, now)
	return c.store(hours, now, code, v)
}

func (c *Cache) refresh(hours int, compute func(context.Context, time.Time) (int, any)) {
	ctx, cancel := context.WithTimeout(context.Background(), refreshTimeout)
	defer cancel()
	c.computing.Lock()
	now := time.Now()
	code, v := compute(ctx, now)
	c.store(hours, now, code, v)
	c.computing.Unlock()
	c.mu.Lock()
	c.refreshing[hours] = false
	c.mu.Unlock()
}

func (c *Cache) store(hours int, now time.Time, code int, v any) (int, []byte) {
	body, err := json.Marshal(v)
	if err != nil {
		return http.StatusInternalServerError, []byte(`{"error":"the answer could not be encoded"}`)
	}
	if code == http.StatusOK {
		c.mu.Lock()
		if c.by == nil {
			c.by = map[int]cachedPicture{}
		}
		c.by[hours] = cachedPicture{at: now, body: body}
		c.mu.Unlock()
	}
	return code, body
}
