package questions

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sort"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/statefile"
)

// Rows is the questions' table (TD-602): once set, the store reads and writes
// the questions there and the ConfigMap document becomes a copy written after
// each change, so a binary without the table, or APPROVAL_STORE unset, still
// finds every open question where it always did.
type Rows interface {
	// Load answers the newest document of every question the table holds.
	Load(ctx context.Context) ([]json.RawMessage, error)
	// Update runs fn in one transaction that holds the questions' lock: fn
	// gets the newest document of every question and answers the questions to
	// write as their next rows. An fn error rolls the transaction back and is
	// returned.
	Update(ctx context.Context, fn func(docs []json.RawMessage) ([]Question, []json.RawMessage, error)) error
}

// rowsTimeout bounds one read or write of the table.
const rowsTimeout = 10 * time.Second

// tableState is the table the store reads and writes, once SetRows ran.
type tableState struct {
	rows  Rows
	floor int
	now   func() time.Time
}

// SetRows moves the store to the table. Until now the ConfigMap was the
// record, so every question it holds is first written as its next row where
// the row differs (none, while the dual write kept them equal). floor is the
// ConfigMap's last_number at the switch, so a number is never given twice.
// An error leaves the store on the ConfigMap.
func (s *Service) SetRows(r Rows) error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	raw, err := s.store.readConfigMap(ctx)
	if err != nil {
		return err
	}
	cm, err := parse(raw)
	if err != nil {
		return err
	}
	err = r.Update(ctx, func([]json.RawMessage) ([]Question, []json.RawMessage, error) {
		qs, docs := changedQuestions(nil, cm.Questions)
		return qs, docs, nil
	})
	if err != nil {
		return err
	}
	s.store.table.Store(&tableState{rows: r, floor: cm.LastNumber, now: s.clock})
	s.store.mirror = nil
	return nil
}

// fromRows builds the document the ConfigMap would hold: every question the
// table has, numbered past floor, cut by the same rules a write applies
// (prune, then the byte budget). The table keeps the questions a write cut;
// those were ordinary and stay ordinary, so cutting again drops the same ones.
func (s *store) fromRows(docs []json.RawMessage, t *tableState) (*document, []byte, error) {
	doc := &document{LastNumber: t.floor, Questions: make([]Question, 0, len(docs)), asOf: t.now()}
	for _, raw := range docs {
		var q Question
		if err := json.Unmarshal(raw, &q); err != nil {
			return nil, nil, err
		}
		if q.Number > doc.LastNumber {
			doc.LastNumber = q.Number
		}
		doc.Questions = append(doc.Questions, q)
	}
	// The table answers in no order; the document kept questions by number.
	sort.SliceStable(doc.Questions, func(i, j int) bool { return doc.Questions[i].Number < doc.Questions[j].Number })
	raw, err := s.cut(doc)
	if err != nil {
		return nil, nil, err
	}
	return doc, raw, nil
}

// cut applies prune and the byte budget and answers the document's bytes.
func (s *store) cut(doc *document) ([]byte, error) {
	doc.prune(s.keepCount())
	raw, err := doc.marshal()
	if err != nil {
		return nil, err
	}
	for len(raw) > s.limit() && doc.dropOldestOrdinary() {
		if raw, err = doc.marshal(); err != nil {
			return nil, err
		}
	}
	if len(raw) > s.limit() {
		return nil, errTooBig
	}
	return raw, nil
}

func (s *store) readRows(ctx context.Context, t *tableState) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, rowsTimeout)
	defer cancel()
	docs, err := t.rows.Load(ctx)
	if err != nil {
		return nil, err
	}
	_, raw, err := s.fromRows(docs, t)
	return raw, err
}

// updateRows is update on the table: run is the same step a ConfigMap write
// runs, given the document the table builds; the questions it changed are
// written as their next rows, then the result is copied to the ConfigMap.
func (s *store) updateRows(t *tableState, run func(old []byte) ([]byte, error)) error {
	ctx, cancel := context.WithTimeout(context.Background(), rowsTimeout)
	defer cancel()
	var after []byte
	err := t.rows.Update(ctx, func(docs []json.RawMessage) ([]Question, []json.RawMessage, error) {
		doc, old, err := s.fromRows(docs, t)
		if err != nil {
			return nil, nil, err
		}
		before := questionDocs(doc.Questions)
		next, err := run(old)
		if err != nil {
			return nil, nil, err
		}
		nd, err := parse(next)
		if err != nil {
			return nil, nil, err
		}
		after = next
		qs, raws := changedQuestions(before, nd.Questions)
		return qs, raws, nil
	})
	if err != nil {
		return err
	}
	s.copyToConfigMap(after)
	return nil
}

// copyToConfigMap writes the document to the ConfigMap after a table write.
// A failure is logged: the table holds the change, and the next write copies
// it again.
func (s *store) copyToConfigMap(raw []byte) {
	if s.path == "" {
		return
	}
	err := statefile.Update(s.path, func(old []byte) ([]byte, error) {
		prev, err := parse(old)
		if err != nil {
			return nil, err
		}
		doc, err := parse(raw)
		if err != nil {
			return nil, err
		}
		if prev.LastNumber <= doc.LastNumber {
			return raw, nil
		}
		doc.LastNumber = prev.LastNumber
		return doc.marshal()
	})
	if err != nil && !errors.Is(err, errNoChange) {
		slog.Warn("questions: the ConfigMap copy was not written; the table holds the change", "err", err)
	}
}
