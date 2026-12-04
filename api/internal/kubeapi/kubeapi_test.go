// Origin: 2026-12-04, api/internal/kubeapi had no tests (local 4090 trial,
// 11-station/I43).
package kubeapi

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
)

// Target joins namespace, kind and name with "/" for both actuation requests.
func TestTargetJoinsNamespaceKindName(t *testing.T) {
	cases := []struct {
		name string
		got  string
		want string
	}{
		{"rollout", RolloutRestartRequest{Namespace: "bff-prod", Kind: "Deployment", Name: "trade-api"}.Target(), "bff-prod/Deployment/trade-api"},
		{"rollout empty parts", RolloutRestartRequest{}.Target(), "//"},
		{"scale", ScaleRequest{Namespace: "ns", Kind: "StatefulSet", Name: "worker", Replicas: 3}.Target(), "ns/StatefulSet/worker"},
		{"scale empty parts", ScaleRequest{Kind: "x"}.Target(), "/x/"},
	}
	for _, c := range cases {
		if c.got != c.want {
			t.Errorf("%s: Target()=%q want %q", c.name, c.got, c.want)
		}
	}
}

// ClientError.Error returns the detail verbatim and satisfies the error interface.
func TestClientErrorMessagesAreDetail(t *testing.T) {
	e := &ClientError{Reachability: probe.ReachFail, Detail: "dial tcp 10.0.0.1:6443: refused"}
	var err error = e
	if err.Error() != "dial tcp 10.0.0.1:6443: refused" {
		t.Errorf("Error()=%q", err.Error())
	}
	if e.Reachability != probe.ReachFail {
		t.Errorf("reachability=%q want fail", e.Reachability)
	}
	other := errors.New("dial tcp 10.0.0.1:6443: refused")
	if errors.Is(err, other) {
		t.Error("ClientError must not match an unrelated error with the same text")
	}
}

// ActuationResponse parses from the adapter's JSON and keeps generated_at timing.
func TestActuationResponseJSONRoundTrip(t *testing.T) {
	raw := `{"ok":true,"action":"rollout-restart","target":"bff-prod/Deployment/trade-api",` +
		`"changed":true,"message":"restarted","namespaces":["bff-prod","bff-stg"],` +
		`"generated_at":"2026-12-04T09:30:00.5+08:00"}`
	var r ActuationResponse
	if err := json.Unmarshal([]byte(raw), &r); err != nil {
		t.Fatal(err)
	}
	if !r.OK || r.Action != "rollout-restart" || r.Target != "bff-prod/Deployment/trade-api" || !r.Changed || r.Message != "restarted" {
		t.Fatalf("parsed %+v", r)
	}
	if len(r.Namespaces) != 2 || r.Namespaces[1] != "bff-stg" {
		t.Fatalf("namespaces %v for %s", r.Namespaces, raw)
	}
	want := time.Date(2026, 12, 4, 9, 30, 0, 500_000_000, time.FixedZone("", 8*3600))
	if !r.GeneratedAt.Equal(want) {
		t.Errorf("generated_at=%s want %s", r.GeneratedAt, want)
	}
	out, err := json.Marshal(r)
	if err != nil {
		t.Fatal(err)
	}
	var back ActuationResponse
	if err = json.Unmarshal(out, &back); err != nil {
		t.Fatal(err)
	}
	if !back.GeneratedAt.Equal(r.GeneratedAt) || back.GeneratedAt.Format(time.RFC3339Nano) != r.GeneratedAt.Format(time.RFC3339Nano) {
		t.Errorf("round trip moved generated_at %s -> %s", r.GeneratedAt, back.GeneratedAt)
	}
}

