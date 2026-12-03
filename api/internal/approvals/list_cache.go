package approvals

import (
	"bytes"
	"context"
	"encoding/json"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

// listTTL is how long one list answer is shared between requests with the
// same query. Building it reads the whole approvals document from its store,
// an assessment stream for every card it holds, and encodes the result (about
// 800 KB for status=all); a caller polling several times a second would
// otherwise do all of that each time. A write through this process ends the
// sharing at once; a write from another process shows within listTTL.
const listTTL = 2 * time.Second

// listShare holds the encoded list answers, one per query: one build in
// flight per query at a time (singleflight), reused for listTTL.
type listShare struct {
	group singleflight.Group
	mu    sync.Mutex
	byKey map[string]sharedList
}

type sharedList struct {
	at   time.Time
	gen  uint64
	code int
	body []byte
}

// cachedList answers a list query from a fresh shared answer, or builds one;
// requests arriving while it is built wait on the same build.
func (s *Service) cachedList(ctx context.Context, key string, build func(context.Context) (int, any)) (int, []byte) {
	c := &s.lists
	if code, body, ok := c.fresh(key, s.store.generation()); ok {
		return code, body
	}
	// The build outlives the request that started it: others wait on it.
	shared := context.WithoutCancel(ctx)
	v, _, _ := c.group.Do(key, func() (any, error) {
		gen := s.store.generation()
		if code, body, ok := c.fresh(key, gen); ok {
			return sharedList{code: code, body: body}, nil
		}
		code, val := build(shared)
		var buf bytes.Buffer
		_ = json.NewEncoder(&buf).Encode(val)
		out := sharedList{at: time.Now(), gen: gen, code: code, body: buf.Bytes()}
		c.put(key, out)
		return out, nil
	})
	got := v.(sharedList)
	return got.code, got.body
}

func (c *listShare) fresh(key string, gen uint64) (int, []byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.byKey[key]
	if !ok || e.gen != gen || time.Since(e.at) >= listTTL {
		return 0, nil, false
	}
	return e.code, e.body, true
}

// put stores an answer and drops the expired ones, so queries that are not
// asked again (an item filter) do not stay in memory.
func (c *listShare) put(key string, e sharedList) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.byKey == nil {
		c.byKey = map[string]sharedList{}
	}
	for k, old := range c.byKey {
		if time.Since(old.at) >= listTTL {
			delete(c.byKey, k)
		}
	}
	c.byKey[key] = e
}
