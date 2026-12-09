package agentthreads

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

// Origin: 8-4-cadence/I16 (2026-12-09): what a session left running in the
// background was nowhere on the platform. Sent, replaced whole, emptied, and
// three things told apart: not reported, none, unreadable.
func TestBeatBackground(t *testing.T) {
	st := State{}
	at := time.Date(2026, 12, 9, 20, 0, 0, 0, time.UTC)
	seq := 0
	send := func(event, background string) map[string]any {
		t.Helper()
		seq++
		at = at.Add(time.Minute)
		field := ""
		if background != "" {
			field = `,"background":` + background
		}
		reason := ""
		if event == string(SessionStart) {
			reason = `,"reason":"startup"`
		}
		var b Beat
		if err := json.Unmarshal([]byte(fmt.Sprintf(`{"thread":"t1","vendor":"claude","host":"mac","event":%q,"turn_id":"u1","seq":%d%s%s}`, event, seq, field, reason)), &b); err != nil {
			t.Fatal(err)
		}
		if err := b.Validate(); err != nil {
			t.Fatal(err)
		}
		if !st.Apply(b, at) {
			t.Fatal("beat not stored")
		}
		raw, err := json.Marshal(Config{}.Views(st, at)[0])
		if err != nil {
			t.Fatal(err)
		}
		var v map[string]any
		_ = json.Unmarshal(raw, &v)
		got, named := v["background"]
		if !named {
			t.Fatal("the list does not name background")
		}
		m, _ := got.(map[string]any)
		return m
	}
	if got := send("session_start", ""); got != nil {
		t.Fatalf("never reported: %v", got)
	}
	got := send("turn_start", `[{"id":"b1","description":"doorbell\u0007 \n run","started_at":"2026-12-09T19:00:00Z"}]`)
	task := got["tasks"].([]any)[0].(map[string]any)
	if task["id"] != "b1" || task["description"] != "doorbell run" || task["started_at"] != "2026-12-09T19:00:00Z" || got["reported_at"] != at.Format(time.RFC3339) {
		t.Fatalf("reported: %v", got)
	}
	reported := got["reported_at"]
	for _, kept := range []string{"", "null", `"x"`, `[{"id":"no spaces allowed"}]`, `[{"id":"b2","started_at":"noon"}]`} {
		if got := send("after_tool", kept); got["reported_at"] != reported {
			t.Fatalf("background %s: %v", kept, got)
		}
	}
	// 8 tasks keep the 6 newest; the empty list comes on a side beat
	many := []string{}
	for i := 0; i < 8; i++ {
		many = append(many, fmt.Sprintf(`{"id":"n%d","description":%q,"started_at":"2026-12-09T1%d:00:00Z"}`, i, strings.Repeat("长", 100), i))
	}
	got = send("turn_start", "["+strings.Join(many, ",")+"]")
	tasks := got["tasks"].([]any)
	if len(tasks) != 6 || got["more"] != 2.0 || tasks[0].(map[string]any)["id"] != "n7" {
		t.Fatalf("over the limit: %v", got)
	}
	if n := len([]rune(tasks[0].(map[string]any)["description"].(string))); n != maxBackgroundText {
		t.Fatalf("description of %d runes", n)
	}
	got = send("session_start", "[]")
	if l, ok := got["tasks"].([]any); !ok || len(l) != 0 || got["reported_at"] != at.Format(time.RFC3339) {
		t.Fatalf("none running: %v", got)
	}
}
