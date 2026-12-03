package catalog

import (
	"errors"
	"sync"
	"testing"
	"time"
)

// countingKept counts store reads; while gate is set each read waits for it.
type countingKept struct {
	mu    sync.Mutex
	data  memKept
	reads int
	fail  bool
	gate  chan struct{}
}

func (c *countingKept) Read(n string) ([]byte, error) {
	c.mu.Lock()
	c.reads++
	gate, fail := c.gate, c.fail
	c.mu.Unlock()
	if gate != nil {
		<-gate
	}
	if fail {
		return nil, errors.New("cluster down")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.data.Read(n)
}

func (c *countingKept) Write(n string, b []byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.data.Write(n, b)
}

func (c *countingKept) count() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.reads
}

// settle waits for the cache's background reads to finish.
func settle(t *testing.T, c *cachedKept) {
	t.Helper()
	for i := 0; i < 500; i++ {
		c.mu.Lock()
		n := len(c.flight)
		c.mu.Unlock()
		if n == 0 {
			return
		}
		time.Sleep(2 * time.Millisecond)
	}
	t.Fatal("a store read did not finish")
}

// 2026-11-24, UI/World: the City's 14 domain reads at once took 16 to 44
// seconds, each a few ConfigMap reads queued behind the cluster client's
// limit. Reads within KeptTTL are answered from memory, a missing name too,
// and this process's writes are seen at once. The control: past KeptStale
// the store is asked and the reader waits, and a failed read is not kept.
func TestKeptReadsAreAnsweredFromMemoryForTheTTL(t *testing.T) {
	now := time.Date(2026, 11, 25, 0, 0, 0, 0, time.UTC)
	under := &countingKept{data: memKept{"a": []byte("1")}}
	c := newCachedKept(under, func() time.Time { return now })
	for i := 0; i < 5; i++ {
		if raw, _ := c.Read("a"); string(raw) != "1" {
			t.Fatal(string(raw))
		}
		if raw, _ := c.Read("none"); raw != nil {
			t.Fatal(string(raw))
		}
	}
	if under.count() != 2 {
		t.Fatalf("reads %d, want 2", under.count())
	}
	_ = c.Write("a", []byte("2"))
	if raw, _ := c.Read("a"); string(raw) != "2" || under.count() != 2 {
		t.Fatalf("own write: %s, reads %d", raw, under.count())
	}
	now = now.Add(KeptStale)
	under.fail = true
	if _, err := c.Read("a"); err == nil || under.count() != 3 {
		t.Fatalf("past KeptStale the store is asked: err %v reads %d", err, under.count())
	}
	under.fail = false
	if raw, _ := c.Read("a"); string(raw) != "2" || under.count() != 4 {
		t.Fatalf("a failed read is not kept: %s reads %d", raw, under.count())
	}
}

// 2026-12-01, UI/World on PROD: the City's 14 domain reads opened together
// still took 6.8 to 11.2 seconds when the cache had expired, the domain
// route's p90 at the histogram's 10 s top: every reader missed at once and
// each asked the cluster for the same few names. Concurrent misses of a name
// share one store read, and a read past KeptTTL within KeptStale answers the
// old value at once while one refresh runs. The control: the refresh's value
// is answered once it is in.
func TestConcurrentMissesShareOneReadAndStaleIsAnsweredAtOnce(t *testing.T) {
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	gate := make(chan struct{})
	under := &countingKept{data: memKept{"a": []byte("1")}, gate: gate}
	var mu sync.Mutex
	clock := func() time.Time { mu.Lock(); defer mu.Unlock(); return now }
	c := newCachedKept(under, clock)
	var entered, wg sync.WaitGroup
	got := make([]string, 14)
	for i := range got {
		entered.Add(1)
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			entered.Done()
			raw, _ := c.Read("a")
			got[i] = string(raw)
		}(i)
	}
	entered.Wait()
	time.Sleep(20 * time.Millisecond)
	close(gate)
	wg.Wait()
	for i, g := range got {
		if g != "1" {
			t.Fatalf("reader %d got %q", i, g)
		}
	}
	if under.count() != 1 {
		t.Fatalf("14 concurrent misses made %d store reads, want 1", under.count())
	}

	// Past the TTL: the old value at once, though the store is blocked.
	mu.Lock()
	now = now.Add(KeptTTL + time.Second)
	mu.Unlock()
	under.mu.Lock()
	under.gate = make(chan struct{})
	under.data["a"] = []byte("2")
	gate = under.gate
	under.mu.Unlock()
	done := make(chan string)
	go func() { raw, _ := c.Read("a"); done <- string(raw) }()
	select {
	case g := <-done:
		if g != "1" {
			t.Fatalf("stale read got %q, want the old 1", g)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a stale read waited on the store")
	}
	close(gate)
	settle(t, c)
	if raw, _ := c.Read("a"); string(raw) != "2" || under.count() != 2 {
		t.Fatalf("after the refresh: %s, reads %d", raw, under.count())
	}
}

// A store read that started before this process wrote the name does not
// replace what the write kept.
func TestAReadStartedBeforeAWriteDoesNotUndoIt(t *testing.T) {
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	gate := make(chan struct{})
	under := &countingKept{data: memKept{"a": []byte("old")}, gate: gate}
	c := newCachedKept(under, func() time.Time { return now })
	done := make(chan struct{})
	go func() { _, _ = c.Read("a"); close(done) }()
	for under.count() == 0 {
		time.Sleep(time.Millisecond)
	}
	if err := c.Write("a", []byte("new")); err != nil {
		t.Fatal(err)
	}
	under.mu.Lock()
	under.data["a"] = []byte("old") // what the blocked read will answer
	under.mu.Unlock()
	close(gate)
	<-done
	settle(t, c)
	if raw, _ := c.Read("a"); string(raw) != "new" {
		t.Fatalf("got %q, want the write's new", raw)
	}
}

// Origin: 2026-12-03, PROD after a deploy: the status route, unread for 15
// minutes, answered the status of 06:47 at 07:11 though the workers had kept
// a newer one at 07:05: a read past KeptTTL within KeptStale answers the old
// value and only then refreshes. The background refresh reads again every
// name read within KeptStale whose value is past KeptTTL. Control: a name
// last read longer than KeptStale ago is dropped, not read.
func TestRefreshReadsRecentlyReadNamesPastTheTTL(t *testing.T) {
	now := time.Date(2026, 12, 3, 7, 0, 0, 0, time.UTC)
	under := &countingKept{data: memKept{"a": []byte("1"), "b": []byte("2")}}
	c := newCachedKept(under, func() time.Time { return now })
	_, _ = c.Read("a")
	_, _ = c.Read("b")
	if n := c.refresh(); n != 0 {
		t.Fatalf("within the TTL nothing is refreshed, started %d", n)
	}
	under.data["a"] = []byte("1b")
	now = now.Add(KeptTTL + time.Second)
	if n := c.refresh(); n != 2 {
		t.Fatalf("past the TTL both names are refreshed, started %d", n)
	}
	for i := 0; i < 100 && under.count() < 4; i++ {
		time.Sleep(time.Millisecond)
	}
	time.Sleep(5 * time.Millisecond)
	if raw, _ := c.Read("a"); string(raw) != "1b" {
		t.Fatalf("the refreshed value is answered from memory: %q", raw)
	}
	now = now.Add(KeptStale)
	before := under.count()
	if n := c.refresh(); n != 0 || under.count() != before {
		t.Fatalf("names unread for KeptStale are dropped, started %d", n)
	}
}
