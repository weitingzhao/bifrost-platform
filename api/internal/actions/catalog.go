package actions

import (
	"context"
	"sort"
	"strings"
)

// Action is one named write the platform can perform.
// Tier is the resting level returned by GET /api/v1/actions.
// Classify replaces it when the level depends on params.
type Action struct {
	ID   string
	Tier Tier
	// Domain is the domain (config/domain-ownership.json) that owns what the
	// action changes: the domain registered for its route, else the owner of
	// the code that carries it out. It answers for the action's effect.
	Domain      string
	Description string
	Params      []Param
	Method      string
	Pattern     string
	Classify    func(ctx context.Context, params map[string]any) Tier
	// Passthrough keeps unrecognized body keys in params_hash (plugin heal, schedule).
	Passthrough bool
	// Runner is who executes after approval (RunnerPlatform when empty).
	Runner string
	// Effect is EffectNone for an action that changes nothing (a trial such as
	// plan_manifest); EffectChanges when empty.
	Effect string
	// Hardware marks an action that is always a hardware, network or
	// architecture change: taking a machine down or restarting it, and the
	// home network. Its cards are that kind whatever the requester says.
	Hardware bool
}

// NotRecordedHeader is set by a handler on a call that only keeps going what
// was already recorded (a release window renewal, every minute while a
// release runs); the action record leaves that call out.
const NotRecordedHeader = "Bifrost-Not-Recorded"

// Effect values on GET /api/v1/actions. A page that lists what was done for
// the Owner leaves out effect "none"; the audit still records every call.
const (
	EffectNone    = "none"
	EffectChanges = "changes"
)

// TierOf returns the level for these params.
func (a Action) TierOf(ctx context.Context, params map[string]any) Tier {
	if a.Classify != nil {
		if t := a.Classify(ctx, params); t.Valid() {
			return t
		}
	}
	return a.Tier
}

// View is the GET /api/v1/actions element.
type View struct {
	ID          string  `json:"id"`
	Tier        Tier    `json:"tier"`
	Domain      string  `json:"domain"`
	Description string  `json:"description"`
	Params      []Param `json:"params"`
	Runner      string  `json:"runner"`
	Effect      string  `json:"effect"`
}

func (a Action) View() View {
	params := a.Params
	if params == nil {
		params = []Param{}
	}
	runner := a.Runner
	if runner == "" {
		runner = RunnerPlatform
	}
	effect := a.Effect
	if effect == "" {
		effect = EffectChanges
	}
	return View{ID: a.ID, Tier: a.Tier, Domain: a.Domain, Description: a.Description, Params: params, Runner: runner, Effect: effect}
}

