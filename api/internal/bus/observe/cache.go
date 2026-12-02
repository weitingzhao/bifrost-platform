package observe

import (
	"encoding/json"
	"net/http"
	"sync"
	"time"
)

// Cache keeps the answer of each window (hours) for TTL: the picture is a
// day of ledger, receipts and letters, about a second to compute, and it
// moves little within a minute, while every open Bus or Signals page reads
// it. One computation runs at a time; a request that comes while one runs
// waits for it and takes its answer. Only a 200 is kept. The answer's
// generated_at says when it was computed.
type Cache struct {
	TTL time.Duration

	mu sync.Mutex
	by map[int]cachedPicture
}

type cachedPicture struct {
	at   time.Time
	body []byte
}

// NewCache is a cache that keeps an answer for ttl.
func NewCache(ttl time.Duration) *Cache { return &Cache{TTL: ttl} }

func (c *Cache) get(hours int, now time.Time, compute func(time.Time) (int, any)) (int, []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if p, ok := c.by[hours]; ok && now.Sub(p.at) < c.TTL && !now.Before(p.at) {
		return http.StatusOK, p.body
	}
	code, v := compute(now)
	body, err := json.Marshal(v)
	if err != nil {
		return http.StatusInternalServerError, []byte(`{"error":"the answer could not be encoded"}`)
	}
	if code == http.StatusOK {
		if c.by == nil {
			c.by = map[int]cachedPicture{}
		}
		c.by[hours] = cachedPicture{at: now, body: body}
	}
	return code, body
}
