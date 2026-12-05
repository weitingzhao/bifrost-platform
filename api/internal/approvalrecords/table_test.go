package approvalrecords_test

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvalrecords"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
	"github.com/weitingzhao/bifrost-platform/api/internal/questions"
)

// Origin: TD-602 (2026-12-05), the store moves to the table. The API and the
// workers both write cards; each write reads the newest cards and writes its
// result under one lock, so no write is lost to another made at the same time.
func TestCardTableSerializesWriters(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	table := approvalrecords.CardTable{DB: db.Pool(t, db.Runtime)}
	at := time.Date(2026, 12, 5, 3, 0, 0, 0, time.UTC)
	const id = "appr_00000000000000c3"
	bump := func(docs []json.RawMessage) ([]approvals.Approval, []json.RawMessage, error) {
		n := 0
		for _, raw := range docs {
			var d struct {
				ID    string `json:"id"`
				Count int    `json:"count"`
			}
			if err := json.Unmarshal(raw, &d); err != nil {
				return nil, nil, err
			}
			if d.ID == id {
				n = d.Count
			}
		}
		doc, _ := json.Marshal(map[string]any{"id": id, "number": 1, "status": "pending", "count": n + 1})
		return []approvals.Approval{{ID: id, Number: 1, Action: "apply_manifest", Status: "pending", CreatedAt: at}},
			[]json.RawMessage{doc}, nil
	}
	const writers = 20
	var wg sync.WaitGroup
	errs := make(chan error, writers)
	for i := 0; i < writers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs <- table.Update(ctx, bump)
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	docs, err := table.Load(ctx)
	if err != nil || len(docs) != 1 {
		t.Fatalf("load: %d docs %v", len(docs), err)
	}
	var got struct {
		Count int `json:"count"`
	}
	if err := json.Unmarshal(docs[0], &got); err != nil || got.Count != writers {
		t.Fatalf("count %d after %d writers (a write was lost) %v", got.Count, writers, err)
	}
	// An fn error writes nothing.
	if err := table.Update(ctx, func([]json.RawMessage) ([]approvals.Approval, []json.RawMessage, error) {
		return nil, nil, context.Canceled
	}); err == nil {
		t.Fatal("fn error not returned")
	}
	if docs, _ = table.Load(ctx); len(docs) != 1 {
		t.Fatalf("docs after a refused write: %d", len(docs))
	}
}

// Origin: TD-602 (2026-12-05), the questions follow the cards to the table:
// the same lock serializes their writers.
func TestQuestionTableSerializesWriters(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	table := approvalrecords.QuestionTable{DB: db.Pool(t, db.Runtime)}
	at := time.Date(2026, 12, 5, 3, 0, 0, 0, time.UTC)
	const id = "q_00000000000000c3"
	bump := func(docs []json.RawMessage) ([]questions.Question, []json.RawMessage, error) {
		n := 0
		for _, raw := range docs {
			var d struct {
				ID    string `json:"id"`
				Count int    `json:"count"`
			}
			if err := json.Unmarshal(raw, &d); err != nil {
				return nil, nil, err
			}
			if d.ID == id {
				n = d.Count
			}
		}
		doc, _ := json.Marshal(map[string]any{"id": id, "status": "open", "count": n + 1})
		return []questions.Question{{ID: id, Status: "open", CreatedAt: at}}, []json.RawMessage{doc}, nil
	}
	const writers = 20
	var wg sync.WaitGroup
	errs := make(chan error, writers)
	for i := 0; i < writers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs <- table.Update(ctx, bump)
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	docs, err := table.Load(ctx)
	if err != nil || len(docs) != 1 {
		t.Fatalf("load: %d docs %v", len(docs), err)
	}
	var got struct {
		Count int `json:"count"`
	}
	if err := json.Unmarshal(docs[0], &got); err != nil || got.Count != writers {
		t.Fatalf("count %d after %d writers (a write was lost) %v", got.Count, writers, err)
	}
}
