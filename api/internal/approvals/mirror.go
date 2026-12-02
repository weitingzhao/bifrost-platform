package approvals

import (
	"bytes"
	"context"
	"encoding/json"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
	"log/slog"
	"time"
)

// Mirror receives the cards a store write changed, each with its document as
// stored (unknown keys kept), after the write succeeded (TD-602: the cards as
// rows, written beside the ConfigMap until reads move there). It must not
// fail the write: a mirror that cannot write logs and the next write of the
// card, or the start, writes it again.
type Mirror func(ctx context.Context, cards []Approval, docs []json.RawMessage) error

// mirrorTimeout bounds one mirror call after a write.
const mirrorTimeout = 5 * time.Second

// SetMirror installs the mirror and hands it every card the store holds now,
// in the background, so the rows start equal to the store.
func (s *Service) SetMirror(m Mirror) {
	s.store.mirror = m
	if m == nil {
		return
	}
	safego.Go("approval-rows-first-copy", func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		doc, err := s.store.readContext(ctx)
		if err != nil {
			slog.Warn("approval rows: the store could not be read for the first copy", "err", err)
			return
		}
		cards, docs := changedCards(nil, doc.Approvals)
		if err := m(ctx, cards, docs); err != nil {
			slog.Warn("approval rows: first copy not written", "cards", len(cards), "err", err)
		}
	})
}

// docsByID marshals each card as the store writes it.
func docsByID(cards []Approval) map[string]json.RawMessage {
	out := make(map[string]json.RawMessage, len(cards))
	for _, a := range cards {
		if raw, err := marshalApproval(a); err == nil {
			out[a.ID] = raw
		}
	}
	return out
}

// changedCards are the cards of after whose document is not the same in
// before (nil before: all of them).
func changedCards(before map[string]json.RawMessage, after []Approval) ([]Approval, []json.RawMessage) {
	var cards []Approval
	var docs []json.RawMessage
	for _, a := range after {
		raw, err := marshalApproval(a)
		if err != nil {
			continue
		}
		if old, ok := before[a.ID]; ok && bytes.Equal(old, raw) {
			continue
		}
		cards = append(cards, a)
		docs = append(docs, raw)
	}
	return cards, docs
}

// mirrorChanged hands the changed cards to the mirror, if any.
func (s *store) mirrorChanged(cards []Approval, docs []json.RawMessage) {
	if s.mirror == nil || len(cards) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), mirrorTimeout)
	defer cancel()
	if err := s.mirror(ctx, cards, docs); err != nil {
		slog.Warn("approval rows: changed cards not written", "cards", len(cards), "err", err)
	}
}
