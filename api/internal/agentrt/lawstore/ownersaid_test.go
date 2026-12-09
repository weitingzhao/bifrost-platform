package lawstore_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// Origin: 2026-11-25, ISSUE-104 (决定 2026-11-25: collected automatically):
// the hook may post a message more than once, so
// each must be recorded once by its message_id, and read back in the order said.
func TestOwnerSaidRecordedOnce(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	tr := "7274b722-9792-4ba2-bd5c-2dd8aff76cb5"
	at := time.Date(2026, 11, 25, 13, 0, 0, 0, time.UTC)
	msgs := []lawstore.OwnerSaid{
		{MessageID: "11111111-1111-4111-8111-111111111111", Transcript: tr, Thread: "local_6ab1ad67-09a8-4522-9b4a-a03125b10b2c", Host: "macpro", Harness: "codex", SaidAt: at.Add(time.Minute), Text: "我觉得B好，需要自动收集"},
		{MessageID: "22222222-2222-4222-8222-222222222222", Transcript: tr, SaidAt: at, Text: strings.Repeat("长", lawstore.OwnerSaidMax)},
	}
	added, err := lawstore.RecordOwnerSaid(ctx, w.rt, "controller", msgs)
	ok(t, err)
	if added != 2 {
		t.Fatalf("added %d, want 2", added)
	}
	// Positive control of the case above: posted again, nothing is added.
	again, err := lawstore.RecordOwnerSaid(ctx, w.rt, "controller", msgs)
	ok(t, err)
	if again != 0 {
		t.Fatalf("posted again: added %d", again)
	}
	got, err := lawstore.OwnerSaidSince(ctx, w.rt, at.Add(-time.Hour), 0)
	ok(t, err)
	if len(got) != 2 || got[0].MessageID != msgs[1].MessageID || !got[0].Truncated || len(got[0].Text) > lawstore.OwnerSaidMax ||
		got[1].Text != "我觉得B好，需要自动收集" || got[1].Thread == "" || got[1].Host != "macpro" ||
		got[1].Harness != "codex" || got[0].Harness != "" {
		t.Fatalf("read back %+v", got)
	}
	if later, _ := lawstore.OwnerSaidSince(ctx, w.rt, at.Add(30*time.Second), 0); len(later) != 1 {
		t.Fatalf("since filter: %d", len(later))
	}
	// Origin: 2026-12-09, 1-plan/I34: past limit OwnerSaidSince keeps the oldest (the issue book pages on by since),
	// OwnerSaidLatest the newest, both oldest first.
	if first, _ := lawstore.OwnerSaidSince(ctx, w.rt, at.Add(-time.Hour), 1); len(first) != 1 || first[0].MessageID != msgs[1].MessageID {
		t.Fatalf("limit keeps the oldest: %+v", first)
	}
	if last, _ := lawstore.OwnerSaidLatest(ctx, w.rt, at.Add(-time.Hour), 1); len(last) != 1 || last[0].MessageID != msgs[0].MessageID {
		t.Fatalf("latest keeps the newest: %+v", last)
	}
	for name, bad := range map[string]lawstore.OwnerSaid{
		"no id":      {Transcript: tr, SaidAt: at, Text: "x"},
		"no text":    {MessageID: msgs[0].MessageID, Transcript: tr, SaidAt: at},
		"no time":    {MessageID: msgs[0].MessageID, Transcript: tr, Text: "x"},
		"bad thread": {MessageID: msgs[0].MessageID, Transcript: tr, SaidAt: at, Text: "x", Thread: "thread-7"},
		// Origin: 2026-11-30 (LAW-18, the Codex collector): a harness is a short name.
		"bad harness": {MessageID: msgs[0].MessageID, Transcript: tr, SaidAt: at, Text: "x", Harness: "Codex CLI"},
	} {
		if _, err := lawstore.RecordOwnerSaid(ctx, w.rt, "controller", []lawstore.OwnerSaid{bad}); !errors.Is(err, eventlog.ErrInvalid) {
			t.Errorf("%s: err %v", name, err)
		}
	}
}

// Approvals line review 2026-12-01: presence turns on the newest message even past
// OwnerSaidSince's limit, which keeps the oldest.
func TestOwnerPresenceSinceReadsTheNewest(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	t0 := time.Date(2026, 12, 1, 4, 0, 0, 0, time.UTC)
	tr := "7274b722-9792-4ba2-bd5c-2dd8aff76cb5"
	_, err := lawstore.RecordOwnerSaid(ctx, w.rt, "controller", []lawstore.OwnerSaid{
		{MessageID: "55555555-5555-4555-8555-555555555555", Transcript: tr, SaidAt: t0, Text: "目前进度如何"},
		{MessageID: "66666666-6666-4666-8666-666666666666", Transcript: tr, SaidAt: t0.Add(time.Hour), Text: "我去睡了"},
	})
	ok(t, err)
	p, err := lawstore.OwnerPresenceSince(ctx, w.rt, t0.Add(-time.Hour))
	ok(t, err)
	if !p.Asleep || p.MessageID != "66666666-6666-4666-8666-666666666666" {
		t.Fatalf("the newest message says asleep, got %+v", p)
	}
}
