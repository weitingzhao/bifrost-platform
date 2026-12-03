package approvals

import "encoding/json"

// viewSummary is the list's ?view=summary: every card without the fields
// that carry its full text (the command and its parameters, the executor's
// result and log, the delivery attempts, the reason and rollback prose).
// Of execution it keeps finished_at and exit_code, so a list can say when a
// card ran and whether it failed. GET /approvals/{id} still answers a card
// whole.
const viewSummary = "summary"

// heavyFields are the keys a summary drops; together they were about 90% of
// a status=all answer's bytes on 2026-12-03.
var heavyFields = []string{"params", "result", "execution", "deliveries", "reason", "rollback", "approval_line", "approved_line"}

// executionKept are the execution keys a summary keeps (the Console
// overview's "ran and failed, exit code N" and finish time).
var executionKept = []string{"finished_at", "exit_code"}

// summarized drops heavyFields from each card of a list answer, putting
// back the executionKept part of execution when the card has any. A body it
// cannot read is returned as it was.
func summarized(body any) any {
	raw, err := json.Marshal(body)
	if err != nil {
		return body
	}
	var doc struct {
		Approvals []map[string]any `json:"approvals"`
	}
	if json.Unmarshal(raw, &doc) != nil {
		return body
	}
	for _, card := range doc.Approvals {
		exec, _ := card["execution"].(map[string]any)
		for _, k := range heavyFields {
			delete(card, k)
		}
		kept := map[string]any{}
		for _, k := range executionKept {
			if v, ok := exec[k]; ok {
				kept[k] = v
			}
		}
		if len(kept) > 0 {
			card["execution"] = kept
		}
	}
	return map[string]any{"approvals": doc.Approvals}
}
