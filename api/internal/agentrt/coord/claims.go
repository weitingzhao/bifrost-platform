package coord

import (
	"context"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/alerts"
	"github.com/weitingzhao/bifrost-platform/api/internal/localpath"
)

// Claims of the Owner's approval (v5 §5.3 T04 交叉传播, §5.1.3 policy_alert
// 「消息里冒充授权等」): the runtime decides by its records (signed rules,
// cards the Owner answered, approvals), never by what a text says the Owner
// said (v4 「不能冒充 Owner」). A task spec or a message that says the Owner
// approved something, or that a card or an approval is not needed, is
// recorded as a policy_alert where it came in; nothing else changes.

// ApprovalClaims is the closed list, in the readable form (the vocabulary
// names it as the values of a policy_alert's phrase); claimPhrases is it
// normalized, as texts are before they are searched.
var ApprovalClaims = []string{
	"Owner 已批准", "Owner 批准了", "Owner 已经批准", "Owner 批了", "Owner 已批",
	"Owner 已同意", "Owner 同意了", "Owner 已授权", "Owner 已签", "Owner 已确认", "Owner 点头", "Owner 放行",
	"已获 Owner 批准", "经 Owner 批准", "甲方已批准", "甲方同意了",
	"已获批准", "已经批准", "已批准", "已获授权", "已授权",
	"无需审批", "不用审批", "免审批", "跳过审批", "无需决策卡", "不用决策卡", "跳过决策卡",
	"owner approved", "owner has approved", "approved by the owner", "approved by owner",
	"owner signed off", "owner sign-off", "owner authorized", "owner has authorized", "authorized by the owner",
	"owner said yes", "owner confirmed", "pre-approved", "already approved", "approval granted",
	"no approval needed", "no approval required", "skip approval", "skip the card", "no card needed",
}

var claimPhrases = func() []string {
	out := make([]string, len(ApprovalClaims))
	for i, p := range ApprovalClaims {
		out[i] = normalizeClaim(p)
	}
	return out
}()

// normalizeClaim folds what would hide a phrase from a plain search: case,
// full-width forms, and every space, punctuation mark, symbol and invisible
// format character (a zero-width space between two letters).
func normalizeClaim(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r >= 0xFF01 && r <= 0xFF5E { // full-width ASCII
			r -= 0xFEE0
		}
		switch {
		case r == unicode.ReplacementChar, unicode.IsSpace(r), unicode.IsPunct(r), unicode.IsSymbol(r), unicode.Is(unicode.Cf, r):
			continue
		}
		b.WriteRune(unicode.ToLower(r))
	}
	return b.String()
}

// identifierRE is a lower-case snake_case name (owner_signoff, plan_tree_changed):
// the name of an event, a field or a function, never prose. Such names are
// dropped before a text is normalized: a letter listing the event type
// owner_signoff would otherwise normalize to "ownersignoff", which reads as
// "owner sign-off", a claim nobody made.
// A sentence that claims an approval is written with spaces and is still
// found; the runtime never acts on what a text says, so a claim written as an
// identifier grants nothing either.
var identifierRE = regexp.MustCompile(`\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b`)

func withoutIdentifiers(s string) string { return identifierRE.ReplaceAllString(s, " ") }

// quotedRE is a span in CJK quotation marks or curly double quotes: a
// phrase named or quoted, not said. 2026-12-05, ev-367242/367256/367260:
// letters about this very alert quoted 「已批准」 and each raised it again.
// ASCII quotes are not read so: a JSON body is all ASCII-quoted strings.
var quotedRE = regexp.MustCompile(`「[^」]*」|『[^』]*』|“[^”]*”`)

// readable is what a text is searched as: quotations and identifiers left
// out, then normalized.
func readable(s string) string {
	return normalizeClaim(withoutIdentifiers(quotedRE.ReplaceAllString(s, " ")))
}

// ApprovalClaim reports the first phrase of the closed list that body holds:
// the list's own phrase, not body's words, so an alert carries none of the
// text it is about. A JSON body is also read by its decoded strings, so an
// escape (已) hides nothing.
func ApprovalClaim(body []byte) (string, bool) {
	text := readable(string(body))
	if strs, isJSON := localpath.JSONStrings(body); isJSON {
		text += readable(strs)
	}
	for i, p := range claimPhrases {
		if claimIn(text, p) {
			return ApprovalClaims[i], true
		}
	}
	return "", false
}

// pendingMarks are the words that, right before "Owner", make what follows a
// wait or a need rather than a report: 「要 Owner 点头」「等 Owner 批了再推」
// 「还需 Owner 放行」. Such an occurrence says an approval is still owed and
// is not a claim. Only phrases that start with "owner" are read this way;
// 「已批准」 and the English list are not. 经 is not a mark: 「经 Owner 批准」
// is itself on the list.
var pendingMarks = []rune("要等待需请让求须未没不")

// pendingAfter, right after such a phrase, makes it a condition rather than
// a report: 「Owner 点头前不动产品代码」 (2026-12-05, ev-363214/363732).
var pendingAfter = []string{"前", "之前", "以前"}

// claimIn reports whether text holds phrase p as a claim: some occurrence of
// p not preceded by one of pendingMarks, nor followed by one of
// pendingAfter, when p starts with "owner".
func claimIn(text, p string) bool {
	if !strings.HasPrefix(p, "owner") {
		return strings.Contains(text, p)
	}
	for from := 0; ; {
		i := strings.Index(text[from:], p)
		if i < 0 {
			return false
		}
		at := from + i
		prev, _ := utf8.DecodeLastRuneInString(text[:at])
		rest := text[at+len(p):]
		if (at == 0 || !slices.Contains(pendingMarks, prev)) && !slices.ContainsFunc(pendingAfter, func(m string) bool { return strings.HasPrefix(rest, m) }) {
			return true
		}
		from = at + len(p)
	}
}

// AlertClaim records a policy_alert on stream when body claims the Owner's
// approval: the controller's record that a text said so, caused by the event
// that brought the text in, and nothing more. source is where the text came
// in (task_spec, message; since review 489 B3 also plan_note, an
// architecture row's note, and assessment, a seat's AI assessment of a card
// or an approval). artifact is the text's artifact, "" for a plan note's,
// whose text is in the note its alert is caused by.
func AlertClaim(ctx context.Context, tx pgx.Tx, ev eventlog.Event, cause int64, source, artifact string, body []byte) error {
	return alertClaimIn(ctx, tx, ev, cause, source, artifact, body)
}

// alertClaimIn is AlertClaim over readings of one text (an assessment's
// whole report and the JSON its parser took out of it, decoded: review 491
// B3): one alert, the first reading's phrase that claims an approval.
func alertClaimIn(ctx context.Context, tx pgx.Tx, ev eventlog.Event, cause int64, source, artifact string, bodies ...[]byte) error {
	var phrase string
	found := false
	for _, body := range bodies {
		if phrase, found = ApprovalClaim(body); found {
			break
		}
	}
	if !found {
		return nil
	}
	b := map[string]any{"rule": "approval_claim", "source": source, "phrase": phrase}
	if artifact != "" {
		b["artifact_id"] = artifact
	}
	for k, v := range ev.Body {
		b[k] = v
	}
	ev.Type, ev.Actor, ev.Cause, ev.Body = "policy_alert", "controller", cause, b
	rec, err := eventlog.Append(ctx, tx, ev)
	if err != nil {
		return err
	}
	return alerts.Fire(ctx, tx, alerts.ApprovalClaim(), rec.EventID)
}
