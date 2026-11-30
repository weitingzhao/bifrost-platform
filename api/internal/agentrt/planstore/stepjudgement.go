package planstore

import (
	"context"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A conclusion or an attribution on a standard's step, recorded with the
// audit line's note (plannote.go) on the plan's stream, so the latest of each
// step is read by key; the register's view of laws reads them
// (lawstore.LawsView). Split from lawsview.go on 2026-11-30, when the laws
// moved to lawstore: writing on the plan's stream stays with the plan.

// A correction may sit between the standard and its grade:
// 「结论 s2（更正，替换 02:10Z 那条）：达到」.
var judgementLine = regexp.MustCompile(`^\s*结论\s*(s[0-9A-Za-z_-]+)\s*(?:（[^）]*）|\([^)]*\))?\s*[:：]\s*(达到|部分|没达到|没核)`)
var versionRef = regexp.MustCompile(`标准版本\s*(appr_[0-9a-f]{16})`)

func recordJudgement(ctx context.Context, tx pgx.Tx, root, step string, note int64, text string) error {
	if err := recordAttribution(ctx, tx, root, step, note, text); err != nil {
		return err
	}
	m := judgementLine.FindStringSubmatch(text)
	if m == nil {
		return nil
	}
	body := map[string]any{"step": step, "standard": m[1], "grade": m[2], "note_event_id": note}
	if v := versionRef.FindStringSubmatch(text); v != nil {
		body["version"] = v[1]
	}
	_, err := appendPlan(ctx, tx, eventlog.Event{Stream: PlanStream(root), Type: "plan_step_judged", Actor: "controller", PlanNode: step,
		Cause: note, Body: body})
	return err
}

// An attribution on a step (the audit line, 2026-11-24, for its page: the
// category must be read as data, not parsed from text by the page):
// 「归因 s4：类别 法|Agent|工具|没核｜原因 …｜去向 …｜标准版本 appr_…」, a
// correction's parenthesis allowed after the standard as for a conclusion.
var attributionLine = regexp.MustCompile(`^\s*归因\s*(s[0-9A-Za-z_-]+)\s*(?:（[^）]*）|\([^)]*\))?\s*[:：]\s*类别\s*(法|Agent|工具|没核)`)

// attributionPart reads 「原因」 or 「去向」 up to the next 「｜」.
func attributionPart(text, name string) string {
	m := regexp.MustCompile(name + `\s*[:：]?\s*([^｜]*)`).FindStringSubmatch(text)
	if m == nil {
		return ""
	}
	return strings.TrimSpace(m[1])
}

func recordAttribution(ctx context.Context, tx pgx.Tx, root, step string, note int64, text string) error {
	m := attributionLine.FindStringSubmatch(text)
	if m == nil {
		return nil
	}
	body := map[string]any{"step": step, "standard": m[1], "category": m[2], "note_event_id": note}
	if v := attributionPart(text, "原因"); v != "" {
		body["cause"] = clip(v, 500)
	}
	if v := attributionPart(text, "去向"); v != "" {
		body["destination"] = clip(v, 500)
	}
	if v := versionRef.FindStringSubmatch(text); v != nil {
		body["version"] = v[1]
	}
	_, err := appendPlan(ctx, tx, eventlog.Event{Stream: PlanStream(root), Type: "plan_step_attributed", Actor: "controller", PlanNode: step,
		Cause: note, Body: body})
	return err
}
