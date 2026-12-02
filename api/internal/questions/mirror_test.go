package questions

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"
)

// Origin: TD-602 (2026-12-02). The questions are written as rows beside
// their ConfigMap; a store write must hand the mirror only the questions it
// changed.
func TestMirrorGetsTheChangedQuestions(t *testing.T) {
	s := &store{path: filepath.Join(t.TempDir(), "questions")}
	var got []string
	s.mirror = func(_ context.Context, qs []Question, _ []json.RawMessage) error {
		for _, q := range qs {
			got = append(got, q.ID+":"+q.Status)
		}
		return nil
	}
	at := time.Date(2026, 12, 2, 15, 0, 0, 0, time.UTC)
	add := func(id string) func(*document) error {
		return func(d *document) error {
			d.Questions = append(d.Questions, Question{ID: id, Status: "open", CreatedAt: at})
			return nil
		}
	}
	if err := s.update(add("q_a")); err != nil {
		t.Fatal(err)
	}
	if err := s.update(add("q_b")); err != nil {
		t.Fatal(err)
	}
	// Positive control: an unchanged write hands nothing.
	if err := s.update(func(*document) error { return errNoChange }); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0] != "q_a:open" || got[1] != "q_b:open" {
		t.Fatalf("mirrored %v, want [q_a:open q_b:open]", got)
	}
}
