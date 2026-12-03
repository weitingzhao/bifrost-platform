package wallrefusal

import (
	"context"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: LAW-17 v8 四 (2026-12-03): three approvals walls refused without a
// record, so their value could not be read. A record must never fail or block
// the refusal itself: with no runtime wired (DB nil, or a DB func giving nil)
// it writes nothing, and what it keeps of a request is cut on a rune.
func TestRefusedWithoutARuntimeWritesNothing(t *testing.T) {
	Recorder{}.Refused(context.Background(), "questions.body_cap", "x", "y")
	Recorder{DB: func() eventlog.DB { return nil }}.Refused(context.Background(), "questions.body_cap", "x", "y")
}

func TestClipKeepsWholeRunes(t *testing.T) {
	s := strings.Repeat("台", 200) // 3 bytes each
	got := clip(s)
	if len(got) > maxDetail || !utf8.ValidString(got) {
		t.Fatalf("clip gave %d bytes, valid %v", len(got), utf8.ValidString(got))
	}
	if clip("short") != "short" {
		t.Fatal("a short detail is kept whole")
	}
}
