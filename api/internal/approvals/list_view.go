package approvals

import "encoding/json"

// viewSummary is the list's ?view=summary: every card without the fields
// that carry its full text (the command and its parameters, the executor's
// result and log, the delivery attempts, the reason and rollback prose).
// GET /approvals/{id} still answers a card whole.
const viewSummary = "summary"

// heavyFields are the keys a summary drops; together they were about 90% of
// a status=all answer's bytes on 2026-12-03.
var heavyFields = []string{"params", "result", "execution", "deliveries", "reason", "rollback", "approval_line", "approved_line"}

// summarized drops heavyFields from each card of a list answer. A body it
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
		for _, k := range heavyFields {
			delete(card, k)
		}
	}
	return map[string]any{"approvals": doc.Approvals}
}
