package ledger

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// Origin: 10-cockpit/I16 (2026-12-05). The cockpit's Debt section read "not
// measured" because no read cut TECH_DEBT.md by line; the file's grammar is
// the one scripts/laws/debt_scan.py reads (领域, 状态, 证据, 修法, 防线).
const debtFixture = "# 技术债台账\n\n> 6. **领域**：每一项写一行 `- **领域**：<id>`\n\n## 未结\n\n" +
	"### TD-602\n\n**P1 · foundation · 状态存在整份 JSON 的 ConfigMap 里**\n\n" +
	"- **状态**：在做，卡已切到表\n- **领域**：`foundation`\n- **证据**：PROD 有 141 个 ConfigMap\n" +
	"- **修法**：搬进 Postgres\n- **防线**：超过 512KB 报警\n- **验收**：最大的 < 200KB\n\n" +
	"### TD-604\n\n**P2 · foundation/assembly · server 直接引用各领域内部包**\n\n" +
	"- **状态**：未开始\n- **领域**：approvals\n- **证据（2026-12-02 复核）**：63 条\n- **修法方向**：每个领域一个入口\n- **防线 / 验收**：只减不增\n\n" +
	"### TD-700\n\n**P3 · 没写领域的一条**\n\n- **状态**：观察中\n- **证据**：\n  - 第一条子证据\n  - 第二条\n\n" +
	"## 附：已还\n\n### 不是债的标题\n\n- **领域**：plan\n"

func TestParseDebtReadsTheFileGrammar(t *testing.T) {
	es := parseDebt([]byte(debtFixture))
	if len(es) != 3 {
		t.Fatalf("%d entries, want 3: %+v", len(es), es)
	}
	a := es[0]
	if a.ID != "TD-602" || a.Priority != "P1" || a.Title != "状态存在整份 JSON 的 ConfigMap 里" || a.State != "在做" ||
		a.Domain != "foundation" || a.Evidence != "PROD 有 141 个 ConfigMap" || a.Fix != "搬进 Postgres" || a.Ratchet != "超过 512KB 报警" {
		t.Fatalf("TD-602: %+v", a)
	}
	// Labels that run on (证据（…）, 修法方向, 防线 / 验收) are the same parts.
	b := es[1]
	if b.Domain != "approvals" || b.State != "未开始" || b.Evidence != "63 条" || b.Fix != "每个领域一个入口" || b.Ratchet != "只减不增" {
		t.Fatalf("TD-604: %+v", b)
	}
	// A part whose label line is empty takes its first sub-bullet.
	if es[2].Domain != "" || es[2].State != "观察中" || es[2].Evidence != "第一条子证据" {
		t.Fatalf("TD-700: %+v", es[2])
	}
}

type debtHost struct{ Host }

