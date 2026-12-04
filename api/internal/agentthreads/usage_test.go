package agentthreads

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
)

// Origin: 2026-12-04, LANE-COMPUTE (m_01M8ZQ15YYCT2AVFCJZ19241KQ): Crew had
// no per-thread token reading. The heartbeat's turn_end carries the
// session's used tokens; a usage that does not decode or fit is dropped,
// never a refused beat. Control: a well-formed usage is kept.
func TestUsageThatDoesNotFitIsDroppedNotRefused(t *testing.T) {
	const head = `{"thread":"t1","vendor":"claude","host":"macpro","event":"turn_end","turn_id":"u1","seq":2,"usage":`
	for _, c := range []struct {
		name, usage string
		kept        bool
	}{
		{"valid", `{"at":"2026-12-04T05:12:01Z","w5h":{"input":296,"cache_read":24565305,"cache_write":686156,"output":91634},"w7d":{"input":4234,"cache_read":629351641,"output":946623}}`, true},
		{"negative", `{"at":"2026-12-04T05:12:01Z","w5h":{"input":-1}}`, false},
		{"float", `{"at":"2026-12-04T05:12:01Z","w5h":{"input":1.5}}`, false},
		{"past the bound", `{"at":"2026-12-04T05:12:01Z","w5h":{"output":1000000000001}}`, false},
		{"past int64", `{"at":"2026-12-04T05:12:01Z","w5h":{"output":99999999999999999999}}`, false},
		{"a string", `"lots"`, false},
		{"no time", `{"w5h":{"input":1}}`, false},
		{"no window", `{"at":"2026-12-04T05:12:01Z"}`, false},
	} {
		var b Beat
		if err := json.Unmarshal([]byte(head+c.usage+`}`), &b); err != nil {
			t.Fatalf("%s: the beat was refused at decode: %v", c.name, err)
		}
		if err := b.Validate(); err != nil {
			t.Fatalf("%s: the beat was refused: %v", c.name, err)
		}
		if (b.Usage != nil) != c.kept {
			t.Fatalf("%s: kept=%v", c.name, b.Usage != nil)
		}
	}
	// A limit reading out of range is dropped alone; the counts stay.
	var b Beat
	_ = json.Unmarshal([]byte(head+`{"at":"2026-12-04T05:12:01Z","w5h":{"input":1},"limits":{"at":"2026-12-04T05:12:01Z","w7d":{"used_percent":140}}}}`), &b)
	if err := b.Validate(); err != nil || b.Usage == nil || b.Usage.Limits != nil {
		t.Fatalf("%v %+v", err, b.Usage)
	}
}

// The thread keeps the last usage across beats that leave it out; the list
// shows it with the roster's account, a count never sent and the limits as
// "unmeasured", and a session that never sent usage as "unmeasured".
func TestUsageIsKeptAndListedWithAccountAndUnmeasured(t *testing.T) {
	rec := NewRecorder(NewStore(""), DefaultConfig())
	h := NewHandler(rec, DefaultConfig(), nil, nil)
	h.UseAccounts(func() map[string]string {
		return map[string]string{"local_aaaa": "claude@macpro", "01a23a6d-35b3-7d13-a19c-6bda729fdfba": "codex@macpro"}
	})
	beat := func(raw string) Beat {
		var b Beat
		if err := json.Unmarshal([]byte(raw), &b); err != nil {
			t.Fatal(err)
		}
		if err := b.Validate(); err != nil {
			t.Fatal(err)
		}
		return b
	}
	for _, b := range []Beat{
		beat(`{"thread":"s1","vendor":"claude","host":"mbp","event":"turn_start","turn_id":"t1","seq":1,"sidebar":"local_aaaa"}`),
		beat(`{"thread":"s1","vendor":"claude","host":"mbp","event":"turn_end","turn_id":"t1","seq":2,"sidebar":"local_aaaa","usage":{"at":"2026-12-04T05:12:01Z","w5h":{"input":1,"cache_read":2,"cache_write":3,"output":4},"w7d":{"input":10,"cache_read":20,"cache_write":30,"output":40}}}`),
		beat(`{"thread":"s1","vendor":"claude","host":"mbp","event":"turn_start","turn_id":"t2","seq":3,"sidebar":"local_aaaa"}`),
		beat(`{"thread":"01a23a6d-35b3-7d13-a19c-6bda729fdfba","vendor":"codex","host":"mbp","event":"turn_end","turn_id":"c1","seq":1,"usage":{"at":"2026-12-04T05:12:01Z","w5h":{"input":5,"cache_read":6,"output":7},"limits":{"at":"2026-12-04T05:00:00Z","w7d":{"used_percent":2,"resets_at":"2026-12-10T09:08:34Z"}}}}`),
		beat(`{"thread":"s3","vendor":"claude","host":"mbp","event":"turn_start","turn_id":"x1","seq":1}`),
	} {
		rec.Record(b)
	}
	if err := rec.Flush(); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	h.HandleList(w, httptest.NewRequest("GET", "/api/v1/agent/threads", nil))
	var list struct {
		Threads []map[string]any `json:"threads"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil || w.Code != 200 {
		t.Fatalf("%d %v %s", w.Code, err, w.Body)
	}
	rows := map[string]map[string]any{}
	for _, r := range list.Threads {
		rows[r["thread"].(string)] = r
	}
	s1 := rows["s1"]
	u, ok := s1["usage"].(map[string]any)
	if !ok || u["w5h"].(map[string]any)["cache_write"] != float64(3) || u["w7d"].(map[string]any)["output"] != float64(40) {
		t.Fatalf("s1 usage: %v", s1["usage"])
	}
	if s1["account"] != "claude@macpro" || s1["limits"] != "unmeasured" {
		t.Fatalf("s1: account %v limits %v", s1["account"], s1["limits"])
	}
	cx := rows["01a23a6d-35b3-7d13-a19c-6bda729fdfba"]
	cu := cx["usage"].(map[string]any)
	if cu["w5h"].(map[string]any)["cache_write"] != "unmeasured" || cu["w7d"] != "unmeasured" || cx["account"] != "codex@macpro" {
		t.Fatalf("codex row: %v", cx)
	}
	lw := cx["limits"].(map[string]any)["w7d"].(map[string]any)
	if lw["used_percent"] != float64(2) || lw["limit"] != "unmeasured" || lw["remaining"] != "unmeasured" || cx["limits"].(map[string]any)["w5h"] != "unmeasured" {
		t.Fatalf("codex limits: %v", cx["limits"])
	}
	s3 := rows["s3"]
	if s3["usage"] != "unmeasured" || s3["account"] != "unmeasured" || s3["limits"] != "unmeasured" {
		t.Fatalf("s3: %v", s3)
	}
}
