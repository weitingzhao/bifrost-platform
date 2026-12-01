package lawstore

import "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"

// Legislation's part of the event vocabulary: the register of laws, a purged
// law's tombstone, what the Owner said and the issues drawn from it. Moved
// from planstore/vocab.go on 2026-11-30 with the code that writes them; they
// are still registered under plan, the legislation domain's id, in
// bus/registry/ledger/types.yaml (TestLawVocabularyIsRegistered).

// lawTypes are legislation's event types.
var lawTypes = []string{
	// The register of laws (lawregister.go, 2026-11-23; migration 0044).
	"law_recorded",
	// A purged law's tombstone (lawpurge.go; migration 0047).
	"law_purged",
	// What the Owner said in a thread, recorded once (ownersaid.go; migration 0048).
	"owner_said",
	// One thing the Owner keeps saying and where it goes (ownerissue.go; migration 0050).
	"owner_issue",
	// The audit line's verdict on a law's text version (lawtext.go; migration 0053).
	"law_text_verdict",
	// The places citing each law, as the daily checkup computed them (lawcite.go; migration 0054).
	"law_citers_indexed",
	// The letters sent to the domains citing a law that was recorded (lawcite.go; migration 0054).
	"law_citers_notified",
}

func field(name string, kind eventlog.Kind, optional bool) eventlog.Field {
	return eventlog.Field{Name: name, Kind: kind, Optional: optional}
}

// lawBodies is the closed body of each of legislation's event types.
var lawBodies = map[string][]eventlog.Field{
	"owner_said": {field("message_id", eventlog.Str, false), field("transcript", eventlog.Str, false), field("said_at", eventlog.Str, false),
		field("text", eventlog.Str, false), field("thread", eventlog.Str, true), field("host", eventlog.Str, true), field("harness", eventlog.Str, true),
		field("truncated", eventlog.Bool, true)},
	"owner_issue": {field("issue", eventlog.Str, false), field("version", eventlog.Int, false), field("title", eventlog.Str, false),
		field("kinds", eventlog.IDs, false), field("action", eventlog.Str, false), field("detail", eventlog.Str, false),
		field("status", eventlog.Str, false), field("evidence", eventlog.IDs, false), field("times", eventlog.Int, false),
		field("first_at", eventlog.Str, false), field("last_at", eventlog.Str, false), field("to", eventlog.Str, true),
		field("law_ref", eventlog.Str, true), field("gap", eventlog.Str, true), field("quotes", eventlog.IDs, true),
		field("law_in_force_at", eventlog.Str, true), field("round", eventlog.Int, true), field("laws", eventlog.IDs, true),
		field("lower_fixed_at", eventlog.Str, true), field("lower_fix", eventlog.Str, true)},
	"law_purged": {field("law", eventlog.Str, false), field("events", eventlog.Int, false), field("reason", eventlog.Str, false),
		field("repealed_at", eventlog.Str, false), field("approval_ids", eventlog.IDs, true), field("code", eventlog.Str, true)},
	"law_recorded": {field("law", eventlog.Str, false), field("version", eventlog.Int, false), field("op", eventlog.Str, false),
		field("text", eventlog.Str, false), field("status", eventlog.Str, false), field("source", eventlog.Str, false),
		field("said_on", eventlog.Str, true), field("where", eventlog.Str, true), field("enforced_by", eventlog.Str, true),
		field("old_wording", eventlog.Str, true), field("approval_id", eventlog.Str, true), field("standards", eventlog.Any, true),
		field("frame", eventlog.Any, true), field("code", eventlog.Str, true), field("maintenance", eventlog.Any, true)},
	"law_text_verdict": {field("law", eventlog.Str, false), field("code", eventlog.Str, false), field("version", eventlog.Int, false),
		field("verdict", eventlog.Str, false), field("by", eventlog.Str, false), field("note", eventlog.Str, true)},
	"law_citers_indexed": {field("commit_set", eventlog.Any, false), field("checked_at", eventlog.Str, false), field("citers", eventlog.Any, false),
		field("refs", eventlog.Int, false), field("digest", eventlog.Str, false), field("first_at", eventlog.Str, false)},
	"law_citers_notified": {field("law", eventlog.Str, false), field("version", eventlog.Int, false), field("op", eventlog.Str, false),
		field("recorded_event", eventlog.Int, false), field("index_at", eventlog.Str, false), field("domains", eventlog.IDs, true),
		field("unseated", eventlog.IDs, true)},
}

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Types:  lawTypes,
		Bodies: lawBodies,
		Values: map[string]map[string]eventlog.Value{
			"law_recorded":        {"op": eventlog.OneOf("transcribed", "add", "amend", "repeal", "text", "text_revert")},
			"law_text_verdict":    {"verdict": eventlog.OneOf(TextVerdictOK, TextVerdictChanged)},
			"law_citers_notified": {"op": eventlog.OneOf("add", "amend", "repeal", "text", "text_revert")},
		},
	})
}
