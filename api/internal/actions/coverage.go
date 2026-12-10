package actions

import (
	"sort"
	"strings"
)

// exemptionReason is why a write route is intentionally outside the catalog.
// An empty reason means the route is not exempt.
func exemptionReason(method, route string) string {
	return exemptions[routeKey(method, route)]
}

// covers reports whether a write route is the direct endpoint of a catalog action.
func covers(method, route string) bool {
	key := routeKey(method, route)
	for _, a := range catalog {
		if a.Method == "" || a.Pattern == "" {
			continue
		}
		if routeKey(a.Method, a.Pattern) == key {
			return true
		}
	}
	return false
}

// MountedRoute is one route the router serves.
type MountedRoute struct{ Method, Pattern string }

// CheckCovered compares the mounted routes with the action catalog and the
// exemption list: a write route in neither, an exemption that is not mounted,
// a catalogued action whose route is not mounted. It returns one line per
// problem and the number of write routes it saw; platform-api logs the lines
// at start, and the route ratchet test fails on any (moved here 2026-11-22 so
// the assembly calls it instead of a test reaching these names).
func CheckCovered(routes []MountedRoute) (problems []string, writes int) {
	seen := map[string]bool{}
	for _, r := range routes {
		switch strings.ToUpper(r.Method) {
		case "POST", "PUT", "PATCH", "DELETE":
		default:
			continue
		}
		writes++
		key := routeKey(r.Method, r.Pattern)
		seen[key] = true
		if covers(r.Method, r.Pattern) || exemptionReason(r.Method, r.Pattern) != "" {
			continue
		}
		problems = append(problems, "write route "+key+" is neither in the action catalog nor on the exemption list")
	}
	keys := make([]string, 0, len(exemptions))
	for k := range exemptions {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		if !seen[k] {
			problems = append(problems, "exemption "+k+" is not a live route: delete it or fix the pattern")
		}
	}
	for _, a := range catalog {
		if a.Method == "" || a.Pattern == "" {
			continue
		}
		if !seen[routeKey(a.Method, a.Pattern)] {
			problems = append(problems, "catalog action "+a.ID+" route "+a.Method+" "+a.Pattern+" is not mounted")
		}
	}
	return problems, writes
}

func routeKey(method, route string) string {
	route = strings.TrimSuffix(route, "/")
	route = strings.ReplaceAll(route, "{*}", "*")
	return strings.ToUpper(method) + " " + route
}

func exempt(reason string, keys ...string) {
	for _, k := range keys {
		exemptions[k] = reason
	}
}

var exemptions = map[string]string{}