// Catalog is the action directory in stable id order.
func Catalog() []Action {
	out := append([]Action(nil), catalog...)
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// ByID returns the action and whether it exists.
func ByID(id string) (Action, bool) {
	id = strings.TrimSpace(id)
	for _, a := range catalog {
		if a.ID == id {
			return a, true
		}
	}
	return Action{}, false
}

const (
	prodPipelineNote = "bifrost-deliver-prod, bifrost-deliver-platform-prod, and bifrost-deliver-research are tier C because they roll out or gitops-sync a production workload. Image-build, CI, and staging deliver pipelines are tier B (call them directly)."
	prodAppNote      = "Argo applications whose name is prod, starts with prod-, ends with -prod, or contains -prod- are tier C; others are tier B."
	restartNote      = "Tier B in every namespace, PROD and data included (decision #783): a restart brings the same spec back."
)

var catalog = []Action{
	{
		ID: "start_pipeline_run", Tier: TierB, Domain: "delivery",
		Description: "Start a Tekton pipeline run. " + prodPipelineNote,
		Method:      "POST", Pattern: "/api/v1/delivery/pipelines/{name}/runs",
		Params: []Param{
			{Name: "name", Type: "string", Required: true, In: "path"},
			{Name: "revision", Type: "string", In: "body"},
			{Name: "tag", Type: "string", In: "body"},
			{Name: "who", Type: "string", In: "body"},
			{Name: "params", Type: "object", In: "body"},
		},
		Classify: classifyPipeline,
	},
	{
		ID: "release_window_hold", Tier: TierB, Domain: "delivery",
		Description: "Hold or renew the release window. The same who renews; a different who is refused while the window is live. Tier B.",
		Method:      "PUT", Pattern: "/api/v1/delivery/release-window",
		Params: []Param{
			{Name: "what", Type: "string", Required: true, In: "body"},
			{Name: "who", Type: "string", Required: true, In: "body"},
			{Name: "reason", Type: "string", In: "body"},
			{Name: "ttl_minutes", Type: "integer", In: "body"},
			{Name: "env", Type: "string", In: "body"},
		},
	},
	{
		ID: "release_window_release", Tier: TierB, Domain: "delivery",
		Description: "Release the window. Only the holder releases it; a window someone else holds ends by itself when its ttl runs out (clearing another holder's window was removed, walls review wall:104).",
		Method:      "DELETE", Pattern: "/api/v1/delivery/release-window",
		Params: []Param{
			{Name: "who", Type: "string", Required: true, In: "body"},
		},
	},
	{
		ID: "release_policy_install", Tier: TierB, Domain: "delivery",
		Description: "Install a release policy the Owner signed (release.sh policy sign). The platform verifies the signature against the compiled-in Owner key and refuses an expired policy or one signed before the installed one. Tier B: the signature is the authority.",
		Method:      "PUT", Pattern: "/api/v1/release-policy",
		Params: []Param{
			{Name: "policy_yaml", Type: "string", Required: true, In: "body"},
			{Name: "policy_sig", Type: "string", Required: true, In: "body"},
		},
	},
	{
		ID: "release_policy_stage", Tier: TierB, Domain: "delivery",
		Description: "Keep a release policy text for the Owner to sign (release.sh policy stage): it is stored beside the signed policy as a candidate and answers with its sha256. It has no authority; the signed policy stays in force until a signature over the candidate replaces it. Refused when the text could not become a valid policy or is dated before the installed one. Tier B.",
		Method:      "PUT", Pattern: "/api/v1/release-policy/candidate",
		Params: []Param{
			{Name: "policy_yaml", Type: "string", Required: true, In: "body"},
		},
	},
	{
		ID: "release_freeze", Tier: TierB, Domain: "delivery",
		Description: "Freeze releases: tier B release starts are refused and nothing is auto-approved until a signed unfreeze. Anyone may tighten. Tier B.",
		Method:      "POST", Pattern: "/api/v1/release-policy/freeze",
		Params: []Param{
			{Name: "who", Type: "string", Required: true, In: "body"},
			{Name: "reason", Type: "string", Required: true, In: "body"},
		},
	},
	{
		ID: "release_unfreeze", Tier: TierB, Domain: "delivery",
		Description: "Lift the current freeze with an Owner signature over \"unfreeze frozen_at=<frozen_at> ...\" (release.sh unfreeze). Tier B: the signature is the authority.",
		Method:      "POST", Pattern: "/api/v1/release-policy/unfreeze",
		Params: []Param{
			{Name: "text", Type: "string", Required: true, In: "body"},
			{Name: "sig", Type: "string", Required: true, In: "body"},
		},
	},
	{
		ID: "sync_mirrors", Tier: TierB, Domain: "delivery",
		Description: "Ask Gitea to fetch allow-listed repositories and wait until the named commits are present. Tier B.",
		Method:      "POST", Pattern: "/api/v1/delivery/mirrors/sync",
		Params: []Param{
			{Name: "repos", Type: "string[]", Required: true, In: "body"},
			{Name: "commits", Type: "object", In: "body"},
		},
	},
	{
		ID: "request_unit_evidence", Tier: TierB, Domain: "verification",
		Description: "Have the platform run the unit tasks of a commit that the evidence ledger has no verdict on. Creates TaskRuns in the delivery namespace; refused while unit dispatch is off. Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/units/evidence",
		Params: []Param{
			{Name: "repo", Type: "string", Required: true, In: "body"},
			{Name: "commit", Type: "string", Required: true, In: "body"},
		},
	},
	{
		// wall: action.run_agentrt_migration law: CORE-1 guards: a migration that can destroy rows; the add-only ones pass on the signed policy revoke: never reviewed: 2026-11-30 basis: six-class:CORE-1.3, irreversible blocks_as: action:run_agentrt_migration
		ID: "run_agentrt_migration", Tier: TierC, Domain: "delivery",
		Description: "Run, on this platform's own environment, the agentrt migrations of a commit that its database has not applied. The platform creates the environment's migration Job (bifrost-trade-infra k8s/agentrt-migrate/<env>/job.yaml at main) with the api image the source environment's successful delivery of that commit built, waits for it, and returns {job, applied, already_current}; nothing is created when the database is already current for the commit. Tier C. The signed release policy covers it (ddl_reversible) when the commit was delivered to the source environment and every pending migration file is new and cannot destroy rows; otherwise the Owner approves the card and the platform runs it.",
		Method:      "POST", Pattern: "/api/v1/agentrt/migrations/run",
		Params: []Param{
			{Name: "commit", Type: "string", Required: true, In: "body"},
		},
	},
	{
		ID: "report_regression", Tier: TierB, Domain: "foundation",
		Description: "Record a known regression on main: the commit (40 characters) that broke repo's main and in a line what is broken (impact, at most 200 characters), as the caller. Appends main.regression.known to the event log and starts, stops or refuses nothing (information, no gate: the coordinator 2026-11-17). Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/bus/regressions",
		Params: []Param{
			{Name: "repo", Type: "string", Required: true, In: "body"},
			{Name: "introduced", Type: "string", Required: true, In: "body"},
			{Name: "impact", Type: "string", Required: true, In: "body"},
		},
	},
	{
		ID: "mark_regression_fixed", Tier: TierB, Domain: "foundation",
		Description: "Record the fix of a known regression on main: repo, the commit it was recorded with and the commit that fixed it (40 characters each), as the caller. Appends main.regression.fixed; refused (409) when no known regression has that repo and introduced commit. Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/bus/regressions/fixed",
		Params: []Param{
			{Name: "repo", Type: "string", Required: true, In: "body"},
			{Name: "introduced", Type: "string", Required: true, In: "body"},
			{Name: "fixed", Type: "string", Required: true, In: "body"},
		},
	},
	{
		ID: "record_acceptance_reading", Tier: TierB, Domain: "foundation",
		Description: "Record one reading of the decoupling acceptance (Foundation): ruler is the acceptance script's version, score n/10, items the status of items 1 to 10 in order (pass, fail or unmeasured), platform_commit the 40-character main commit read, read_at when. Appends foundation.acceptance.measured to the event log as the caller; starts, stops or refuses nothing. Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/bus/acceptance",
		Params: []Param{
			{Name: "ruler", Type: "integer", Required: true, In: "body"},
			{Name: "score", Type: "string", Required: true, In: "body"},
			{Name: "items", Type: "string[]", Required: true, In: "body"},
			{Name: "platform_commit", Type: "string", Required: true, In: "body"},
			{Name: "read_at", Type: "string", In: "body"},
		},
	},
	{
		ID: "record_guard_block", Tier: TierB, Domain: "foundation",
		Description: "Record one refusal by the agent guard (preflight.js): rule is the guard's kind (D10, nas, owner, approval, dev-services, shared-worktree, push-main, gitea-primary), session the session id, host the machine name, wall the guard's declared wall id (preflight.<id>), category what kind of call it refused (shell:git-push, a tool name). Never the command. Appends guard.block.recorded to the event log as the caller; starts, stops or refuses nothing. Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/bus/guard-blocks",
		Params: []Param{
			{Name: "rule", Type: "string", Required: true, In: "body"},
			{Name: "session", Type: "string", In: "body"},
			{Name: "host", Type: "string", In: "body"},
		},
	},
	{
		ID: "record_guard_hint", Tier: TierB, Domain: "foundation",
		Description: "Record one hint an agent hook gave (it told the session something and refused nothing): hint is the hook's name for the kind (lower case letters, digits and -), session the session id, host the machine name, hinted_at when the hook gave it (RFC 3339). Never the command. A repeat with the same hint, session, host and hinted_at is recorded once. Appends guard.hint.recorded to the event log as the caller; GET /api/v1/bus/guard-hints?days=N counts them by kind. Starts, stops or refuses nothing. Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/bus/guard-hints",
		Params: []Param{
			{Name: "hint", Type: "string", Required: true, In: "body"},
			{Name: "session", Type: "string", In: "body"},
			{Name: "host", Type: "string", In: "body"},
			{Name: "hinted_at", Type: "string", In: "body"},
		},
	},
	{
		ID: "record_checkup_coverage", Tier: TierB, Domain: "coordination",
		Description: "Record what one audit check read of one repository: item is the check (residual, comments, walls, homes, claims, landing), rule its script or rule version, repo and commit (40 hex) what it read, files_sha256 the sha256 of the enumerated paths sorted and joined by newlines, read how many files it read, excluded the [{glob, why}] it left out on purpose (at most 50), checked_at when it ran, session the session id. The platform lists the tree of repo@commit and reads the catalog universe itself to compute should; 503 when either is unreadable, and nothing is recorded. Appends checkup.coverage.recorded to the event log as the caller (the evaluation reading checkup_coverage); starts, stops or refuses nothing. Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/readings/checkup-coverage",
		Params: []Param{
			{Name: "item", Type: "string", Required: true, In: "body"},
			{Name: "rule", Type: "string", Required: true, In: "body"},
			{Name: "repo", Type: "string", Required: true, In: "body"},
			{Name: "commit", Type: "string", Required: true, In: "body"},
			{Name: "files_sha256", Type: "string", Required: true, In: "body"},
			{Name: "read", Type: "integer", Required: true, In: "body"},
			{Name: "excluded", Type: "array", In: "body"},
			{Name: "checked_at", Type: "string", Required: true, In: "body"},
			{Name: "session", Type: "string", In: "body"},
		},
	},
	{
		ID: "record_law_scan", Tier: TierB, Domain: "coordination",
		Description: "Record one law scanner run over one repository: scan is the scanner (debt, origin, label, clause_refs, words, owner_law, or a ui_ count of scripts/ui-blocks/scan.py), rule its definition version, repo and commit (40 hex) what it scanned, checked_at when it ran, session the session id, count the full number of places found, records the places [{file, line, clause?, kind?, ref?}] (all of them, or the first 2000 with truncated true); origin and label, which read a span of commits, may send since and until (RFC 3339, the span read, [since, until)), and the readout then places the record by since instead of checked_at. The platform adds the catalog universe's commit of the repository; 503 when the universe is unreadable, and nothing is recorded. Appends law.scan.recorded to the event log as the caller (the evaluation readings law_scan_<scan>); starts, stops or refuses nothing. Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/readings/law-scan",
		Params: []Param{
			{Name: "scan", Type: "string", Required: true, In: "body"},
			{Name: "rule", Type: "string", Required: true, In: "body"},
			{Name: "repo", Type: "string", Required: true, In: "body"},
			{Name: "commit", Type: "string", Required: true, In: "body"},
			{Name: "checked_at", Type: "string", Required: true, In: "body"},
			{Name: "session", Type: "string", In: "body"},
			{Name: "count", Type: "integer", Required: true, In: "body"},
			{Name: "records", Type: "array", Required: true, In: "body"},
			{Name: "truncated", Type: "boolean", In: "body"},
			{Name: "since", Type: "string", In: "body"},
			{Name: "until", Type: "string", In: "body"},
		},
	},
	{
		ID: "record_privilege_use", Tier: TierB, Domain: "foundation",
		Description: "Record one use of the Owner's privilege: the Owner stepped in to push work that lines waited on, or that no contract gave to anyone. what was pushed and why it was stuck (one line each, at most 300 characters); who defaults to owner; cause, when judged, is contract, owner_undecided or tool. Appends owner.privilege.used to the event log as the caller, which the evaluation readout counts per day (owner_privilege_uses); starts, stops or refuses nothing. Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/bus/privilege",
		Params: []Param{
			{Name: "what", Type: "string", Required: true, In: "body"},
			{Name: "stuck_because", Type: "string", Required: true, In: "body"},
			{Name: "who", Type: "string", In: "body"},
			{Name: "cause", Type: "string", In: "body"},
		},
	},
	{
		ID: "delete_pipeline_run", Tier: TierB, Domain: "delivery",
		Description: "Delete a terminal Tekton PipelineRun. Tier B; call the endpoint directly.",
		Method:      "DELETE", Pattern: "/api/v1/delivery/runs/{id}",
		Params: []Param{
			{Name: "id", Type: "string", Required: true, In: "path"},
			{Name: "ns", Type: "string", In: "query"},
		},
	},
	{
		ID: "gitops_sync_app", Tier: TierB, Domain: "delivery",
		Description: "Sync an Argo CD application to HEAD. " + prodAppNote,
		Method:      "POST", Pattern: "/api/v1/gitops/apps/{name}/sync",
		Params:   []Param{{Name: "name", Type: "string", Required: true, In: "path"}},
		Classify: classifyApp,
	},
	{
		ID: "gitops_rollback_app", Tier: TierB, Domain: "delivery",
		Description: "Roll an Argo CD application back to a previous revision. Tier B for every application, PROD included (decision #783): a rollback is the way back itself.",
		Method:      "POST", Pattern: "/api/v1/gitops/apps/{name}/rollback",
		Params: []Param{
			{Name: "name", Type: "string", Required: true, In: "path"},
			{Name: "revision", Type: "string", In: "body"},
		},
	},
	{
		ID: "rollout_restart_deployment", Tier: TierB, Domain: "foundation",
		Description: "Rollout-restart a Deployment. " + restartNote,
		Method:      "POST", Pattern: "/api/v1/cluster/workloads/rollout-restart",
		Params: []Param{
			{Name: "namespace", Type: "string", Required: true, In: "body"},
			{Name: "kind", Type: "string", Required: true, In: "body"},
			{Name: "name", Type: "string", Required: true, In: "body"},
		},
		Classify: func(_ context.Context, params map[string]any) Tier {
			return RestartTier(str(params["namespace"]))
		},
	},
	{
		ID: "scale_deployment", Tier: TierB, Domain: "foundation",
		Description: "Scale a Deployment. Tier B (LAW-6 二, decision #783: undone within a minute by scaling back; the record keeps the replicas before). Increasing replicas of the Deployment named daemon is tier X (D10) and cannot be requested; the direct endpoint still runs the TD-222 scale-up gate.",
		Method:      "POST", Pattern: "/api/v1/cluster/workloads/scale",
		Params: []Param{
			{Name: "namespace", Type: "string", Required: true, In: "body"},
			{Name: "kind", Type: "string", Required: true, In: "body"},
			{Name: "name", Type: "string", Required: true, In: "body"},
			{Name: "replicas", Type: "integer", Required: true, In: "body"},
		},
		Classify: classifyScale,
	},
	{
		ID: "delete_pod", Tier: TierB, Domain: "foundation",
		Description: "Delete a Pod. Tier B; call the endpoint directly.",
		Method:      "DELETE", Pattern: "/api/v1/cluster/workloads/pods/{namespace}/{name}",
		Params: []Param{
			{Name: "namespace", Type: "string", Required: true, In: "path"},
			{Name: "name", Type: "string", Required: true, In: "path"},
		},
	},
	{
		ID: "cordon_node", Tier: TierB, Domain: "foundation",
		Description: "Cordon a node so nothing new is scheduled on it. Tier B (LAW-6, #729: undone by uncordon_node in one call, nothing lost; running Pods stay).",
		Method:      "POST", Pattern: "/api/v1/cluster/nodes/{name}/cordon",
		Params: []Param{{Name: "name", Type: "string", Required: true, In: "path"}},
	},
	{
		ID: "label_node", Tier: TierB, Domain: "foundation",
		Description: "Set or remove bifrost.io/ labels of a node (only that prefix). Tier B (LAW-6: undone by calling again with the before values it returns, a key that was absent going in remove; running Pods stay, only later scheduling reads them).",
		Method:      "POST", Pattern: "/api/v1/cluster/nodes/{name}/labels",
		Params: []Param{
			{Name: "name", Type: "string", Required: true, In: "path"},
			{Name: "set", Type: "object", In: "body"},
			{Name: "remove", Type: "array", In: "body"},
		},
	},
	{
		ID: "uncordon_node", Tier: TierB, Domain: "foundation",
		Description: "Uncordon a node. Tier B (LAW-6, #729: undone by cordon_node in one call).",
		Method:      "POST", Pattern: "/api/v1/cluster/nodes/{name}/uncordon",
		Params: []Param{{Name: "name", Type: "string", Required: true, In: "path"}},
	},
	{
		// wall: action.drain_node law: LAW-6 guards: taking a node out of the cluster at this stage revoke: when hardware and network leave the Owner's list in LAW-6 二 reviewed: 2026-11-30 basis: wall_blocks blocks_as: action:drain_node
		ID: "drain_node", Tier: TierD, Domain: "foundation",
		Hardware:    true,
		Description: "Drain workloads off a node. Tier D.",
		Method:      "POST", Pattern: "/api/v1/cluster/nodes/{name}/drain",
		Params: []Param{
			{Name: "name", Type: "string", Required: true, In: "path"},
			{Name: "force", Type: "boolean", In: "body"},
			{Name: "delete_local_data", Type: "boolean", In: "body"},
			{Name: "grace_period_seconds", Type: "integer", In: "body"},
		},
	},
	{
		// wall: action.poweroff_compute_node law: LAW-6 guards: powering off a machine that is not the on-demand compute node revoke: when hardware and network leave the Owner's list in LAW-6 二 reviewed: 2026-12-04 basis: wall_blocks blocks_as: action:poweroff_compute_node
		ID: "poweroff_compute_node", Tier: TierD, Domain: "foundation",
		Hardware:    true,
		Classify:    classifyPowerOff,
		Description: "Drain a compute node and power it off. Tier B for the on-demand compute node (gpu-server: DaemonSets only, idle check first, wake_compute_node undoes it); tier D for any other node.",
		Method:      "POST", Pattern: "/api/v1/cluster/nodes/{name}/poweroff",
		Params: []Param{{Name: "name", Type: "string", Required: true, In: "path"}},
	},
	{
		// question:296: minimal entry so the route is catalogued; the owner line sets its final shape.
		ID: "restart_k3s_service", Tier: TierB, Domain: "foundation",
		Description: "Restart the k3s (control plane) or k3s-agent (worker) service of one node: one node at a time, after no land or deliver run is running (waits up to 2 min, else refuses), then verify the service is active and, on a control-plane node, the apiserver /readyz within 60 s.",
		Method:      "POST", Pattern: "/api/v1/cluster/nodes/{name}/restart-k3s",
		Params: []Param{{Name: "name", Type: "string", Required: true, In: "path"}},
	},
	{
		ID: "wake_compute_node", Tier: TierB, Domain: "foundation",
		Description: "Wake a compute node (Wake-on-LAN). Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/cluster/nodes/{name}/wake",
		Params: []Param{{Name: "name", Type: "string", Required: true, In: "path"}},
	},
	{
		ID: "trigger_cnpg_backup", Tier: TierB, Domain: "foundation",
		Description: "Create an on-demand CNPG backup. Tier B (LAW-6 二, decision #783: it only adds a backup).",
		Method:      "POST", Pattern: "/api/v1/cluster/postgres/backup",
		Params: []Param{},
	},
	{
		// wall: action.repair_cnpg_wal_store law: CORE-1 guards: the store the PROD database restores from revoke: never reviewed: 2026-11-30 basis: six-class:CORE-1.3, irreversible blocks_as: action:repair_cnpg_wal_store
		ID: "repair_cnpg_wal_store", Tier: TierD, Domain: "foundation",
		Description: "Repair the CNPG WAL object store and trigger a backup. Tier D. Does not delete Backup CRs.",
		Method:      "POST", Pattern: "/api/v1/cluster/postgres/wal-store/repair",
		Params: []Param{},
	},
	{
		ID: "trigger_data_clone", Tier: TierB, Domain: "payload",
		Description: "Clone bifrost_prod into a non-prod database. Tier B, as the clone schedule (LAW-6 七 ③, decision #783); a PROD database is never a target.",
		Method:      "POST", Pattern: "/api/v1/cluster/data-clone",
		Params: []Param{
			{Name: "source", Type: "string", Required: true, In: "body"},
			{Name: "targets", Type: "string[]", Required: true, In: "body"},
			{Name: "mode", Type: "string", In: "body"},
			{Name: "tables", Type: "string[]", In: "body"},
			{Name: "confirmation_token", Type: "string", Required: true, In: "body"},
			{Name: "confirm", Type: "boolean", Required: true, In: "body"},
		},
	},
	{
		ID: "market_data_heal", Tier: TierB, Domain: "payload",
		Description: "Execute Market Data doctor prescriptions at POST /api/v1/plugins/market-data/api/market/doctor/heal. Tier B; call that path directly. The wildcard plugin proxy is exempt from the catalog route ratchet.",
		Passthrough: true,
		Params: []Param{
			{Name: "dry_run", Type: "boolean", In: "body"},
			{Name: "finding_ids", Type: "string[]", In: "body"},
		},
	},
	{
		ID: "ib_reconnect", Tier: TierB, Domain: "payload",
		Description: "Reconnect the IB gateway (soft reconnect_all, D-IB-Heal L1). Tier B; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/plugins/ib-gateway/control/{action}",
		Params: []Param{},
	},
	{
		// wall: action.ib_mode law: CORE-1 guards: the IB gateway mode, the edge of trading (D10) revoke: never reviewed: 2026-11-30 basis: six-class:CORE-1.1 blocks_as: action:ib_mode
		ID: "ib_mode", Tier: TierC, Domain: "payload",
		Description: "Switch the IB gateway mode. Tier C.",
		Method:      "POST", Pattern: "/api/v1/plugins/ib-gateway/control/{action}",
		Params: []Param{{Name: "mode", Type: "string", Required: true, In: "body"}},
	},
	{
		// wall: action.ib_maintenance law: CORE-1 guards: IB gateway maintenance, the edge of trading (D10) revoke: never reviewed: 2026-11-30 basis: six-class:CORE-1.1 blocks_as: action:ib_maintenance
		ID: "ib_maintenance", Tier: TierC, Domain: "payload",
		Description: "Set IB gateway maintenance. Tier C.",
		Method:      "POST", Pattern: "/api/v1/plugins/ib-gateway/control/{action}",
		Passthrough: true,
		Params: []Param{
			{Name: "account_id", Type: "string", In: "body"},
			{Name: "enabled", Type: "boolean", In: "body"},
		},
	},
	{
		ID: "ib_self_heal", Tier: TierB, Domain: "payload",
		Description: "Toggle IB gateway self-heal. Tier B. PROD already runs this loop; call the endpoint directly.",
		Method:      "POST", Pattern: "/api/v1/plugins/ib-gateway/control/{action}",
		Passthrough: true,
		Params:      []Param{{Name: "enabled", Type: "boolean", In: "body"}},
	},
	{
		// wall: action.unifi_client_fixed_ip law: LAW-6 guards: the home network revoke: when hardware and network leave the Owner's list in LAW-6 二 reviewed: 2026-11-30 blocks_as: action:unifi_client_fixed_ip
		ID: "unifi_client_fixed_ip", Tier: TierD, Domain: "foundation",
		Hardware:    true,
		Description: "Set a UniFi client's fixed IPv4 address and host name, then verify the saved record. Tier D; Owner approval in Console required.",
		Method:      "POST", Pattern: "/api/v1/network/clients/fixed-ip",
		Params: []Param{
			{Name: "mac", Type: "string", In: "body", Required: true},
			{Name: "ip", Type: "string", In: "body", Required: true},
			{Name: "name", Type: "string", In: "body", Required: true},
		},
	},
	{
		// wall: action.unifi_firewall_apply law: LAW-6 guards: the home network firewall revoke: when hardware and network leave the Owner's list in LAW-6 二 reviewed: 2026-11-30 blocks_as: action:unifi_firewall_apply
		ID: "unifi_firewall_apply", Tier: TierD, Domain: "foundation",
		Hardware:    true,
		Description: "Apply the UniFi firewall policy. Tier D.",
		Method:      "POST", Pattern: "/api/v1/network/firewall/apply",
		Params: []Param{{Name: "include_default_deny", Type: "boolean", In: "body"}},
	},
	{
		ID: "sweep_failed_backups", Tier: TierB, Domain: "foundation",
		Description: "Delete expired failed CNPG Backup CRs. Tier B: a failed backup holds nothing to restore.",
		Method:      "POST", Pattern: "/api/v1/cluster/postgres/backups/sweep-failed",
		Params: []Param{},
	},
	{
		ID: "ensure_bifrost_namespaces", Tier: TierB, Domain: "foundation",
		Description: "Create the named namespaces that do not exist yet; existing ones are left as they are. names is required and every name must be listed under bifrost_namespaces in this platform's config (bifrost-trade-infra k8s/overlays/platform-*/config/clusters.yaml), which also carries legacy names nobody uses. Tier B (LAW-6 二, decision #783: it only adds a declared namespace, deleted back to undo); the platform runs it, because the execution card may not create a Namespace.",
		Method:      "POST", Pattern: "/api/v1/cluster/namespaces/ensure-bifrost",
		Params: []Param{{Name: "names", Type: "string[]", Required: true, In: "body"}},
	},
	{
		ID: "update_data_clone_schedule", Tier: TierB, Domain: "payload",
		Description: "Update the data-clone schedule. Tier B (LAW-6, #729: undone by setting the previous schedule back; the schedule runs no clone itself).",
		Method:      "PUT", Pattern: "/api/v1/cluster/data-clone/schedule",
		Passthrough: true,
		Params: []Param{
			{Name: "enabled", Type: "boolean", In: "body"},
			{Name: "interval", Type: "string", In: "body"},
			{Name: "source", Type: "string", In: "body"},
			{Name: "targets", Type: "string[]", In: "body"},
			{Name: "mode", Type: "string", In: "body"},
			{Name: "tables", Type: "string[]", In: "body"},
		},
	},
	{
		// wall: action.market_data_delete law: CORE-1 guards: deleting market data revoke: never reviewed: 2026-11-30 basis: six-class:CORE-1.3 blocks_as: action:market_data_delete
		ID: "market_data_delete", Tier: TierC, Domain: "payload",
		Description: "Delete a Market Data plugin API resource. Tier C. path is the suffix after /plugins/market-data/api/.",
		Method:      "DELETE", Pattern: "/api/v1/plugins/market-data/api/*",
		Params: []Param{{Name: "path", Type: "string", Required: true, In: "path"}},
	},
	{
		// wall: action.deploy_host_binary law: LAW-6 guards: what runs on the hosts outside the cluster revoke: when host deploys have run without a failed or rolled-back update for a month, review whether one card per deploy still pays reviewed: 2026-12-03 blocks_as: action:deploy_host_binary
		ID: DeployHostBinaryAction, Tier: TierC, Domain: "foundation",
		Hardware:    true,
		Description: "Deploy one signed build of a component to a host outside the cluster (the Mac minis' operator plane). Tier C. host is primary or standby, component operator-plane, version the build's 12-character commit and digest its sha256, which must be the first layer of the build the registry holds for that version (checked when the card is created). The platform only records the desired version (host.deploy.desired); the host pulls the build, verifies its signature, swaps and restarts it, and rolls back on its own when the new build does not come up. Undo: the same action with the previous version. GET /api/v1/hosts/{host}/desired shows desired, running and converged.",
		Params: []Param{
			{Name: "host", Type: "string", Required: true, In: "body"},
			{Name: "component", Type: "string", Required: true, In: "body"},
			{Name: "version", Type: "string", Required: true, In: "body"},
			{Name: "digest", Type: "string", Required: true, In: "body"},
		},
	},
	{
		ID: "plan_manifest", Tier: TierB, Effect: EffectNone, Domain: "approvals",
		Description: "Render a git path and return a plan id. Tier B. The plan runs as the fixed apply pipeline in plan mode.",
		Method:      "POST", Pattern: "/api/v1/actuation/manifests/plan",
		Params: []Param{
			{Name: "repo", Type: "string", Required: true, In: "body"},
			{Name: "path", Type: "string", Required: true, In: "body"},
			{Name: "commit", Type: "string", Required: true, In: "body"},
		},
		Classify: classifyPlanManifest,
	},
	{
		// wall: action.apply_manifest law: CORE-1 guards: a manifest applied to a namespace the actuation policy puts at C (PROD, data and the rest it names) revoke: never reviewed: 2026-11-30 basis: wall_blocks blocks_as: action:apply_manifest
		ID: "apply_manifest", Tier: TierC, Domain: "approvals",
		Description: "Apply a completed manifest plan. Tier is the highest namespace in the plan. A rendered daemon Deployment is tier X and cannot be requested. Does not prune.",
		Method:      "POST", Pattern: "/api/v1/actuation/manifests/apply",
		Params: []Param{
			{Name: "plan_id", Type: "string", Required: true, In: "body"},
		},
		Classify: classifyApply,
	},
	{
		ID: "create_job_from_cronjob", Tier: TierB, Domain: "approvals",
		Description: "Create one Job from a CronJob, the same shape as kubectl create job --from. Denied namespaces are refused. PROD business namespaces and data are tier C.",
		Method:      "POST", Pattern: "/api/v1/actuation/jobs/from-cronjob",
		Params: []Param{
			{Name: "namespace", Type: "string", Required: true, In: "body"},
			{Name: "cronjob", Type: "string", Required: true, In: "body"},
		},
		Classify: classifyJob,
	},
	{
		ID: "delete_finished_jobs", Tier: TierB, Domain: "approvals",
		Description: "Delete Jobs that are Complete or Failed, and finished probe Pods. Tier B. Provide names or label_selector.",
		Method:      "POST", Pattern: "/api/v1/actuation/jobs/delete-finished",
		Params: []Param{
			{Name: "namespace", Type: "string", Required: true, In: "body"},
			{Name: "names", Type: "string[]", In: "body"},
			{Name: "label_selector", Type: "string", In: "body"},
		},
	},
	{
		ID: "run_probe_pod", Tier: TierB, Domain: "approvals",
		Description: "Run a short-lived probe Job from an allow-listed image. The data namespace is tier B (decision #783); bifrost-stg and bifrost-prod stay C (CORE-1 一). env_from is limited to the namespaces in the actuation policy.",
		Method:      "POST", Pattern: "/api/v1/actuation/probes",
		Params: []Param{
			{Name: "namespace", Type: "string", Required: true, In: "body"},
			{Name: "image", Type: "string", Required: true, In: "body"},
			{Name: "command", Type: "string[]", Required: true, In: "body"},
			{Name: "args", Type: "string[]", In: "body"},
			{Name: "env_from", Type: "string", In: "body"},
			{Name: "timeout_seconds", Type: "integer", In: "body"},
		},
		Classify: classifyProbe,
	},
	{
		// wall: action.agentrt_rule_approve law: CORE-1 guards: a signed rule taking effect without its signature revoke: never reviewed: 2026-11-30 basis: six-class:CORE-1.5 blocks_as: action:agentrt_rule_approve
		ID: "agentrt_rule_approve", Tier: TierD, Domain: "approvals",
		Description: "Approve a capacity change of an agent runtime rule: the proposed next version (rule_proposed) takes effect without the Owner's signature, recorded with this approval (rule_approved). Tier D: only the Owner approves on the Console. " +
			"Request and approve on the PROD platform at ops.bifrost.lan. PROD only (env: prod); rule_id, rule_version and text_artifact_id name the draft exactly as rule_proposed recorded it. " +
			"Refused when created unless the draft exists, is the rule's next version and changes only capacity fields within their ceilings: the values of the tuning rule (the rule kinds of the dispatch lane, which also had such fields, were retired on 2026-11-15); anything else, including the validity, still needs the Owner's signature. " +
			"The card shows each changed field's old and new value. One open request per rule_id. The executor checks the draft again under the rule's lock; the same approval again is idempotent.",
		Params: []Param{
			{Name: "env", Type: "string", Required: true, In: "body"},
			{Name: "rule_id", Type: "string", Required: true, In: "body"},
			{Name: "rule_version", Type: "integer", Required: true, In: "body"},
			{Name: "text_artifact_id", Type: "string", Required: true, In: "body"},
		},
	},
	{
		// wall: action.law_amend law: LAW-6 guards: a change of law revoke: when a change of law is no longer the Owner's to approve (LAW-6 二 1) reviewed: 2026-11-30 basis: wall_blocks blocks_as: action:law_amend
		ID: LawAmendAction, Tier: TierD, Domain: "plan",
		Description: "Change one law: add, amend or repeal it, with the measurable standards it is judged by. Tier D: only the Owner approves. " +
			"The platform runs nothing; the approved card is that version of the law and is never edited (a new version is a new card). approval.card.executed announces it; read the card at its ref. " +
			"op is add, amend or repeal; law is the law's number, or for the laws before round 2 their code (LAW-1 to LAW-13, CORE-1) (empty for add: the plan domain numbers it and codes it by level: DAO for 0, CORE for 1, LAW for 2, ZONE for 3, each counting on its own; rows 1 to 85 have no code); before and after are the text before and after (before empty for add, after empty for repeal); " +
			"standards is a list of {id, standard, measure}, at least one for add and amend; revert says how to undo it. " +
			"op repeal_many repeals several laws on one card: repeals is a list of {law, before, reason} (before is the law's text as it stands; reason why it goes), and law, before, after and standards stay empty. " +
			"op purge deletes repealed laws for good, with repeals in the same form (each law must be repealed; before is its text as it stands); the register keeps only a tombstone with the number and approval ids. A law repealed seven days ago is deleted without a card. " +
			"op add_many adds up to 15 laws on one card, none of them enforced yet: adds is a list of {after, standards, frame}, each read as an add card, numbered in order; law, before, after, standards and frame stay empty. " +
			"op amend_many amends up to 15 laws on one card, none turning enforcement on: amends is a list of {law, before, after, standards, frame}, each read and checked as an amend card. " +
			"add and amend carry frame (法的框架 v1): {level 0-4, scope, subject, modality 必须|禁止|允许, condition, parent, depends_on, supersedes, distinct_from, executor, enforcement, evidence, expires_on, review {by, at, verdict 可量}}; what each level needs is checked at creation, with conflicts, duplicates, dependencies and the parent against the register.",
		Params: []Param{
			{Name: "op", Type: "string", Required: true, In: "body"},
			{Name: "law", Type: "string", In: "body"},
			{Name: "before", Type: "string", In: "body"},
			{Name: "after", Type: "string", In: "body"},
			{Name: "standards", Type: "array", In: "body"},
			{Name: "repeals", Type: "array", In: "body"},
			{Name: "adds", Type: "array", In: "body"},
			{Name: "amends", Type: "array", In: "body"},
			{Name: "frame", Type: "json", In: "body"},
			{Name: "revert", Type: "string", Required: true, In: "body"},
		},
	},
	{
		// wall: action.owner_decision law: LAW-6 guards: a decision kept as the Owner's revoke: when the Owner's decisions are kept as records another way (LAW-6 三) reviewed: 2026-11-30 basis: wall_blocks blocks_as: action:owner_decision
		ID: OwnerDecisionAction, Tier: TierD, Domain: "approvals",
		Description: "Keep one decision of the Owner as a record (ISSUE-105). Tier D: only the Owner approves. The platform runs nothing; the approved card is the record, never edited. " +
			"items is the exact list of changes the decision covers (wall numbers such as wall:106, action ids, commits), at most 200; law is the law it rests on (LAW-k or CORE-1); " +
			"source is where he said it (an owner_said message id or a thread); text says in plain words what he decides; revert how to undo it. " +
			"A line acting on it cites the card number (#n) in its commit and finds the executed decisions naming an item with GET /api/v1/approvals?item=<item>.",
		Params: []Param{
			{Name: "items", Type: "array", Required: true, In: "body"},
			{Name: "law", Type: "string", Required: true, In: "body"},
			{Name: "source", Type: "string", Required: true, In: "body"},
			{Name: "text", Type: "string", Required: true, In: "body"},
			{Name: "revert", Type: "string", Required: true, In: "body"},
		},
	},
	{
		// wall: action.owner_run_command law: CORE-1 guards: a command run on a host revoke: never reviewed: 2026-11-30 basis: wall_blocks blocks_as: action:owner_run_command
		ID: "owner_run_command", Tier: TierD, Runner: RunnerOwner, Domain: "approvals",
		Classify:    classifyOwnerRun,
		Description: "Approve an exact shell command. Tier D. The platform does not execute it. While D10 is locked, a command that names a no_d10_paths file is tier X and refused. runner owner (default): the approval stays approved until scripts/owner/owner-run.sh <id> claims it and posts the result. runner host: the out-of-band executor claims it. host (a machine name such as mac-pro or mini-1, only with runner host): the card runs on that machine's own executor, and only with a ticket, which the Owner's one-time code earns; without a ticket nobody claims it. Commands applying paths covered by policy are refused; request plan_manifest then apply_manifest instead. Exit code 75 means \"not now, wrote nothing\": the card goes back to the queue and reruns on backoff for up to 30 minutes after the decision (never past its deadline), then fails with a wait-timeout error. Exit 75 only if this run has written nothing; after any write, exit with another code. Any other non-zero exit fails the card (see OWNER_RUN_CARDS.md in the approvals package).",
		Params: []Param{
			{Name: "command", Type: "string", Required: true, In: "body"},
			{Name: "reason", Type: "string", Required: true, In: "body"},
			{Name: "runner", Type: "string", In: "body"},
			{Name: "host", Type: "string", In: "body"},
		},
	},
}

func classifyPipeline(_ context.Context, params map[string]any) Tier {
	if ProdPipeline(str(params["name"])) {
		// wall: action.start_pipeline_run.c law: CORE-1 guards: a release to PROD; platform PROD passes on the signed policy revoke: never reviewed: 2026-11-30 basis: six-class:CORE-1.4 blocks_as: action:start_pipeline_run
		return TierC
	}
	return TierB
}

func classifyApp(_ context.Context, params map[string]any) Tier {
	if ProdApp(str(params["name"])) {
		// wall: action.gitops_sync_app.c law: CORE-1 guards: syncing a PROD application; those the signed policy names pass on it revoke: never reviewed: 2026-11-30 basis: six-class:CORE-1.4 blocks_as: action:gitops_sync_app
		return TierC
	}
	return TierB
}
