package questions

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/statefile"
)

// Origin: TD-602 (2026-12-05). PROD record-rows read equal for the questions
// (295/295) and the cards moved to the table that day, so the questions follow.
// They must behave as they did on the ConfigMap, the ConfigMap must stay a
// current copy (unsetting QUESTION_STORE is the way back), and a number is
// never given twice.

// memRows is the table in memory: the newest document of each question, one
// writer at a time as the store lock makes it.
type memRows struct {
	mu   sync.Mutex
	docs map[string]json.RawMessage
	fail error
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

func (m *memRows) Update(_ context.Context, fn func([]json.RawMessage) ([]Question, []json.RawMessage, error)) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail != nil {
		return m.fail
	}
	cur := make([]json.RawMessage, 0, len(m.docs))
	for _, d := range m.docs {
		cur = append(cur, d)
	}
	qs, docs, err := fn(cur)
	if err != nil {
		return err
	}
	for i, q := range qs {
		m.docs[q.ID] = docs[i]
	}
	return nil
}

func newMemRows() *memRows { return &memRows{docs: map[string]json.RawMessage{}} }

func configMapDoc(t *testing.T, s *Service) *document {
	t.Helper()
	raw, err := s.store.readConfigMap(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	doc, err := parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return doc
}

func TestQuestionTableTakesTheConfigMapAndKeepsTheCopy(t *testing.T) {
	s := testSvc(t)
	before := mustCreate(t, s, "s1", keyN(1), nil) // written while the ConfigMap is the record
	rows := newMemRows()
	if err := s.SetRows(rows); err != nil {
		t.Fatal(err)
	}
	if _, ok := rows.docs[before["id"].(string)]; !ok {
		t.Fatalf("the switch did not copy %v into the table", before["id"])
	}
	after := mustCreate(t, s, "s1", keyN(2), map[string]any{"title": "Which node runs the job?"})
	id := after["id"].(string)
	if _, ok := rows.docs[id]; !ok {
		t.Fatal("a new question did not reach the table")
	}
	doc, err := s.load()
	if err != nil {
		t.Fatal(err)
	}
	if len(doc.Questions) != 2 || doc.LastNumber != 2 {
		t.Fatalf("read after the switch: %d questions, last_number %d", len(doc.Questions), doc.LastNumber)
	}
	if res := answer(t, s, id, nil); res.Code != http.StatusOK {
		t.Fatalf("answer on the table: %d %v", res.Code, res.Body)
	}
	cm := configMapDoc(t, s)
	i, ok := cm.find(id)
	if !ok || cm.Questions[i].Status != StatusAnswered || cm.LastNumber != 2 {
		t.Fatalf("ConfigMap copy: found %v, last_number %d", ok, cm.LastNumber)
	}
	// Positive control for the copy: going back reads the same questions.
	back := New(s.store.path, nil)
	bd, err := back.load()
	if err != nil {
		t.Fatal(err)
	}
	if j, ok := bd.find(id); !ok || bd.Questions[j].Status != StatusAnswered {
		t.Fatal("ConfigMap reader after the table does not see the answer")
	}
}

// The ConfigMap's last_number at the switch is the floor.
func TestQuestionTableNumbersPastTheConfigMapCounter(t *testing.T) {
	s := testSvc(t)
	if err := statefile.Update(s.store.path, func([]byte) ([]byte, error) {
		return []byte(`{"last_number":40,"questions":[]}`), nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.SetRows(newMemRows()); err != nil {
		t.Fatal(err)
	}
	mustCreate(t, s, "s1", keyN(1), nil)
	doc, err := s.load()
	if err != nil || len(doc.Questions) != 1 || doc.Questions[0].Number != 41 {
		t.Fatalf("number after floor 40: %+v %v", doc, err)
	}
}

// A table that cannot be written fails the write; nothing reaches the copy.
func TestQuestionTableWriteErrorFailsTheChange(t *testing.T) {
	s := testSvc(t)
	rows := newMemRows()
	if err := s.SetRows(rows); err != nil {
		t.Fatal(err)
	}
	rows.fail = errors.New("db down")
	if res := ask(t, s, "s1", keyN(1), nil); res.Code != http.StatusInternalServerError {
		t.Fatalf("create with the table down: %d %v", res.Code, res.Body)
	}
	if cm := configMapDoc(t, s); len(cm.Questions) != 0 {
		t.Fatal("the ConfigMap copy has a question the table refused")
	}
	// Positive control: the same create goes through once the table takes it.
	rows.fail = nil
	mustCreate(t, s, "s1", keyN(1), nil)
}

// A failed switch leaves the store on the ConfigMap.
func TestQuestionTableSwitchErrorStaysOnTheConfigMap(t *testing.T) {
	s := testSvc(t)
	rows := newMemRows()
	rows.fail = errors.New("no table")
	if err := s.SetRows(rows); err == nil {
		t.Fatal("switch reported success")
	}
	if s.store.table.Load() != nil {
		t.Fatal("store moved to a table that refused the first copy")
	}
	mustCreate(t, s, "s1", keyN(1), nil)
	if len(configMapDoc(t, s).Questions) != 1 {
		t.Fatal("ConfigMap store no longer works after a failed switch")
	}
}

// The table keeps the questions a write cut; a read cuts them again, so the
// store answers what the ConfigMap would.
func TestQuestionTableReadCutsLikeTheConfigMap(t *testing.T) {
	s := testSvc(t)
	s.store.keep, s.store.keepOverride = 2, true
	rows := newMemRows()
	if err := s.SetRows(rows); err != nil {
		t.Fatal(err)
	}
	at := time.Date(2026, 12, 5, 3, 0, 0, 0, time.UTC)
	for i := 1; i <= 4; i++ {
		q := Question{ID: "q_000000000000000" + string(rune('0'+i)), Number: i, Status: StatusExpired,
			CreatedAt: at, ExpiresAt: at.Add(time.Duration(i) * time.Minute)}
		raw, _ := json.Marshal(q)
		rows.docs[q.ID] = raw
	}
	doc, err := s.load()
	if err != nil {
		t.Fatal(err)
	}
	if len(doc.Questions) != 2 || doc.LastNumber != 4 {
		t.Fatalf("read: %d questions, last_number %d; want 2 and 4", len(doc.Questions), doc.LastNumber)
	}
	for _, q := range doc.Questions {
		if q.Number < 3 {
			t.Fatalf("kept the older question %d over a newer one", q.Number)
		}
	}
}