func (debtHost) JSON(w http.ResponseWriter, status int, v any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func debtRoutes(src func(context.Context) (DebtSource, bool, error)) Routes {
	return Routes{Host: debtHost{}, Debt: Debt{Source: src, Domains: func() map[string][]string {
		return map[string][]string{"0-2-catalog": {"foundation"}, "5-approvals": {"approvals"}, "1-plan": {"plan"}}
	}}}
}

func getDebt(t *testing.T, rt Routes, q string) map[string]any {
	t.Helper()
	w := httptest.NewRecorder()
	rt.HandleDebt(w, httptest.NewRequest(http.MethodGet, "/ledger/debt"+q, nil))
	var out map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
	return out
}

func TestDebtByLine(t *testing.T) {
	at := time.Date(2026, 12, 5, 4, 0, 0, 0, time.UTC)
	rt := debtRoutes(func(context.Context) (DebtSource, bool, error) {
		return DebtSource{Text: []byte(debtFixture), Repo: "bifrost-trade-infra", Path: "agent-config/TECH_DEBT.md", Commit: "abc", At: at}, true, nil
	})
	got := getDebt(t, rt, "?line=0-2-catalog")
	es, _ := got["entries"].([]any)
	if got["count"] != float64(1) || len(es) != 1 || es[0].(map[string]any)["id"] != "TD-602" {
		t.Fatalf("0-2-catalog: %v", got)
	}
	// A line whose domain has no debt reads 0, not "not measured".
	if got := getDebt(t, rt, "?line=1-plan"); got["count"] != float64(0) || got["measured"] != true {
		t.Fatalf("1-plan: %v", got)
	}
	all := getDebt(t, rt, "")
	if all["count"] != float64(3) || all["no_domain"].([]any)[0] != "TD-700" {
		t.Fatalf("all: %v", all)
	}
	if n := rt.readDebt(context.Background()).count("5-approvals"); n == nil || *n != 1 {
		t.Fatalf("count 5-approvals: %v", n)
	}
}

// A file the map has not read, or cannot, reads "not measured", never 0.
func TestDebtNotMeasured(t *testing.T) {
	for name, rt := range map[string]Routes{
		"unwired": {Host: debtHost{}},
		"unread":  debtRoutes(func(context.Context) (DebtSource, bool, error) { return DebtSource{}, false, nil }),
		"error":   debtRoutes(func(context.Context) (DebtSource, bool, error) { return DebtSource{}, false, errors.New("down") }),
	} {
		got := getDebt(t, rt, "?line=5-approvals")
		if got["measured"] != false || got["why"] == "" || got["count"] != nil {
			t.Fatalf("%s: %v", name, got)
		}
		if rt.readDebt(context.Background()).count("5-approvals") != nil {
			t.Fatalf("%s: count is not nil", name)
		}
	}
}

// Origin: 5-approvals/I10 (2026-12-05), the plan page's oldest debt read "not
// measured" because no entry carried a date. An entry the map's walk dated
// carries first_seen; one it never saw added (TD-604 here, the control) has
// none, and a walk not yet complete dates nothing.
func TestDebtFirstSeen(t *testing.T) {
	at := time.Date(2026, 12, 5, 4, 0, 0, 0, time.UTC)
	added := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	src := func(a map[string]DebtAge) Routes {
		return debtRoutes(func(context.Context) (DebtSource, bool, error) {
			return DebtSource{Text: []byte(debtFixture), Repo: "r", Path: "p", Commit: "abc", At: at, Ages: a, AgesHead: "c9"}, true, nil
		})
	}
	firstSeen := func(got map[string]any) any { return got["entries"].([]any)[0].(map[string]any)["first_seen"] }
	rt := src(map[string]DebtAge{"TD-602": {Commit: "c1", At: added}})
	got := getDebt(t, rt, "?line=0-2-catalog")
	if fs, _ := firstSeen(got).(map[string]any); fs["commit"] != "c1" || fs["at"] != "2026-09-01T12:00:00Z" {
		t.Fatalf("TD-602: %v", got)
	}
	if s := got["source"].(map[string]any); s["ages_measured"] != true || s["ages_head"] != "c9" {
		t.Fatalf("source: %v", s)
	}
	if fs := firstSeen(getDebt(t, rt, "?line=5-approvals")); fs != nil {
		t.Fatalf("TD-604 was never seen added, got %v", fs)
	}
	// Walk not complete: no entry carries a date, and the source says so.
	got = getDebt(t, src(nil), "?line=0-2-catalog")
	if firstSeen(got) != nil || got["source"].(map[string]any)["ages_measured"] != false {
		t.Fatalf("incomplete walk: %v", got)
	}
}

// Origin: 10-cockpit/I16 (2026-12-05), the page's Debt part computed the
// oldest age itself or said no read served it. oldest_days is whole days from
// the oldest first_seen at the read's clock; TD-604 (undated) is the control
// that an undated entry is never the oldest, and an incomplete walk reads null.
func TestDebtOldestDays(t *testing.T) {
	at := time.Date(2026, 12, 5, 4, 0, 0, 0, time.UTC)
	now := time.Date(2026, 12, 5, 11, 0, 0, 0, time.UTC)
	ages := map[string]DebtAge{"TD-602": {Commit: "c1", At: time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)},
		"TD-700": {Commit: "c2", At: time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)}}
	src := func(a map[string]DebtAge) Routes {
		rt := debtRoutes(func(context.Context) (DebtSource, bool, error) {
			return DebtSource{Text: []byte(debtFixture), Repo: "r", Path: "p", Commit: "abc", At: at, Ages: a}, true, nil
		})
		rt.Evidence.Now = func() time.Time { return now }
		return rt
	}
	all := getDebt(t, src(ages), "")
	if all["oldest_id"] != "TD-602" || all["oldest_days"] != float64(94) {
		t.Fatalf("all: %v %v", all["oldest_id"], all["oldest_days"])
	}
	if got := getDebt(t, src(ages), "?line=1-plan"); got["oldest_days"] != nil {
		t.Fatalf("no debts: %v", got["oldest_days"])
	}
	if got := getDebt(t, src(ages), "?line=5-approvals"); got["oldest_days"] != nil {
		t.Fatalf("TD-604 is undated: %v", got["oldest_days"])
	}
	if got := getDebt(t, src(nil), "?line=0-2-catalog"); got["oldest_days"] != nil {
		t.Fatalf("incomplete walk: %v", got["oldest_days"])
	}
}

// Origin: task m_01M96GSQ33KDC490ENYTWQ40RG (2026-12-06, 10-cockpit/I34): the
// repayment page lists every line's debts by date, and the all-lines read had
// counts only. entries=true answers each entry with its owning line and date;
// without it the read stays counts only (its control).
func TestDebtAllLinesEntriesCarryLineAndDate(t *testing.T) {
	added := time.Date(2026, 11, 20, 9, 0, 0, 0, time.UTC)
	rt := debtRoutes(func(context.Context) (DebtSource, bool, error) {
		return DebtSource{Text: []byte(debtFixture), Ages: map[string]DebtAge{"TD-602": {Commit: "c1", At: added}}}, true, nil
	})
	if _, ok := getDebt(t, rt, "")["entries"]; ok {
		t.Fatal("entries without entries=true")
	}
	es, _ := getDebt(t, rt, "?entries=true")["entries"].([]any)
	if len(es) != 3 {
		t.Fatalf("entries: %v", es)
	}
	a, b, c := es[0].(map[string]any), es[1].(map[string]any), es[2].(map[string]any)
	if a["id"] != "TD-602" || a["line"] != "0-2-catalog" || a["first_seen"].(map[string]any)["at"] != "2026-11-20T09:00:00Z" {
		t.Fatalf("TD-602: %v", a)
	}
	if b["line"] != "5-approvals" || b["first_seen"] != nil {
		t.Fatalf("TD-604: %v", b)
	}
	if _, ok := c["line"]; ok {
		t.Fatalf("TD-700 names no domain, so no line: %v", c)
	}
}
