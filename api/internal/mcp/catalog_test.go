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

// stdioMirroredTools must stay registered in mcp/platform/src/index.ts
// (PLATFORM_STDIO_TOOL_NAMES). Catalog Implemented=true alone is not enough.
// Keep in sync with mcp/platform/src/stdioToolNames.ts — Post-QA F3 full set.
var stdioMirroredTools = map[string]bool{
	"platform_mcp_health":        true,
	"get_connectivity_matrix":    true,
	"verify_payload":             true,
	"verify_mission_snapshot":    true,
	"list_environments":          true,
	"get_ops_context":            true,
	"get_auth_capabilities":      true,
	"get_audit_log":              true,
	"get_cluster_summary":        true,
	"get_cluster_nodes":          true,
	"get_data_freshness":         true,
	"market_data_doctor":         true,
	"market_data_heal":           true,
	"get_postgres_backup_status": true,
	"trigger_cnpg_backup":        true,
	"repair_cnpg_wal_store":      true,
	"trigger_data_clone":         true,
	"get_data_clone_status":      true,
	"get_gitops_apps":            true,
	"get_delivery_pipelines":     true,
	"get_delivery_run_logs":      true,
	"gitops_sync_app":            true,
	"gitops_rollback_app":        true,
	"start_pipeline_run":         true,
	"delete_pipeline_run":        true,
	"cordon_node":                true,
	"uncordon_node":              true,
	"label_node":                 true,
	"drain_node":                 true,
	"ensure_bifrost_namespaces":  true,
	"rollout_restart_deployment": true,
	"scale_deployment":           true,
	"delete_pod":                 true,
	"wake_compute_node":          true,
	"poweroff_compute_node":      true,
	"get_agent_bridge":           true,
	"get_trust_matrix":           true,
	"get_stg_smoke":              true,
	"get_delivery_revisions":     true,
	"get_delivery_released":      true,
	"get_commit_lineage":         true,
	"get_checklist_signals":      true,
	"get_telemetry_overview":     true,
	"get_telemetry_alerts":       true,
	"get_telemetry_targets":      true,
	"plan_manifest":              true,
	"apply_manifest":             true,
	"create_job_from_cronjob":    true,
	"delete_finished_jobs":       true,
	"run_probe_pod":              true,
	"request_action":             true,
	"get_request":                true,
	"list_requests":              true,
	"get_approval_readings":      true,
	"get_waits":                  true,
	"get_wall_blocks":            true,
	"get_ledger":                 true,
	"get_ledger_entry":           true,
	"put_ledger_entry":           true,
	"wait_for_request":           true,
	"ask_owner":                  true,
	"get_question":               true,
	"list_questions":             true,
	"wait_for_answer":            true,
	"ack_answer":                 true,
	"withdraw_question":          true,
}

func TestParityCriticalToolsImplemented(t *testing.T) {
	byName := map[string]ToolView{}
	for _, tool := range Catalog() {
		byName[tool.Name] = tool
	}
	for name := range stdioMirroredTools {
		tool, ok := byName[name]
		if !ok {
			t.Errorf("missing catalog tool %s", name)
			continue
		}
		if !tool.Implemented {
			t.Errorf("%s: catalog Implemented=false but required for stdio MCP parity", name)
		}
	}
}

func TestCatalogImplementedAllHaveStdioMirror(t *testing.T) {
	for _, tool := range Catalog() {
		if !tool.Implemented {
			continue
		}
		if !stdioMirroredTools[tool.Name] {
			t.Errorf("%s: catalog Implemented=true but missing from stdioMirroredTools (wire mcp/platform or drop Implemented)", tool.Name)
		}
	}
	if len(stdioMirroredTools) != 66 {
		t.Errorf("stdioMirroredTools size=%d want 66 (sync with stdioToolNames.ts)", len(stdioMirroredTools))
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
		name, method, route, function, ownerRole string
	}{
		{"verify_mission_snapshot", "GET", "/api/v1/mission/verify-snapshot", "verify", "satellite"},
		{"get_connectivity_matrix", "GET", "/api/v1/matrix", "observe", "satellite"},
		{"get_ops_context", "GET", "/api/v1/context", "observe", "rocket"},
		{"get_audit_log", "GET", "/api/v1/audit", "observe", "rocket"},
		{"ensure_bifrost_namespaces", "POST", "/api/v1/cluster/namespaces/ensure-bifrost", "provision", "ground_systems"},
		{"gitops_sync_app", "POST", "/api/v1/gitops/apps/{name}/sync", "deliver", "rocket"},
		{"get_agent_bridge", "GET", "/api/v1/agent/bridge", "observe", "engineer"},
	}
	for _, tc := range cases {
		capability := capabilityFor(tc.name, tc.route)
		if got := functionFor(tc.name, tc.method); got != tc.function {
			t.Errorf("functionFor(%q, %q)=%q want %q", tc.name, tc.method, got, tc.function)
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
