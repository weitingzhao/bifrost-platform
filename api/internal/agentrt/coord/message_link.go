package coord

import (
	"encoding/json"
	"regexp"
	"slices"
	"strings"
)

var envelopeMessageID = regexp.MustCompile(`^m_[0-9A-HJKMNP-TV-Z]{26}$`)

// replyReference projects only the existing v1 envelope's sender-declared link.
// It publishes no body and grants no read or acknowledgement ability.
// Observers must also check participants before calling it a reply.
func replyReference(body []byte) string {
	var envelope struct {
		Version int    `json:"v"`
		Type    string `json:"type"`
		Summary string `json:"summary"`
		ReplyTo string `json:"reply_to"`
	}
	if json.Unmarshal(body, &envelope) != nil || envelope.Version != 1 || envelope.Type == "" || envelope.Summary == "" || !envelopeMessageID.MatchString(envelope.ReplyTo) {
		return ""
	}
	return envelope.ReplyTo
}

// MaxLetterSummary is how many characters of a letter's summary go on
// message_posted.
const MaxLetterSummary = 140

// letterSummary is the one line the sender declared as the v1 envelope's
// summary, folded to one line and cut to MaxLetterSummary characters, for
// message_posted, so a timeline card can say what a letter is about. Only
// what the sender wrote as the letter's subject
// is published; the text stays the receiver's to read (TD-370), so a letter
// with no envelope publishes nothing rather than its first line.
func letterSummary(body []byte) string {
	var envelope struct {
		Version int    `json:"v"`
		Type    string `json:"type"`
		Summary string `json:"summary"`
	}
	if json.Unmarshal(body, &envelope) != nil || envelope.Version != 1 || envelope.Type == "" {
		return ""
	}
	line := strings.Join(strings.Fields(envelope.Summary), " ")
	if r := []rune(line); len(r) > MaxLetterSummary {
		line = string(r[:MaxLetterSummary-1]) + "…"
	}
	return line
}

// LetterTypes are the v1 envelope types a letter may declare (the MCP's
// ENVELOPE_TYPES; task is the task letter's).
var LetterTypes = []string{"ask", "decide", "deliver", "status", "note", "task"}

// WorkOrderKind marks a work order's text (MCP request_work, workOrder.ts).
const WorkOrderKind = "bifrost.work_order/v1"

// letterType is the type a v1 envelope declares, for message_posted, so a
// reading can count letters by type without reading them; "" for a letter
// with no envelope or a type outside LetterTypes.
func letterType(body []byte) string {
	var envelope struct {
		Version int    `json:"v"`
		Type    string `json:"type"`
	}
	if json.Unmarshal(body, &envelope) != nil || envelope.Version != 1 || !slices.Contains(LetterTypes, envelope.Type) {
		return ""
	}
	return envelope.Type
}

// isWorkOrder says whether a v1 envelope's text is a work order (its kind is
// WorkOrderKind), for message_posted's work_order. Only the mark is
// published, nothing of the order.
func isWorkOrder(body []byte) bool {
	var envelope struct {
		Version int    `json:"v"`
		Text    string `json:"text"`
	}
	if json.Unmarshal(body, &envelope) != nil || envelope.Version != 1 || !strings.HasPrefix(strings.TrimSpace(envelope.Text), "{") {
		return false
	}
	var order struct {
		Kind string `json:"kind"`
	}
	return json.Unmarshal([]byte(envelope.Text), &order) == nil && order.Kind == WorkOrderKind
}
