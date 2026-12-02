package cluster

import (
	"errors"
	"testing"

	"k8s.io/client-go/kubernetes"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// 2026-12-01, console survey: the console wrote Gitea's and Dagster's
// addresses into its tool menu. They come from clusters.yaml now, and are
// given even when the cluster does not answer (the control: an entry without
// them gives none).
func TestObservabilityGivesTheToolAddresses(t *testing.T) {
	entry := &config.ClusterEntry{ID: "test", MonitoringNS: "monitoring",
		ObservabilityURLs: config.ObservabilityURLs{Gitea: "http://g:30300", Dagster: "http://d:30301"}}
	svc := NewService(entry)
	svc.clientFactory = func() (kubernetes.Interface, string, error) { return nil, "", errors.New("down") }
	resp := svc.Observability(t.Context())
	if resp.GiteaURL != "http://g:30300" || resp.DagsterURL != "http://d:30301" {
		t.Fatalf("gitea %q dagster %q", resp.GiteaURL, resp.DagsterURL)
	}
	bare := NewService(&config.ClusterEntry{ID: "test"})
	bare.clientFactory = svc.clientFactory
	if r := bare.Observability(t.Context()); r.GiteaURL != "" || r.DagsterURL != "" {
		t.Fatalf("an entry without addresses gave %q %q", r.GiteaURL, r.DagsterURL)
	}
}
