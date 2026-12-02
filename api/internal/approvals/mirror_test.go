package approvals

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

// Origin: TD-602 (2026-12-02). The cards are written as rows beside their
// ConfigMap; a store write must hand the mirror exactly the cards it
// changed (the new one on create, only the decided one on reject), and the
// first copy at install must hand it every card.
func TestMirrorGetsTheChangedCards(t *testing.T) {
	svc := New(filepath.Join(t.TempDir(), "approvals"), nil)
	first := svc.create(context.Background(), "s", "drain_node", "because", "uncordon", map[string]any{"name": "n1"})
	if first.Status != http.StatusCreated {
		t.Fatal(first.Body)
	}
	var mu sync.Mutex
	var got [][]string
	seeded := make(chan struct{}, 1)
	svc.SetMirror(func(_ context.Context, cards []Approval, docs []json.RawMessage) error {
		mu.Lock()
		defer mu.Unlock()
		ids := make([]string, len(cards))
		for i, a := range cards {
			ids[i] = a.ID + ":" + a.Status
			var back map[string]any
			if json.Unmarshal(docs[i], &back) != nil || back["id"] != a.ID {
				t.Errorf("doc of %s is not the card", a.ID)
			}
		}
		got = append(got, ids)
		if len(got) == 1 {
			seeded <- struct{}{}
		}
		return nil
	})
	select {
	case <-seeded:
	case <-time.After(5 * time.Second):
		t.Fatal("the first copy never came")
	}
	second := svc.create(context.Background(), "s", "drain_node", "because", "uncordon", map[string]any{"name": "n2"})
	if second.Status != http.StatusCreated {
		t.Fatal(second.Body)
	}
	if out := svc.reject(first.Approval.ID, "no"); out.Status != http.StatusOK {
		t.Fatalf("reject: %d %v", out.Status, out.Body)
	}
	mu.Lock()
	defer mu.Unlock()
	want := [][]string{
		{first.Approval.ID + ":" + StatusPending},
		{second.Approval.ID + ":" + StatusPending},
		{first.Approval.ID + ":" + StatusRejected},
	}
	if len(got) != len(want) {
		t.Fatalf("mirror calls = %v, want %v", got, want)
	}
	for i := range want {
		if len(got[i]) != len(want[i]) || got[i][0] != want[i][0] {
			t.Fatalf("call %d = %v, want %v", i, got[i], want[i])
		}
	}
}
