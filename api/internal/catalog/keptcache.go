package catalog

import (
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// KeptTTL is how long a read of the state store is answered from memory.
// The workers write the map once a round (Every), so a read within KeptTTL
// is current; without the cache every read asks the cluster for a ConfigMap,
// and the cluster client lets about five requests a second through for the
// whole process, so concurrent reads queue.
const KeptTTL = 30 * time.Second

// KeptStale is how old a kept read may be and still be answered at once:
// past KeptTTL and within KeptStale the old value is answered and one
// refresh starts in the background, so a reader never waits on the cluster
// for a name read in the last KeptStale. Past it the reader waits for the
// store. The map changes once a round (Every), so the answer is at most one
// refresh behind.
const KeptStale = time.Hour

// KeptRefreshEvery is how often the process refreshes, in the background,
// the names read within KeptStale whose value is past KeptTTL: a reader
// after a quiet spell is answered from memory at once and still at most
// about one refresh behind the store, not up to KeptStale.
const KeptRefreshEvery = time.Minute

// cachedKept answers reads from memory for KeptTTL, a missing name too, and
// keeps what this process writes. Concurrent reads of a name the cache cannot
// answer share one read of the store. A read that fails is not kept.
type cachedKept struct {
	under  Kept
	now    func() time.Time
	mu     sync.Mutex
	got    map[string]keptRead
	flight map[string]*keptFlight
	// gen counts this process's writes of a name: a store read that started
	// before a write does not replace what the write kept.
	gen map[string]uint64
	// read is when each name was last read, for the background refresh.
	read map[string]time.Time
}

type keptRead struct {
	raw []byte
	at  time.Time
}

type keptFlight struct {
	done chan struct{}
	raw  []byte
	err  error
}

func newCachedKept(under Kept, now func() time.Time) *cachedKept {
	return &cachedKept{under: under, now: now, got: map[string]keptRead{}, flight: map[string]*keptFlight{}, gen: map[string]uint64{}, read: map[string]time.Time{}}
}

func (c *cachedKept) Read(name string) ([]byte, error) {
	now := c.now()
	c.mu.Lock()
	c.read[name] = now
	r, ok := c.got[name]
	if ok && now.Sub(r.at) < KeptTTL {
		c.mu.Unlock()
		return r.raw, nil
	}
	f := c.flight[name]
	if f == nil {
		f = c.fetch(name)
	}
	c.mu.Unlock()
	if ok && now.Sub(r.at) < KeptStale {
		return r.raw, nil
	}
	<-f.done
	return f.raw, f.err
}

// refresh starts a store read of each name read within KeptStale whose value
// is past KeptTTL and has no read in flight, and returns how many it started.
func (c *cachedKept) refresh() int {
	now := c.now()
	c.mu.Lock()
	defer c.mu.Unlock()
	n := 0
	for name, at := range c.read {
		if now.Sub(at) >= KeptStale {
			delete(c.read, name)
			continue
		}
		if r, ok := c.got[name]; ok && now.Sub(r.at) < KeptTTL {
			continue
		}
		if c.flight[name] == nil {
			c.fetch(name)
			n++
		}
	}
	return n
}

// keepFresh runs refresh every KeptRefreshEvery for the process's life.
func (c *cachedKept) keepFresh() {
	safego.Go("catalog-kept-refresh", func() {
		tick := time.NewTicker(KeptRefreshEvery)
		defer tick.Stop()
		for range tick.C {
			c.refresh()
		}
	})
}

// fetch starts one read of name from the store; c.mu is held.
func (c *cachedKept) fetch(name string) *keptFlight {
	f := &keptFlight{done: make(chan struct{})}
	c.flight[name] = f
	gen := c.gen[name]
	safego.Go("catalog-kept-read", func() {
		defer close(f.done)
		raw, err := c.under.Read(name)
		c.mu.Lock()
		defer c.mu.Unlock()
		delete(c.flight, name)
		f.raw, f.err = raw, err
		if err == nil && c.gen[name] == gen {
			c.got[name] = keptRead{raw: raw, at: c.now()}
		}
	})
	return f
}

func (c *cachedKept) Write(name string, raw []byte) error {
	err := c.under.Write(name, raw)
	c.mu.Lock()
	defer c.mu.Unlock()
	c.gen[name]++
	if err != nil {
		delete(c.got, name)
		return err
	}
	c.got[name] = keptRead{raw: raw, at: c.now()}
	return nil
}
