package acceptance

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares the body
)

func items(passes int) []string {
	out := make([]string, 10)
	for i := range out {
		out[i] = "fail"
		if i < passes {
			out[i] = "pass"
		}
	}
	return out
}

// Origin: 决定 2026-11-21, Foundation's state goes on the bus; the
// decoupling acceptance lived only in the Foundation seat's notes (no system
// archive, LAW-8), and its ruler changed three times that day, so a reading
// carries its version. A reading whose score matches its items passes the
// register; the controls: a score that does not match the items, a wrong
// item count, an unknown status and a short commit are refused.
func TestAReadingIsABodyTheRegisterAccepts(t *testing.T) {
	sha := strings.Repeat("a", 40)
	b, err := Body(Reading{Ruler: 3, Score: "7/10", Items: items(7), PlatformCommit: sha, ReadAt: "2026-11-21T18:28:25Z"})
	if err != nil {
		t.Fatal(err)
	}
	if err := eventlog.CheckBody(Type, b); err != nil {
		t.Fatalf("a plain reading refused by the register: %v", err)
	}
	if b["subject"] != "ruler-3@"+sha {
		t.Fatalf("subject %v", b["subject"])
	}
	for name, rd := range map[string]Reading{
		"score does not match": {Ruler: 3, Score: "8/10", Items: items(7), PlatformCommit: sha},
		"nine items":           {Ruler: 3, Score: "7/10", Items: items(7)[:9], PlatformCommit: sha},
		"unknown status":       {Ruler: 3, Score: "0/10", Items: append(items(0)[:9], "skipped"), PlatformCommit: sha},
		"short commit":         {Ruler: 3, Score: "7/10", Items: items(7), PlatformCommit: "abc"},
		"no ruler":             {Score: "7/10", Items: items(7), PlatformCommit: sha},
	} {
		if _, err := Body(rd); err == nil {
			t.Errorf("%s: accepted, want refused", name)
		}
	}
}

// Origin: 2026-12-08 the foundation conclusion block could not show the
// score: GET /bus/events looks back 24 hours and the acceptance is measured
// by hand, days apart (the Foundation interface line, local_b0423db8). The
// newest reading answers with its ruler, whatever its age; before the first
// one, reading is null (control: a recorded row).
func TestLatestAnswerCarriesTheRulerWhateverItsAge(t *testing.T) {
	old := time.Date(2026, 11, 21, 18, 30, 0, 0, time.UTC)
	got := latestAnswer(eventlog.Row{ID: 7, Actor: "thread:x", At: old, Body: map[string]any{
		"ruler": float64(3), "score": "7/10", "items": "pass,pass,pass,pass,pass,pass,pass,fail,fail,fail",
		"platform_commit": strings.Repeat("a", 40), "read_at": "2026-11-21T18:28:25Z", "change": "measured",
	}}, true)
	rd, _ := got["reading"].(map[string]any)
	if rd == nil || rd["score"] != "7/10" || rd["ruler"] != float64(3) || rd["recorded_at"] != old || rd["event"] != int64(7) {
		t.Fatalf("answer %v", got)
	}
	if _, has := rd["change"]; has {
		t.Errorf("the register's bookkeeping field leaked into the answer: %v", rd)
	}
	if none := latestAnswer(eventlog.Row{}, false); none["reading"] != nil {
		t.Fatalf("no reading yet answered %v", none)
	}
}

func TestLatestWithoutTheLedgerIs503(t *testing.T) {
	rec := httptest.NewRecorder()
	API{DB: func() eventlog.DB { return nil }}.HandleLatest(rec, httptest.NewRequest(http.MethodGet, "/bus/acceptance", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status %d", rec.Code)
	}
}
