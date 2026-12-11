package telemetry

import (
	"context"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

type Service struct {
	cfg *config.Config
	// groups are the readings other domains registered for
	// /telemetry/overview?group=<name> (SetGroup). Since 2026-11-22 the
	// compute readings live in the compute domain and are bound here by
	// assembly; telemetry no longer writes another domain's queries.
	groups map[string]func() []QuerySpec

	// overviews is the last answer per namespace and group, kept for
	// overviewTTL; flight collapses the requests that miss at once into one
	// fan-out. A group's queries run over 7-day windows and the answer is as
	// slow as its slowest one: the compute group read ~10 s on PROD on every
	// request (2026-12-07, 10-cockpit's compute line measured it).
	overviewMu sync.Mutex
	overviews  map[string]cachedOverview
	flight     singleflight.Group
	now        func() time.Time
}

type cachedOverview struct {
	resp OverviewResponse
	at   time.Time
}

// overviewTTL is how long one overview answer is served again. The readings
// are 7-day windows and minute-level gauges; a page polling every few seconds
// gains nothing from asking Prometheus again inside a minute.
//
// Past it and up to overviewStaleMax the kept answer is still served, at once,
// while one run in the background replaces it (GeneratedAt says how old the
// answer is); past that the request waits for the run. On 2026-12-11 PROD ran
// 22% of 460 reads a day past 2.5 s: each first read after the minute waited
// out the group's 7-day queries.
const (
	overviewTTL      = 60 * time.Second
	overviewStaleMax = 15 * time.Minute
)

// SetGroup registers a named group of readings; an empty or unknown group
// asked for is the default presets. Called once at assembly, before serving.
func (s *Service) SetGroup(name string, queries func() []QuerySpec) {
	if s.groups == nil {
		s.groups = map[string]func() []QuerySpec{}
	}
	s.groups[name] = queries
}

// Warm reads a group in the background so the first request of a new process
// finds an answer. A process starts about 48 times a day on PROD (2026-12-11),
// and each start cost the first reader the whole run.
func (s *Service) Warm(group string) {
	go func() {
		defer safego.Recover("telemetry.warm")
		_, _ = s.Overview(context.Background(), "", group)
	}()
}

// maxInFlight is how many of one overview's queries are at Prometheus at
// once. A query's 10-second client timeout starts when it is sent, and
// Prometheus answers 20 at a time by default: the 26 compute readings sent
// together queued past the timeout (7 read "Could not be read" on PROD,
// 2026-11-22 17:5xZ, each 1-2.2 s alone; the compute line measured it).
// Waiting for a slot is not counted against a query's timeout.
const maxInFlight = 6

func NewService(cfg *config.Config) *Service {
	return &Service{cfg: cfg}
}

func (s *Service) prometheusURL() string {
	if s.cfg == nil {
		return ""
	}
	entry := s.cfg.DefaultCluster()
	if entry == nil {
		return ""
	}
	return entry.PrometheusURL()
}

// Overview runs one group of preset queries: the default presets, or a group
// a domain registered (SetGroup). An unknown group is the default. The same
// namespace and group asked again gets the kept answer (overviewTTL,
// overviewStaleMax; GeneratedAt says when it was read); requests that miss
// together share one run of the queries.
func (s *Service) Overview(ctx context.Context, namespace, group string) (OverviewResponse, error) {
	ns := ResolveNamespace(namespace)
	promURL := s.prometheusURL()
	if promURL == "" {
		return OverviewResponse{}, ErrPrometheusNotConfigured
	}
	if _, ok := s.groups[group]; !ok || group == "" {
		group = ""
	}
	key := ns + "\x00" + group
	resp, age, kept := s.cachedOverview(key)
	if kept && age < overviewTTL {
		return resp, nil
	}
	ch := s.flight.DoChan(key, func() (any, error) {
		// The run outlives the request that started it: the others waiting
		// on it must not fail because the first caller hung up. Each query
		// keeps its own client timeout.
		resp := s.overviewFresh(context.WithoutCancel(ctx), ns, group, promURL)
		s.overviewMu.Lock()
		if s.overviews == nil {
			s.overviews = map[string]cachedOverview{}
		}
		s.overviews[key] = cachedOverview{resp: resp, at: s.clock()}
		s.overviewMu.Unlock()
		return resp, nil
	})
	if kept && age < overviewStaleMax {
		return resp, nil
	}
	select {
	case r := <-ch:
		return r.Val.(OverviewResponse), r.Err
	case <-ctx.Done():
		return OverviewResponse{}, ctx.Err()
	}
}

func (s *Service) clock() time.Time {
	if s.now != nil {
		return s.now()
	}
	return time.Now()
}

// cachedOverview is the kept answer and its age; false when there is none.
func (s *Service) cachedOverview(key string) (OverviewResponse, time.Duration, bool) {
	s.overviewMu.Lock()
	defer s.overviewMu.Unlock()
	c, ok := s.overviews[key]
	if !ok {
		return OverviewResponse{}, 0, false
	}
	return c.resp, s.clock().Sub(c.at), true
}

// overviewFresh asks Prometheus every query of the group.
func (s *Service) overviewFresh(ctx context.Context, ns, group, promURL string) OverviewResponse {
	client := NewClient(promURL)
	queries := PresetQueries()
	if group != "" {
		queries = s.groups[group]()
	}
	metrics := make([]MetricResult, len(queries))
	var wg sync.WaitGroup
	slots := make(chan struct{}, maxInFlight)
	for i, spec := range queries {
		wg.Add(1)
		go func(idx int, q QuerySpec) {
			defer safego.Recover("telemetry.runQuery")
			defer wg.Done()
			slots <- struct{}{}
			defer func() { <-slots }()
			metrics[idx] = s.runQuery(ctx, client, q, ns)
		}(i, spec)
	}
	wg.Wait()

	return OverviewResponse{
		Namespace:     ns,
		Group:         group,
		PrometheusURL: promURL,
		Metrics:       metrics,
		GeneratedAt:   time.Now().UTC(),
	}
}

func (s *Service) PromQL(ctx context.Context, promQL string) (PromQLResponse, error) {
	q := strings.TrimSpace(promQL)
	if q == "" {
		return PromQLResponse{}, ErrMissingPromQL
	}
	promURL := s.prometheusURL()
	if promURL == "" {
		return PromQLResponse{}, ErrPrometheusNotConfigured
	}
	client := NewClient(promURL)
	points, err := client.QueryInstant(ctx, q)
	if err != nil {
		return PromQLResponse{}, err
	}
	resultType := "vector"
	if len(points) == 0 {
		resultType = "vector"
	}
	return PromQLResponse{
		PrometheusURL: promURL,
		Query:         q,
		ResultType:    resultType,
		Points:        points,
		GeneratedAt:   time.Now().UTC(),
	}, nil
}

func (s *Service) Alerts(ctx context.Context) (AlertsResponse, error) {
	promURL := s.prometheusURL()
	if promURL == "" {
		return AlertsResponse{}, ErrPrometheusNotConfigured
	}
	client := NewClient(promURL)
	alerts, err := client.QueryAlerts(ctx)
	if err != nil {
		return AlertsResponse{}, err
	}
	out := AlertsResponse{PrometheusURL: promURL, Alerts: alerts, GeneratedAt: time.Now().UTC()}
	if err := markInhibited(ctx, s.alertmanagerURL(), out.Alerts); err != nil {
		out.InhibitionError = err.Error()
	}
	return out, nil
}

func (s *Service) Targets(ctx context.Context, state string) (TargetsResponse, error) {
	promURL := s.prometheusURL()
	if promURL == "" {
		return TargetsResponse{}, ErrPrometheusNotConfigured
	}
	client := NewClient(promURL)
	resp, err := client.QueryTargets(ctx, strings.TrimSpace(state))
	if err != nil {
		return TargetsResponse{}, err
	}
	resp.PrometheusURL = promURL
	resp.GeneratedAt = time.Now().UTC()
	return resp, nil
}

func (s *Service) runQuery(ctx context.Context, client *Client, spec QuerySpec, ns string) MetricResult {
	points, err := client.QueryInstant(ctx, spec.Build(ns))
	if err != nil {
		return MetricResult{
			ID:     spec.ID,
			Title:  spec.Title,
			Unit:   spec.Unit,
			Target: spec.Target,
			Note:   spec.Note,
			Status: "error",
			Detail: err.Error(),
			Points: []SamplePoint{},
		}
	}
	status := "ok"
	detail := ""
	if len(points) == 0 {
		status = "empty"
		detail = "no series returned (targets may still be scraping)"
	}
	return MetricResult{
		ID:     spec.ID,
		Title:  spec.Title,
		Unit:   spec.Unit,
		Target: spec.Target,
		Note:   spec.Note,
		Status: status,
		Detail: detail,
		Points: points,
	}
}

// ScrapedHosts maps the IP of every host a node exporter is scraped on to its
// host name (node_uname_info). Cluster nodes and the hosts outside the cluster
// are both in it. It is empty when Prometheus is not configured or not
// reachable: the caller treats that as "not known", not as "no hosts".
func (s *Service) ScrapedHosts(ctx context.Context) map[string]string {
	hosts := map[string]string{}
	promURL := s.prometheusURL()
	if promURL == "" {
		return hosts
	}
	points, err := NewClient(promURL).QueryInstant(ctx, `node_uname_info`)
	if err != nil {
		return hosts
	}
	for _, p := range points {
		instance, name := p.Labels["instance"], p.Labels["nodename"]
		if i := strings.LastIndex(instance, ":"); i > 0 {
			instance = instance[:i]
		}
		if instance != "" && name != "" {
			hosts[instance] = name
		}
	}
	return hosts
}
