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
//
// Readers grew sparse (blocks and agents reading once, a new pod's empty
// cache after each release), so a read often came past MaxStale and waited
// 1 to 10 s: 4 such reads a day on 12-05, 43 to 52 on 12-10 and 12-11, p90
// over 7 days 0.59 s against 8-2-comm-desk/S3's 0.2 s. So a window asked for
// within Keep is also recomputed in the background, before it goes stale.
type Cache struct {
	TTL      time.Duration
	MaxStale time.Duration
	// Keep is how long after its last read a window is kept warm (0: not).
	Keep time.Duration
	// async runs a background refresh (go f() unless a test replaces it).
	async func(f func())
	// warm starts the warming loop once, at the first read (go f() unless a
	// test replaces it).
	warm      func(f func())
	startWarm sync.Once

	mu         sync.Mutex
	by         map[int]cachedPicture
	refreshing map[int]bool
	asked      map[int]askedWindow
	computing  sync.Mutex
}

// askedWindow is a window's last read and how to compute it.
type askedWindow struct {
	at      time.Time
	compute func(context.Context, time.Time) (int, any)
}

type cachedPicture struct {
	at   time.Time
	body []byte
}

// refreshTimeout bounds a background computation, which has no request.
const refreshTimeout = 30 * time.Second

// keepWarm is how long a window stays warm after its last read.
const keepWarm = 2 * time.Hour

// NewCache keeps an answer fresh for ttl and serves it while it refreshes up
// to maxStale; a window read within the last 2 hours is kept warm.
func NewCache(ttl, maxStale time.Duration) *Cache {
	return &Cache{TTL: ttl, MaxStale: maxStale, Keep: keepWarm, async: func(f func()) { go f() }, warm: func(f func()) { go f() }}
}

func (c *Cache) get(ctx context.Context, hours int, now time.Time, compute func(context.Context, time.Time) (int, any)) (int, []byte) {
	if c.Keep > 0 && c.warm != nil {
		c.startWarm.Do(func() { c.warm(c.warmLoop) })
	}
	c.mu.Lock()
	if c.asked == nil {
		c.asked = map[int]askedWindow{}
	}
	c.asked[hours] = askedWindow{at: now, compute: compute}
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

// warmLoop runs warmOnce every half TTL for the life of the process.
func (c *Cache) warmLoop() {
	t := time.NewTicker(c.TTL / 2)
	defer t.Stop()
	for now := range t.C {
		c.warmOnce(now)
	}
}

// warmOnce recomputes, one after another, the windows read within Keep whose
// answer is at least half a TTL old (or missing), so a read finds it fresh.
// A window being refreshed already is left to that refresh.
func (c *Cache) warmOnce(now time.Time) {
	type due struct {
		hours   int
		compute func(context.Context, time.Time) (int, any)
	}
	var todo []due
	c.mu.Lock()
	for h, a := range c.asked {
		if now.Sub(a.at) > c.Keep {
			delete(c.asked, h)
			continue
		}
		if p, ok := c.by[h]; ok && now.Sub(p.at) < c.TTL/2 || c.refreshing[h] {
			continue
		}
		if c.refreshing == nil {
			c.refreshing = map[int]bool{}
		}
		c.refreshing[h] = true
		todo = append(todo, due{h, a.compute})
	}
	c.mu.Unlock()
	for _, d := range todo {
		c.refresh(d.hours, d.compute)
	}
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
