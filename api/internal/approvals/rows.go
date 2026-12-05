package approvals

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sort"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/statefile"
)

// Rows is the cards' table (TD-602): once set, the store reads and writes the
// cards there and the ConfigMap document becomes a copy written after each
// change, so a binary without the table, or APPROVAL_STORE unset, still finds
// every open card where it always did.
type Rows interface {
	// Load answers the newest document of every card the table holds.
	Load(ctx context.Context) ([]json.RawMessage, error)
	// Update runs fn in one transaction that holds the cards' lock: fn gets
	// the newest document of every card and answers the cards to write as
	// their next rows. An fn error rolls the transaction back and is returned.
	Update(ctx context.Context, fn func(docs []json.RawMessage) ([]Approval, []json.RawMessage, error)) error
}

// rowsTimeout bounds one read or write of the table.
const rowsTimeout = 10 * time.Second

// SetRows moves the store to the table. Until now the ConfigMap was the
// record, so every card it holds is first written as its next row where the
// row differs (none, while the dual write kept them equal). floor is the
// ConfigMap's last_number at the switch, so a number is never given twice
// even if the card that held the highest one was dropped before the rows
// began. An error leaves the store on the ConfigMap.
func (s *Service) SetRows(r Rows) error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	cm, err := s.store.readConfigMap(ctx)
	if err != nil {
		return err
	}
	err = r.Update(ctx, func([]json.RawMessage) ([]Approval, []json.RawMessage, error) {
		cards, docs := changedCards(nil, cm.Approvals)
		return cards, docs, nil
	})
	if err != nil {
		return err
	}
	s.store.table.Store(&tableState{rows: r, floor: cm.LastNumber})
	s.store.mirror = nil
	s.store.gen.Add(1)
	return nil
}

// tableState is the table the store reads and writes, once SetRows ran.
type tableState struct {
	rows  Rows
	floor int
}

// fromRows builds the document the store has always answered: every open
// card and the newest terminal ones (prune), numbered past floor.
func fromRows(docs []json.RawMessage, floor int) (file, error) {
	doc := file{LastNumber: floor, Approvals: make([]Approval, 0, len(docs))}
	for _, raw := range docs {
		a, err := parseApproval(raw)
		if err != nil {
			return file{}, err
		}
		if a.Number > doc.LastNumber {
			doc.LastNumber = a.Number
		}
		doc.Approvals = append(doc.Approvals, a)
	}
	// The table answers in no order; the document kept cards by number.
	sort.SliceStable(doc.Approvals, func(i, j int) bool { return doc.Approvals[i].Number < doc.Approvals[j].Number })
	doc.prune()
	return doc, nil
}

func (s *store) readRows(ctx context.Context, t *tableState) (file, error) {
	ctx, cancel := context.WithTimeout(ctx, rowsTimeout)
	defer cancel()
	docs, err := t.rows.Load(ctx)
	if err != nil {
		return file{}, err
	}
	return fromRows(docs, t.floor)
}

func (s *store) updateRows(t *tableState, mutate func(doc *file) error) error {
	ctx, cancel := context.WithTimeout(context.Background(), rowsTimeout)
	defer cancel()
	var after file
	pruned := 0
	err := t.rows.Update(ctx, func(docs []json.RawMessage) ([]Approval, []json.RawMessage, error) {
		doc, err := fromRows(docs, t.floor)
		if err != nil {
			return nil, nil, err
		}
		before := docsByID(doc.Approvals)
		if err := mutate(&doc); err != nil {
			return nil, nil, err
		}
		n := len(doc.Approvals)
		doc.prune()
		pruned = n - len(doc.Approvals)
		after = doc
		cards, raws := changedCards(before, doc.Approvals)
		return cards, raws, nil
	})
	if errors.Is(err, errNoChange) {
		return nil
	}
	if err != nil {
		return err
	}
	if pruned > 0 {
		slog.Info("approval business records pruned; conclusions follow retained records", "count", pruned)
	}
	s.gen.Add(1)
	s.copyToConfigMap(after)
	return nil
}

// copyToConfigMap writes the document to the ConfigMap after a table write,
// keeping its top-level keys this binary does not know. A failure is logged:
// the table holds the change, and the next write copies it again.
func (s *store) copyToConfigMap(doc file) {
	if s.path == "" {
		return
	}
	err := statefile.Update(s.path, func(old []byte) ([]byte, error) {
		prev, err := parse(old)
		if err != nil {
			return nil, err
		}
		extra := prev.extra
		for k, v := range doc.extra {
			if extra == nil {
				extra = map[string]json.RawMessage{}
			}
			extra[k] = v
		}
		doc.extra = extra
		if prev.LastNumber > doc.LastNumber {
			doc.LastNumber = prev.LastNumber
		}
		return doc.marshal()
	})
	if err != nil {
		slog.Warn("approvals: the ConfigMap copy was not written; the table holds the change", "err", err)
	}
}
