package telemetry

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Origin: 2026-12-07 GET /telemetry/overview?group=compute read ~10 s on
// every request: each one ran all of the group's 7-day queries and waited for
// the slowest (10-cockpit's compute line measured it; the task came from
// local_750aab48). The answer is kept per namespace and group for overviewTTL,
// and requests that miss together share one run.

func TestOverviewSameGroupWithinTTLAsksPrometheusOnce(t *testing.T) {
	var asked []string
	srv := promStub(t, &asked)
	defer srv.Close()
	t.Setenv("PLATFORM_PROMETHEUS_URL", srv.URL)
	svc := NewService(testConfigWithCluster(t))
	svc.SetGroup("g", groupQueries)
	now := time.Date(2026, 12, 8, 3, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }

	for i := 0; i < 3; i++ {
		if _, err := svc.Overview(context.Background(), "", "g"); err != nil {
			t.Fatal(err)
		}
	}
	if len(asked) != len(groupQueries()) {
		t.Fatalf("3 requests inside the TTL asked %d queries, want %d (one run)", len(asked), len(groupQueries()))
	}

	// Another group, and the default, are kept apart.
	if _, err := svc.Overview(context.Background(), "", ""); err != nil {
		t.Fatal(err)
	}
	if len(asked) != len(groupQueries())+len(PresetQueries()) {
		t.Fatalf("the default overview reused group g's answer: %d queries asked", len(asked))
	}

	// With no answer recent enough to show, the group is read again.
	now = now.Add(overviewStaleMax)
	if _, err := svc.Overview(context.Background(), "", "g"); err != nil {
		t.Fatal(err)
	}
	if len(asked) != 2*len(groupQueries())+len(PresetQueries()) {
		t.Fatalf("past overviewStaleMax: %d queries asked, want group g run again", len(asked))
	}
}

func TestOverviewConcurrentMissesShareOneRun(t *testing.T) {
	var hits atomic.Int32
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		<-release
		_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[]}}`))
	}))
	defer srv.Close()
	t.Setenv("PLATFORM_PROMETHEUS_URL", srv.URL)
	svc := NewService(testConfigWithCluster(t))
	svc.SetGroup("g", groupQueries)

	const callers = 8
	var wg sync.WaitGroup
	for i := 0; i < callers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := svc.Overview(context.Background(), "", "g"); err != nil {
				t.Error(err)
			}
		}()
	}
	// Let every caller reach the shared run before Prometheus answers.
	deadline := time.Now().Add(2 * time.Second)
	for hits.Load() < int32(len(groupQueries())) && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	time.Sleep(50 * time.Millisecond)
	close(release)
	wg.Wait()
	if got := hits.Load(); got != int32(len(groupQueries())) {
		t.Fatalf("%d concurrent callers sent %d queries, want %d (one run)", callers, got, len(groupQueries()))
	}
}

// A caller that hangs up returns at once; the run it started still finishes
// and is kept for the next caller.
func TestOverviewCallerCancelDoesNotSpoilTheSharedRun(t *testing.T) {
	var asked []string
	srv := promStub(t, &asked)
	defer srv.Close()
	t.Setenv("PLATFORM_PROMETHEUS_URL", srv.URL)
	svc := NewService(testConfigWithCluster(t))
	svc.SetGroup("g", groupQueries)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, _ = svc.Overview(ctx, "", "g")
	resp, err := svc.Overview(context.Background(), "", "g")
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range resp.Metrics {
		if m.Status != "ok" {
			t.Fatalf("metric %s read %q after an earlier caller hung up", m.ID, m.Status)
		}
	}
}

// Origin: 2026-12-11 telemetry.overview's p90 read 4.5 s on PROD: the first
// request after each minute waited out the whole run (sdk-audit's task
// m_01M9J6WZAZRWPMSJD3WGWF127V). Past the TTL the kept answer is served at
// once and one run replaces it.
func TestOverviewPastTTLAnswersKeptAndRefreshes(t *testing.T) {
	var hits atomic.Int32
	var hold atomic.Bool
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if hold.Load() {
			<-release
		}
		_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[]}}`))
	}))
	defer srv.Close()
	t.Setenv("PLATFORM_PROMETHEUS_URL", srv.URL)
	svc := NewService(testConfigWithCluster(t))
	svc.SetGroup("g", groupQueries)
	var clock atomic.Int64
	svc.now = func() time.Time { return time.Unix(clock.Load(), 0) }

	first, err := svc.Overview(context.Background(), "", "g")
	if err != nil {
		t.Fatal(err)
	}
	hold.Store(true)
	clock.Store(int64(overviewTTL / time.Second))
	for i := 0; i < 3; i++ {
		// Prometheus does not answer here: a request that waited would hang.
		got, err := svc.Overview(context.Background(), "", "g")
		if err != nil || !got.GeneratedAt.Equal(first.GeneratedAt) {
			t.Fatalf("past the TTL: err %v, generated at %s, want the kept answer of %s", err, got.GeneratedAt, first.GeneratedAt)
		}
	}
	close(release)
	deadline := time.Now().Add(2 * time.Second)
	for {
		got, err := svc.Overview(context.Background(), "", "g")
		if err != nil {
			t.Fatal(err)
		}
		if got.GeneratedAt.After(first.GeneratedAt) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the kept answer was never replaced")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if got, want := hits.Load(), int32(2*len(groupQueries())); got != want {
		t.Fatalf("%d queries sent, want %d: the requests past the TTL share one run", got, want)
	}
}

// Origin: the same task: a new process answers from the start.
func TestWarmKeepsAnAnswerForTheFirstRequest(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[]}}`))
	}))
	defer srv.Close()
	t.Setenv("PLATFORM_PROMETHEUS_URL", srv.URL)
	svc := NewService(testConfigWithCluster(t))
	svc.SetGroup("g", groupQueries)
	svc.Warm("g")
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, _, kept := svc.cachedOverview(ResolveNamespace("") + "\x00g"); kept {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("Warm kept no answer")
		}
		time.Sleep(5 * time.Millisecond)
	}
}
