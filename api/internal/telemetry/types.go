package telemetry

import "time"

type SamplePoint struct {
	Labels    map[string]string `json:"labels"`
	Value     float64           `json:"value"`
	Timestamp float64           `json:"timestamp,omitempty"`
}

type MetricResult struct {
	ID     string        `json:"id"`
	Title  string        `json:"title"`
	Unit   string        `json:"unit,omitempty"`
	Target string        `json:"target,omitempty"`
	Note   string        `json:"note,omitempty"`
	Status string        `json:"status"` // ok | empty | error
	Detail string        `json:"detail,omitempty"`
	Points []SamplePoint `json:"points"`
}

type OverviewResponse struct {
	Namespace     string         `json:"namespace"`
	Group         string         `json:"group,omitempty"`
	PrometheusURL string         `json:"prometheus_url,omitempty"`
	LayerBStatus  string         `json:"layer_b_status,omitempty"`
	Reachability  string         `json:"reachability,omitempty"`
	Metrics       []MetricResult `json:"metrics"`
	GeneratedAt   time.Time      `json:"generated_at"`
}

type PromQLResponse struct {
	PrometheusURL string        `json:"prometheus_url,omitempty"`
	Query         string        `json:"query"`
	ResultType    string        `json:"result_type,omitempty"`
	Points        []SamplePoint `json:"points"`
	GeneratedAt   time.Time     `json:"generated_at"`
}

type AlertEntry struct {
	Labels      map[string]string `json:"labels"`
	Annotations map[string]string `json:"annotations"`
	State       string            `json:"state"`
	ActiveAt    string            `json:"active_at,omitempty"`
	Value       string            `json:"value,omitempty"`
	// Inhibited: Alertmanager holds it back while another alert fires (a
	// node off on purpose explains it). A silence is not this.
	Inhibited bool `json:"inhibited,omitempty"`
}

type AlertsResponse struct {
	PrometheusURL string       `json:"prometheus_url,omitempty"`
	Alerts        []AlertEntry `json:"alerts"`
	// InhibitionError says why no alert could be marked Inhibited.
	InhibitionError string    `json:"inhibition_error,omitempty"`
	GeneratedAt     time.Time `json:"generated_at"`
}

type TargetEntry struct {
	Labels             map[string]string `json:"labels"`
	ScrapePool         string            `json:"scrape_pool,omitempty"`
	ScrapeURL          string            `json:"scrape_url,omitempty"`
	Health             string            `json:"health"`
	LastError          string            `json:"last_error,omitempty"`
	LastScrape         string            `json:"last_scrape,omitempty"`
	LastScrapeDuration float64           `json:"last_scrape_duration,omitempty"`
}

type TargetsResponse struct {
	PrometheusURL  string        `json:"prometheus_url,omitempty"`
	ActiveTargets  []TargetEntry `json:"active_targets"`
	DroppedTargets []TargetEntry `json:"dropped_targets,omitempty"`
	GeneratedAt    time.Time     `json:"generated_at"`
}
