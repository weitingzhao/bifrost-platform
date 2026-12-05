package approvals

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"sync"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/statefile"
)

// Origin: TD-602 (2026-12-05). PROD record-rows read equal three days after
// the dual write began (cards 68/68, questions 295/295), so the store moves to
// the table. The cards must behave as they did on the ConfigMap, the
// ConfigMap must stay a current copy (unsetting APPROVAL_STORE is the way
// back), and a number is never given twice.

// memRows is the table in memory: the newest document of each card, one
// writer at a time as the store lock makes it.
type memRows struct {
	mu     sync.Mutex
	docs   map[string]json.RawMessage
	writes int
	fail   error
}

func (m *memRows) Load(context.Context) ([]json.RawMessage, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]json.RawMessage, 0, len(m.docs))
	for _, d := range m.docs {
		out = append(out, d)
	}
	return out, nil
}

func (m *memRows) Update(_ context.Context, fn func([]json.RawMessage) ([]Approval, []json.RawMessage, error)) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail != nil {
		return m.fail
	}
	cur := make([]json.RawMessage, 0, len(m.docs))
	for _, d := range m.docs {
		cur = append(cur, d)
	}
	cards, docs, err := fn(cur)
	if err != nil {
		return err
	}
	for i, a := range cards {
		m.docs[a.ID] = docs[i]
		m.writes++
	}
	return nil
}

func tableService(t *testing.T) (*Service, *memRows, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "approvals")
	svc := New(path, nil)
	rows := &memRows{docs: map[string]json.RawMessage{}}
	return svc, rows, path
}

func TestTableTakesTheConfigMapCardsAndKeepsTheCopy(t *testing.T) {
	svc, rows, path := tableService(t)
	before, _ := claimed(t, svc) // written while the ConfigMap is the record
	if err := svc.SetRows(rows); err != nil {
		t.Fatal(err)
	}
	if _, ok := rows.docs[before.ID]; !ok {
		t.Fatalf("the switch did not copy %s into the table", before.ID)
	}
	got, ok := svc.get(before.ID)
	if !ok || got.Status != StatusRunning {
		t.Fatalf("read after the switch: %+v %v", got, ok)
	}
	// A card made after the switch is in the table and in the ConfigMap copy,
	// with the next number.
	after, _ := claimed(t, svc)
	if after.Number != before.Number+1 {
		t.Fatalf("numbers %d then %d", before.Number, after.Number)
	}
	if _, ok := rows.docs[after.ID]; !ok {
		t.Fatal("a new card did not reach the table")
	}
	data, err := statefile.ReadFileContext(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	cm, err := parse(data)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := cm.find(after.ID); !ok || cm.LastNumber != after.Number {
		t.Fatalf("ConfigMap copy: last_number %d, has new card %v", cm.LastNumber, ok)
	}
	// Positive control for the copy: going back reads the same cards.
	back := New(path, nil)
	if got, ok := back.get(after.ID); !ok || got.Status != StatusRunning {
		t.Fatalf("ConfigMap reader after the table: %+v %v", got, ok)
	}
}

// A number survives a card that held it being gone from the table: the
// ConfigMap's last_number at the switch is the floor.
func TestTableNumbersPastTheConfigMapCounter(t *testing.T) {
	svc, rows, path := tableService(t)
	if err := statefile.Update(path, func([]byte) ([]byte, error) {
		return []byte(`{"last_number":40,"approvals":[]}`), nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := svc.SetRows(rows); err != nil {
		t.Fatal(err)
	}
	rec, _ := claimed(t, svc)
	if rec.Number != 41 {
		t.Fatalf("number %d, want 41", rec.Number)
	}
}

// A table that cannot be written fails the write; nothing reaches the copy.
func TestTableWriteErrorFailsTheChange(t *testing.T) {
	svc, rows, path := tableService(t)
	if err := svc.SetRows(rows); err != nil {
		t.Fatal(err)
	}
	rows.fail = errors.New("db down")
	err := svc.store.update(func(doc *file) error {
		doc.put(Approval{ID: "appr_x", Number: doc.nextNumber(), Status: StatusPending})
		return nil
	})
	if err == nil {
		t.Fatal("a failed table write was reported as stored")
	}
	if data, _ := statefile.ReadFileContext(context.Background(), path); len(data) != 0 {
		cm, _ := parse(data)
		if _, ok := cm.find("appr_x"); ok {
			t.Fatal("the ConfigMap copy has a card the table refused")
		}
	}
	// Positive control: the same write goes through once the table takes it.
	rows.fail = nil
	if err := svc.store.update(func(doc *file) error {
		doc.put(Approval{ID: "appr_x", Number: doc.nextNumber(), Status: StatusPending})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if _, ok := svc.get("appr_x"); !ok {
		t.Fatal("card not read back")
	}
}

// A failed switch leaves the store on the ConfigMap.
func TestTableSwitchErrorStaysOnTheConfigMap(t *testing.T) {
	svc, rows, _ := tableService(t)
	rows.fail = errors.New("no table")
	if err := svc.SetRows(rows); err == nil {
		t.Fatal("switch reported success")
	}
	if svc.store.table.Load() != nil {
		t.Fatal("store moved to a table that refused the first copy")
	}
	rec, _ := claimed(t, svc)
	if got, ok := svc.get(rec.ID); !ok || got.ID != rec.ID {
		t.Fatal("ConfigMap store no longer works after a failed switch")
	}
}
