package telemetry

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Origin: 0-foundation-decouple/I73 (2026-12-09): while gpu-server was off on
// purpose the alerts it explains read as firing, and two of four sessions
// asked what hurts most ranked them first. The labels are Alertmanager's of
// that day. The controls: a silenced alert, one Alertmanager does not hold,
// and an Alertmanager that does not answer mark nothing.
func TestMarkInhibited(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v2/alerts" {
			t.Errorf("asked %s", r.URL.Path)
		}
		_, _ = w.Write([]byte(`[
		  {"labels":{"alertname":"KubeNodeUnreachable","node":"gpu-server","prometheus":"monitoring/p"},"status":{"state":"suppressed","inhibitedBy":["504c"],"silencedBy":[]}},
		  {"labels":{"alertname":"KubeJobFailed","job_name":"pg-backup","prometheus":"monitoring/p"},"status":{"state":"suppressed","inhibitedBy":[],"silencedBy":["s1"]}}]`))
	}))
	defer srv.Close()
	alerts := func() []AlertEntry {
		return []AlertEntry{
			{State: "firing", Labels: map[string]string{"alertname": "KubeNodeUnreachable", "node": "gpu-server"}},
			{State: "firing", Labels: map[string]string{"alertname": "KubeNodeUnreachable", "node": "ubt-k3s-05"}},
			{State: "firing", Labels: map[string]string{"alertname": "KubeJobFailed", "job_name": "pg-backup"}},
			{State: "pending", Labels: map[string]string{"alertname": "KubeNodeUnreachable", "node": "gpu-server"}},
		}
	}
	got := alerts()
	if err := markInhibited(context.Background(), srv.URL, got); err != nil {
		t.Fatal(err)
	}
	for i, want := range []bool{true, false, false, false} {
		if got[i].Inhibited != want {
			t.Errorf("alert %d: inhibited %v, want %v", i, got[i].Inhibited, want)
		}
	}
	srv.Close()
	got = alerts()
	if err := markInhibited(context.Background(), srv.URL, got); err == nil || got[0].Inhibited {
		t.Fatalf("no answer: %v, %v", err, got[0].Inhibited)
	}
	if err := markInhibited(context.Background(), "", got); err == nil {
		t.Fatal("no url reads as a read")
	}
}
