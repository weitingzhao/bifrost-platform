package agentthreads

import (
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// 2026-12-05, ZONE-2 s2 (10-cockpit): the map's skill class sets main's skills
// against the ones the hosts' Claude sessions have; this is the live side.
// Two current hosts are joined; the controls: a Codex set and a set older
// than 30 days are left out, and no current set reads as not measured.
func TestReportedSkillsJoinsCurrentHosts(t *testing.T) {
	r := newRig(t, filepath.Join(t.TempDir(), "state.json"))
	beat := func(host, vendor string, seq uint64, skills []string) Beat {
		b := Beat{Thread: "t-" + host + vendor, Vendor: vendor, Host: host, Event: SessionStart, Reason: "startup", TurnID: "turn-1", Seq: seq, Hooks: []string{"seat-card"}, Skills: skills}
		if err := b.Validate(); err != nil {
			t.Fatal(err)
		}
		return b
	}
	r.rec.Record(beat("mini-01", "claude", 1, []string{"dense-ui", "phase-execution"}))
	r.rec.Record(beat("mini-02", "claude", 1, []string{"phase-execution", "progress-blocks"}))
	r.rec.Record(beat("mini-03", "codex", 1, []string{"codex-only"}))
	if err := r.rec.Flush(); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(r.rec, DefaultConfig(), nil, nil)
	h.now = func() time.Time { return t0.Add(time.Hour) }
	got, ok := h.ReportedSkills("claude")
	if !ok || strings.Join(got, ",") != "dense-ui,phase-execution,progress-blocks" {
		t.Fatalf("the current Claude hosts' union: %v %v", got, ok)
	}
	h.now = func() time.Time { return t0.Add(31 * 24 * time.Hour) }
	if got, ok := h.ReportedSkills("claude"); ok {
		t.Fatalf("sets older than 30 days are not live: %v", got)
	}
}