// Empty optional fields drop out of the JSON the adapter sends.
func TestOptionalFieldsOmitWhenEmpty(t *testing.T) {
	b, err := json.Marshal(ActuationResponse{OK: true, Action: "scale", Target: "ns/Deployment/x"})
	if err != nil {
		t.Fatal(err)
	}
	if jsonHas(b, "namespaces") {
		t.Fatalf("empty namespaces kept: %s", b)
	}
	l, err := json.Marshal(LogsResponse{Namespace: "ns", Pod: "p-1", TailLines: 50, Logs: "hello"})
	if err != nil {
		t.Fatal(err)
	}
	if jsonHas(l, "container") {
		t.Fatalf("empty container kept: %s", l)
	}
	l2, err := json.Marshal(LogsResponse{Namespace: "ns", Pod: "p-1", Container: "api", TailLines: 10})
	if err != nil {
		t.Fatal(err)
	}
	if !jsonHas(l2, "container") || !jsonHas(l2, "logs") {
		t.Fatalf("set fields dropped: %s", l2)
	}
}

func jsonHas(b []byte, name string) bool {
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		return false
	}
	_, ok := m[name]
	return ok
}

// LogsResponse parses tail_lines as a number and keeps the container when set.
func TestLogsResponseParsesTailLines(t *testing.T) {
	var r LogsResponse
	if err := json.Unmarshal([]byte(`{"namespace":"bff-prod","pod":"trade-api-7d9","container":"api","tail_lines":200,"logs":"a\nb"}`), &r); err != nil {
		t.Fatal(err)
	}
	if r.TailLines != 200 || r.Container != "api" || r.Logs != "a\nb" {
		t.Fatalf("parsed %+v", r)
	}
	if err := json.Unmarshal([]byte(`{"namespace":"ns","pod":"p","tail_lines":"200"}`), &r); err == nil {
		t.Error("a quoted tail_lines was accepted")
	}
}

// A fake PoolEvaluator receives the node list and the reach of the read, and
// its answer carries both the document and the per-pool readings.
func TestPoolEvaluatorFakeAnswersWithPools(t *testing.T) {
	fake := func(clusterID string, nodes []PoolNode, reach probe.Reachability, detail string) PoolEvaluation {
		ready := 0
		for _, n := range nodes {
			if n.Reachability == probe.ReachOK {
				ready++
			}
		}
		status := ""
		if reach != probe.ReachOK {
			status = PoolDegraded
		}
		return PoolEvaluation{
			Body: map[string]any{"cluster": clusterID, "reach": string(reach), "detail": detail},
			Pools: []PoolReading{{ID: clusterID + "-pool", Status: status, NodesTotal: len(nodes), NodesReady: ready}},
		}
	}
	nodes := []PoolNode{
		{Name: "n1", Architecture: "arm64", WorkloadLabel: "compute", CapabilityIDs: []string{"gpu"}, Reachability: probe.ReachOK},
		{Name: "n2", Architecture: "arm64", Reachability: probe.ReachFail},
	}
	ev := fake("k3s-prod", nodes, probe.ReachDegraded, "2 of 3 nodes answered")
	body, ok := ev.Body.(map[string]any)
	if !ok || body["cluster"] != "k3s-prod" || body["reach"] != "degraded" || body["detail"] != "2 of 3 nodes answered" {
		t.Fatalf("body %v", ev.Body)
	}
	if len(ev.Pools) != 1 {
		t.Fatalf("pools %+v", ev.Pools)
	}
	p := ev.Pools[0]
	if p.ID != "k3s-prod-pool" || p.Status != PoolDegraded || p.NodesTotal != 2 || p.NodesReady != 1 {
		t.Errorf("pool %+v", p)
	}
}

// The pool statuses readiness tells apart are planned and degraded; the zero
// reading means live.
func TestPoolStatusConstants(t *testing.T) {
	if PoolPlanned != "planned" || PoolDegraded != "degraded" {
		t.Errorf("constants %q %q", PoolPlanned, PoolDegraded)
	}
	if PoolPlanned == PoolDegraded {
		t.Error("the two statuses must differ")
	}
}
