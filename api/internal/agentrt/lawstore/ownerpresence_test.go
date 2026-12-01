package lawstore

import (
	"testing"
	"time"
)

// LAW-6 八 (cards reach his phone; none while he sleeps), LAW-6.5 landing 2026-12-01:
// his last short going-to-bed line means asleep; any later word means awake.
func TestPresenceOfReadsTheLastMessage(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 4, 0, 0, 0, time.UTC)
	night := OwnerSaid{MessageID: "a", SaidAt: t0, Text: "我去睡了"}
	if p := PresenceOf([]OwnerSaid{night}); !p.Asleep || p.MessageID != "a" || !p.Since.Equal(t0) {
		t.Fatalf("a short going-to-bed line is asleep, got %+v", p)
	}
	morning := OwnerSaid{MessageID: "b", SaidAt: t0.Add(8 * time.Hour), Text: "目前进度如何"}
	if p := PresenceOf([]OwnerSaid{morning, night}); p.Asleep {
		t.Fatalf("a later message wakes him, got %+v", p)
	}
}

// Control for the case above: a long message that talks about sleep is not him going to sleep.
func TestPresenceOfIgnoresLongTalkAboutSleep(t *testing.T) {
	m := OwnerSaid{MessageID: "c", SaidAt: time.Now(), Text: "以后他睡了以后就不要再建卡了，这条规则请写进法里，审批线来落地"}
	if p := PresenceOf([]OwnerSaid{m}); p.Asleep {
		t.Fatalf("talk about sleep is not asleep, got %+v", p)
	}
	if p := PresenceOf(nil); p.Asleep {
		t.Fatal("no messages is not asleep")
	}
}
