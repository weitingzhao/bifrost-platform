package coord

import (
	"fmt"
	"regexp"
	"slices"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The coordination domain's events, declared to the event log from here: the
// domain owns its vocabulary rather than the store.
func init() {
	messageID := eventlog.Shaped("a message id", regexp.MustCompile(`^m_[0-9A-HJKMNP-TV-Z]{26}$`))
	memID := eventlog.Shaped("a memory id", memoryID)
	scopes := make([]string, 0, len(controlKinds))
	for scope := range controlKinds {
		scopes = append(scopes, scope)
	}
	slices.Sort(scopes)
	eventlog.Declare(eventlog.Vocabulary{
		Bodies: map[string][]eventlog.Field{
			"message_posted": {{Name: "message_id", Kind: eventlog.ID}, {Name: "to", Kind: eventlog.ID}, {Name: "kind", Kind: eventlog.Str},
				{Name: "matter", Kind: eventlog.Str, Optional: true}, {Name: "reply_to", Kind: eventlog.ID, Optional: true},
				{Name: "summary", Kind: eventlog.Str, Optional: true},
				// The envelope's type and the work-order mark (letterType, isWorkOrder).
				{Name: "type", Kind: eventlog.Str, Optional: true}, {Name: "work_order", Kind: eventlog.Bool, Optional: true}},
			"message_acked": {{Name: "message_id", Kind: eventlog.ID}},
			"control_set": {{Name: "control_id", Kind: eventlog.ID}, {Name: "scope", Kind: eventlog.Str}, {Name: "kind", Kind: eventlog.Str},
				{Name: "reason", Kind: eventlog.Str}, {Name: "scope_ref", Kind: eventlog.ID, Optional: true}, {Name: "token", Kind: eventlog.Str, Optional: true}},
			"control_cleared": {{Name: "control_id", Kind: eventlog.ID}},
			// policy_alert: a text that claims the Owner's approval (a letter,
			// or a plan note through the plan's port): the rule, where the text
			// came in, the closed phrase it holds, the text's artifact (a
			// letter's) and the letter. Coordination's (one owning domain per
			// event type, TD-583): the store declared it with
			// every rule other domains once wrote, each now its own type or
			// retired; their old rows stay and are read as before.
			// The memory store (memory.go, LAW-18 六; migration 0051).
			"memory_written": {{Name: "id", Kind: eventlog.ID}, {Name: "version", Kind: eventlog.Int}, {Name: "domain", Kind: eventlog.Str},
				{Name: "layer", Kind: eventlog.Str}, {Name: "title", Kind: eventlog.Str}, {Name: "text", Kind: eventlog.Str},
				{Name: "status", Kind: eventlog.Str}, {Name: "source", Kind: eventlog.Str, Optional: true},
				{Name: "contract", Kind: eventlog.Str, Optional: true}, {Name: "writer_domain", Kind: eventlog.Str, Optional: true},
				{Name: "clause", Kind: eventlog.Str, Optional: true}, {Name: "kind", Kind: eventlog.Str, Optional: true},
				{Name: "cross_domain", Kind: eventlog.Bool, Optional: true}},
			"memory_local_counted": {{Name: "host", Kind: eventlog.Str}, {Name: "harness", Kind: eventlog.Str}, {Name: "files", Kind: eventlog.Int},
				{Name: "without_entry", Kind: eventlog.Int}, {Name: "at", Kind: eventlog.Str}},
			// LAW-18 s2's turn counts (memory_noted.go; migration 0055).
			"memory_noted_counted": {{Name: "session", Kind: eventlog.Str}, {Name: "turn", Kind: eventlog.Str}, {Name: "said", Kind: eventlog.Int},
				{Name: "unwritten", Kind: eventlog.Int}, {Name: "lexicon", Kind: eventlog.Str}, {Name: "harness", Kind: eventlog.Str}, {Name: "at", Kind: eventlog.Str}},
			"memory_read": {{Name: "id", Kind: eventlog.ID}, {Name: "domain", Kind: eventlog.Str}, {Name: "reader", Kind: eventlog.ID},
				{Name: "day", Kind: eventlog.Str}, {Name: "reader_domain", Kind: eventlog.Str, Optional: true}},
			"policy_alert": {{Name: "rule", Kind: eventlog.Str}, {Name: "source", Kind: eventlog.Str}, {Name: "phrase", Kind: eventlog.Str},
				{Name: "artifact_id", Kind: eventlog.ID, Optional: true}, {Name: "message_id", Kind: eventlog.ID, Optional: true}},
		},
		Values: map[string]map[string]eventlog.Value{
			"message_posted": {"message_id": messageID, "kind": eventlog.OneOf("ask", "answer", "help", "handover", "note", "wake"),
				"matter": eventlog.Shaped("a domain id or unknown", matterRE), "reply_to": messageID,
				"summary": eventlog.Shaped(fmt.Sprintf("one line of at most %d characters", MaxLetterSummary),
					regexp.MustCompile(fmt.Sprintf(`^[^\n\r]{1,%d}$`, MaxLetterSummary))),
				"type": eventlog.OneOf(LetterTypes...)},
			"message_acked": {"message_id": messageID},
			"memory_written": {"id": memID, "layer": eventlog.OneOf(MemoryLayerAll, MemoryLayerBetween, MemoryLayerDomain),
				"status": eventlog.OneOf("active", "retired"), "clause": eventlog.Shaped("a clause of the register of laws", memoryClauseRE),
				"kind": eventlog.OneOf(MemoryKindInterpretation, MemoryKindPrecedent)},
			"memory_local_counted": {"host": eventlog.Shaped("a host name", memoryHostRE), "harness": eventlog.Shaped("a harness name", memoryHarnessRE)},
			"memory_noted_counted": {"session": eventlog.Shaped("local_<id> or a Codex session UUID", notedSessionRE), "turn": eventlog.Shaped("a turn id", notedTurnRE),
				"lexicon": eventlog.Shaped("a word list version", notedLexiconRE), "harness": eventlog.Shaped("a harness name", memoryHarnessRE)},
			"memory_read": {"id": memID, "day": eventlog.Shaped("a UTC date", regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`))},
			"control_set": {"scope": eventlog.OneOf(scopes...), "kind": eventlog.OneOf("stop", "pause", "drain")},
			"policy_alert": {"rule": eventlog.OneOf("approval_claim"), "source": eventlog.OneOf("message", "plan_note"),
				"phrase": eventlog.OneOf(ApprovalClaims...), "message_id": messageID},
		},
		After: map[string]func(map[string]any) error{"policy_alert": checkClaimAlert},
	})
}

// checkClaimAlert: a letter's claim names the letter's artifact; a plan
// note's text is in the note the alert is caused by, so it names none.
func checkClaimAlert(body map[string]any) error {
	if _, named := body["artifact_id"]; !named && body["source"] != "plan_note" {
		return eventlog.Invalid("policy_alert needs \"artifact_id\"")
	}
	return nil
}
