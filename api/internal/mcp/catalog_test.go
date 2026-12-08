package mcp

import "testing"

func TestCatalogHasImplementedTools(t *testing.T) {
	resp := ToolsResponseNow()
	if len(resp.Tools) < 10 {
		t.Fatalf("tools: got %d want >= 10", len(resp.Tools))
	}
	if resp.ImplementedCount < 10 {
		t.Fatalf("implemented: got %d", resp.ImplementedCount)
	}
	found := false
	for _, tool := range resp.Tools {
		if tool.Name == "gitops_sync_app" && tool.Implemented {
			found = true
		}
	}
	if !found {
		t.Fatal("gitops_sync_app not in catalog")
	}
}

func TestCatalogCapabilities(t *testing.T) {
	for _, tool := range Catalog() {
		if tool.Capability == "" {
			t.Errorf("%s: empty capability", tool.Name)
		}
		if _, ok := ValidCapabilities[tool.Capability]; !ok {
			t.Errorf("%s: invalid capability %q", tool.Name, tool.Capability)
		}
		if tool.Function == "" {
			t.Errorf("%s: empty function", tool.Name)
		}
		if _, ok := ValidFunctions[tool.Function]; !ok {
			t.Errorf("%s: invalid function %q", tool.Name, tool.Function)
		}
		if tool.OwnerRole == "" {
			t.Errorf("%s: empty owner role", tool.Name)
		}
		if _, ok := ValidOwnerRoles[tool.OwnerRole]; !ok {
			t.Errorf("%s: invalid owner role %q", tool.Name, tool.OwnerRole)
		}
	}
}

func TestCapabilityForSamples(t *testing.T) {
	cases := []struct {
		name, route, want string
	}{
		{"platform_mcp_health", "", "meta"},
		{"get_connectivity_matrix", "/api/v1/matrix", "mission"},
		{"get_cluster_nodes", "/api/v1/cluster/nodes", "cluster"},
		{"gitops_sync_app", "/api/v1/gitops/apps/{name}/sync", "gitops"},
		{"start_pipeline_run", "/api/v1/delivery/pipelines/{name}/runs", "delivery"},
		{"get_stg_smoke", "/api/v1/delivery/stg/smoke", "delivery"},
		{"get_checklist_signals", "/api/v1/checklist/signals", "agent"},
	}
	for _, tc := range cases {
		got := capabilityFor(tc.name, tc.route)
		if got != tc.want {
			t.Errorf("capabilityFor(%q, %q)=%q want %q", tc.name, tc.route, got, tc.want)
		}
	}
}

func TestToolClassificationSamples(t *testing.T) {
	cases := []struct {
		name, method, level, route, function, ownerRole string
	}{
		{"verify_mission_snapshot", "GET", "read", "/api/v1/mission/verify-snapshot", "verify", "satellite"},
		{"get_connectivity_matrix", "GET", "read", "/api/v1/matrix", "observe", "satellite"},
		{"get_ops_context", "GET", "read", "/api/v1/context", "observe", "rocket"},
		{"get_audit_log", "GET", "read", "/api/v1/audit", "observe", "rocket"},
		{"ensure_bifrost_namespaces", "POST", "routine", "/api/v1/cluster/namespaces/ensure-bifrost", "provision", "ground_systems"},
		{"gitops_sync_app", "POST", "routine", "/api/v1/gitops/apps/{name}/sync", "deliver", "rocket"},
		{"get_agent_bridge", "GET", "read", "/api/v1/agent/bridge", "observe", "engineer"},
		// No route, so no method: the level says whether it writes.
		{"send_message", "", "routine", "", "operate", "engineer"},
		{"write_memory", "", "routine", "", "operate", "engineer"},
		{"ack_messages", "", "routine", "", "operate", "engineer"},
		{"wait_for_messages", "", "read", "", "observe", "engineer"},
		// No level: the method decides, as before.
		{"some_tool", "POST", "", "/api/v1/x", "operate", "rocket"},
	}
	for _, tc := range cases {
		capability := capabilityFor(tc.name, tc.route)
		if got := functionFor(tc.name, tc.method, tc.level); got != tc.function {
			t.Errorf("functionFor(%q, %q, %q)=%q want %q", tc.name, tc.method, tc.level, got, tc.function)
		}
		if got := ownerRoleFor(capability, tc.route); got != tc.ownerRole {
			t.Errorf("ownerRoleFor(%q, %q)=%q want %q", capability, tc.route, got, tc.ownerRole)
		}
	}
}

// MCP plan A (2026-12-02): the catalog listed 66 of the server's 128 tools, so counting calls by catalog
// names alone would have filed half of them as "other".
func TestToolNamesCoverTheFullServerList(t *testing.T) {
	names := map[string]bool{}
	for _, n := range ToolNames() {
		names[n] = true
	}
	for _, want := range []string{"send_message", "write_memory", "get_laws", "platform_mcp_health"} {
		if !names[want] {
			t.Fatalf("ToolNames misses %s", want)
		}
	}
}
