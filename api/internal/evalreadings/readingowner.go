package evalreadings

import "strings"

// readingOwners is whose thing each reading measures, as a domain id of
// config/domain-ownership.json, by name; a key ending in _ is every name that
// starts with it, the longest key first. It is the reading's owner, not the
// domain label some rows carry (whose share of the reading a row is).
var readingOwners = map[string]string{
	"action_rollback_declared_ratio": "approvals",
	"agent_actions":                  "approvals",
	"agent_actions_":                 "approvals",
	"alert_activations":              "coordination",
	"approvals_":                     "approvals",
	"ask_":                           "coordination",
	"audit_conclusions":              "audit",
	"auto_mode_denials":              "owner",
	"brief_block_reads":              "ui",
	"buffer_":                        "approvals",
	"bus_":                           "coordination",
	"capability_misses":              "station",
	"catalog_":                       "foundation",
	"checkup_coverage":               "audit",
	"ci_":                            "verification",
	"ci_reask_":                      "ui",
	"ci_reply_":                      "ui",
	"compute_":                       "compute",
	"console_":                       "ui",
	"delivery_":                      "delivery",
	"domain_edge_":                   "coordination",
	"evaluation_":                    "coordination",
	"guard_":                         "foundation",
	"land_":                          "verification",
	"lane_":                          "lineage",
	"law_":                           "plan",
	"law_scan_ui_":                   "ui",
	"ledger_":                        "approvals",
	"line_ci_":                       "verification",
	"line_guard_":                    "foundation",
	"line_out_of_domain":             "foundation",
	"line_out_of_domain_":            "foundation",
	"line_owner_":                    "approvals",
	"line_rollbacks":                 "delivery",
	"line_unknown_share":             "coordination",
	"line_wall_":                     "verification",
	"main_advances":                  "verification",
	"main_to_":                       "delivery",
	"map_":                           "foundation",
	"maturity_level":                 "plan",
	"mcp_":                           "foundation",
	"metric_":                        "coordination",
	"nodes_":                         "compute",
	"owner_":                         "approvals",
	"owner_thread_messages":          "plan",
	"plan_":                          "approvals",
	"post_release_":                  "delivery",
	"probe_":                         "foundation",
	"prod_":                          "delivery",
	"progress_":                      "ui",
	"prometheus_":                    "coordination",
	"ready_":                         "verification",
	"review_age_days":                "approvals",
	"server_assembly_bypass":         "assembly",
	"skill_":                         "station",
	"stg_":                           "delivery",
	"ui_":                            "ui",
	"wall_":                          "verification",
	"wall_tier_mismatch":             "foundation",
}

// readingOwner is the domain of a reading, "" when the table has none.
func readingOwner(name string) string {
	if d, ok := readingOwners[name]; ok {
		return d
	}
	for p := name; ; {
		i := strings.LastIndexByte(strings.TrimSuffix(p, "_"), '_')
		if i < 0 {
			return ""
		}
		p = name[:i+1]
		if d, ok := readingOwners[p]; ok {
			return d
		}
	}
}

// withOwners sets each reading's OwnerDomain, in place.
func withOwners(list []Reading) []Reading {
	for i := range list {
		list[i].OwnerDomain = readingOwner(list[i].Name)
		m := readingMeanings[list[i].Name]
		list[i].Definition.Means, list[i].Definition.Category = m.means, m.category
	}
	return list
}

// readingMeaning is what a reading tells a person in one plain sentence, and
// the category it sorts under in its domain (the Lobby's Sources cards).
type readingMeaning struct{ means, category string }

// readingMeanings is each reading's meaning by its exact name. The line of
// the reading's domain (readingOwners) writes its own rows; nothing else here
// reads them, so a row changes no number (task m_01M9K0DHQNH7M31E1WP0ZHQMTN).
var readingMeanings = map[string]readingMeaning{}