func init() {
	exempt("authentication workflow: an existing Ops Admin receives a short-lived grant for one native Harness; issuance changes no cluster resources",
		"POST /api/v1/harness-preview/grants",
	)
	exempt("owner question workflow, not a catalog action",
		"POST /api/v1/questions",
		"POST /api/v1/questions/{id}/answer",
		"POST /api/v1/questions/{id}/withdraw",
		"POST /api/v1/questions/{id}/ack",
	)
	exempt("Console web push: an admin registers or removes the device the Owner's notifications go to, or sends it a test; forwarded to the alert relay, changes no cluster resource",
		"POST /api/v1/notify/webpush/subscriptions",
		"DELETE /api/v1/notify/webpush/subscriptions",
		"POST /api/v1/notify/webpush/test",
	)
	exempt("reads the level a request with these params would get; POST only because params can be a manifest or a command; creates and writes nothing",
		"POST /api/v1/actions/{id}/classify",
	)
	exempt("a line's own ledger entry (goal, standard, item or note) as its next version: information other lines and the Owner read, which grants nothing and starts nothing; only a thread that sits the line writes it; not a cluster write",
		"PUT /api/v1/agentrt/ledger/entry",
	)
	exempt("a line's own items moved to another line's ledger (5-approvals/I43): each copied to the next free id there and its own next version naming the copy; information other lines and the Owner read, which grants nothing and starts nothing; only a thread that sits the items' line moves them; not a cluster write",
		"POST /api/v1/agentrt/ledger/move",
	)
	exempt("a user's own choice of how large a brief widget is drawn (BRIEF-SPEC 5d): a preference only that user reads back, which grants nothing and starts nothing; not a cluster write",
		"PUT /api/v1/agentrt/brief/sizes",
	)
	exempt("a user's own list of the widgets a brief summary shows (BRIEF-SPEC 5f): a preference only that user reads back, which grants nothing and starts nothing; not a cluster write",
		"PUT /api/v1/agentrt/brief/pages",
	)
	exempt("the last answers of the hourly check of the brief's widgets against their sources: a reading, which grants nothing and starts nothing; not a cluster write",
		"PUT /api/v1/agentrt/brief/checks",
	)
	exempt("a widget of the brief that is a form alone, put in, changed or taken out by an agent: it shows a reading anyone here may read, grants nothing and starts nothing, and is undone by a call; not a cluster write",
		"POST /api/v1/agentrt/brief/widgets",
	)
	exempt("approval workflow, not a catalog action",
		"POST /api/v1/approvals",
		"POST /api/v1/approvals/{id}/approve",
		"POST /api/v1/approvals/{id}/reject",
		"POST /api/v1/approvals/{id}/resolve",
		"POST /api/v1/approvals/{id}/withdraw",
		"POST /api/v1/approvals/{id}/ticket",
		"POST /api/v1/approvals/claim",
		"POST /api/v1/approvals/{id}/heartbeat",
		"POST /api/v1/approvals/{id}/result",
	)
	exempt("agent runtime artifacts (design v5 §5.2): the store records an upload with its event in one transaction; not a cluster write",
		"PUT /api/v1/agentrt/artifacts/{id}",
	)
	exempt("agent runtime proposals and controls (design v5 §5.2): runtime state the store writes with its events in one transaction; a proposal starts nothing by itself (a mission waits for a signed standing envelope or the Owner, a task for the controller to ready it, a plan change outside the standing authorization and a plan's first import for the Owner's decision card; PV1 adopt_plan_view uses the same plan/proposals decision path), a note on an architecture row only adds words beside the tick its done rule decides, a control only stops or pauses work, and only the Owner (admin) lifts one, a withdrawal only cancels the proposer's own tasks that have not started; not a cluster write",
		"POST /api/v1/agentrt/messages",
		"POST /api/v1/agentrt/messages/ack",
		"POST /api/v1/agentrt/controls",
		"DELETE /api/v1/agentrt/controls/{id}",
		"POST /api/v1/agentrt/plan/proposals",
		"POST /api/v1/agentrt/plan/imports",
		"POST /api/v1/agentrt/plan/{id}/notes",
	)
	exempt("agent runtime external work (W-31 PV1): registration and observations are runtime records the store writes with their events in one transaction; they grant no execution authority and cannot verify or complete work; not a cluster write",
		"POST /api/v1/agentrt/external-work",
		"POST /api/v1/agentrt/external-work/{id}/events",
	)
	exempt("agent runtime rules (design v5 §5.2): a rule takes effect only with the Owner's signature over its exact text, checked against the compiled-in key in the runtime's own namespace, or as a tightening the store proves by comparing it with the version before; check and proposals start nothing; runtime state the store writes with its events in one transaction; not a cluster write",
		"POST /api/v1/agentrt/rules/{rule_id}/check",
		"POST /api/v1/agentrt/rules/{rule_id}/proposals",
		"POST /api/v1/agentrt/rules/{rule_id}/sign",
		"POST /api/v1/agentrt/rules/{rule_id}/tighten",
	)
	exempt("what the Owner says (his choice of automatic collection): the session hook posts the Owner's own messages from a transcript with a reporter token; each is recorded once as owner_said, information for the legislation and audit lines that grants nothing and starts nothing; not a cluster write",
		"POST /api/v1/agentrt/owner-said",
	)
	exempt("a find_capability search that found nothing (station, #brief services-gaps): the platform MCP server posts the words with the harness and session; each is recorded once as capability_missed, information for station's capability directory that grants nothing and starts nothing; not a cluster write",
		"POST /api/v1/agentrt/capability-misses",
	)
	exempt("the live session stream (ledger 8-2-comm-desk/I26): a machine's session hook posts each session's new transcript lines, redacted on the machine, with a reporter token; kept in platform-api's memory only, the last lines of each session, read by the Owner; grants nothing and starts nothing; not a cluster write",
		"POST /api/v1/agentrt/said-stream",
	)
	exempt("the memory store (LAW-18 一、六): an agent writes its domain's lessons and judgements, each a new memory_written version only when it changes; information for the agents that read it, which grants nothing and starts nothing; not a cluster write",
		"POST /api/v1/agentrt/memories",
	)
	exempt("the memory store's s4 count (LAW-18): a machine reports how many of its own memory files have no entry, one memory_local_counted record per report; information for the workshop and audit lines that grants nothing and starts nothing; not a cluster write",
		"POST /api/v1/agentrt/memories/local-counts",
	)
	exempt("the memory store's s2 count (LAW-18): a session's hook reports, per turn, how often the reply said it noted something and how many of those wrote into no home, one memory_noted_counted record per turn; information for the workshop and audit lines that grants nothing and starts nothing; not a cluster write",
		"POST /api/v1/agentrt/memories/noted-counts",
	)
	exempt("a law's text kept by the legislation line and judged by the audit line (LAW-20 三): a text version is a new version of a law in force, refused for the 道 and the fundamental law and without the eight-item table, the frame and standards carried over; a verdict of meaning_changed reverts the version; only a plan seat writes a version and only an audit seat a verdict; grants nothing and starts nothing; not a cluster write",
		"POST /api/v1/agentrt/laws/{code}/text",
		"POST /api/v1/agentrt/laws/{code}/text/{version}/verdict",
	)
	exempt("who cites each law (LAW-20 三): the daily checkup posts the places citing each law on the map's universe, kept as law_citers_indexed only when they change; the letters to the citing domains are the controller's; information that grants nothing and starts nothing; not a cluster write",
		"POST /api/v1/agentrt/laws/citers",
	)
	exempt("where the Owner's complaints, pains and needs go: the legislation line records the issues it drew from what he said, each a new owner_issue version only when it changes; information for the legislation, administration and audit lines that grants nothing and starts nothing; not a cluster write",
		"POST /api/v1/agentrt/owner-issues",
	)
	exempt("agent runtime sign-off (W-31 2.5, ISSUE-3): only the Owner (admin) records his sign-off on a plan step whose done rule waits on it; the store writes the event in one transaction, a second press answers the first, and at most the step moves on the controller's next rules pass; not a cluster write",
		"POST /api/v1/agentrt/plan/{id}/signoff",
	)
	exempt("event bus gate-git (bus/RULES.md §8, step 1, 2026-11-16): Gitea's push webhook, authenticated by the HMAC-SHA256 of the raw body under BUS_GITEA_HOOK_SECRET (503 without it, 401 on a bad signature); it can only append git.main.advanced for a watched repository's main to the event log, once per commit, and starts nothing by itself; not a cluster write",
		"POST /api/v1/bus/hooks/gitea",
	)
	exempt("unclassified by LANE-B1: evidence, queue, or checklist — not a cluster write",
		"POST /api/v1/audit/append",
		"PUT /api/v1/lineage/thread-title",
		"PUT /api/v1/lineage/transcript-title",
		"POST /api/v1/agent/threads/heartbeat",
		"POST /api/v1/agent/hosts/heartbeat",
		"POST /api/v1/agent/governance/skill-runs",
		"POST /api/v1/telemetry/attention-mute",
	)
	exempt("unclassified by LANE-B1: delivery supply-chain writes that are not pipeline start/delete",
		"POST /api/v1/delivery/supply-chain/mirror-sync",
		"POST /api/v1/delivery/supply-chain/dockerfile-configmaps/refresh",
	)
	exempt("unclassified by LANE-B1: wildcard plugin proxy. market_data_heal (tier B) is the catalogued heal path; DELETE is market_data_delete (tier C)",
		"POST /api/v1/plugins/market-data/api/*",
		"POST /api/v1/plugins/flex-query/api/*",
	)
	exempt("unclassified by LANE-B1: dev-session control. D10 still refuses daemon scale-up inside that handler",
		"POST /api/v1/dev-sessions/{name}/control",
	)
	exempt("unclassified by LANE-B1: ops-agent alertmanager receiver",
		"POST /api/v1/ops-agent/alertmanager",
	)
	exempt("unclassified by LANE-B1: operator-plane patrol writes",
		"PUT /api/v1/patrol/skills/{id}/enable",
		"POST /api/v1/patrol/trigger/{id}",
		"POST /api/v1/patrol/webhook/{event}",
	)
}
