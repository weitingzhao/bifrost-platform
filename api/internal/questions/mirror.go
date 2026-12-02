package questions

import (
	"bytes"
	"context"
	"encoding/json"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
	"log/slog"
	"time"
)

// Mirror receives the questions a store write changed, each with its
// document, after the write succeeded (TD-602: the questions as rows, written
// beside the ConfigMap until reads move there). It must not fail the write:
// a mirror that cannot write logs, and the next write of the question, or the
// start, writes it again.
type Mirror func(ctx context.Context, qs []Question, docs []json.RawMessage) error

const mirrorTimeout = 5 * time.Second

// SetMirror installs the mirror and hands it every question the store holds
// now, in the background, so the rows start equal to the store.
func (s *Service) SetMirror(m Mirror) {
	s.store.mirror = m
	if m == nil || s.store.path == "" {
		return
	}
	safego.Go("question-rows-first-copy", func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		raw, err := s.store.readBytesContext(ctx)
		var doc *document
		if err == nil {
			doc, err = parse(raw)
		}
		if err != nil {
			slog.Warn("question rows: the store could not be read for the first copy", "err", err)
			return
		}
		qs, docs := changedQuestions(nil, doc.Questions)
		if err := m(ctx, qs, docs); err != nil {
			slog.Warn("question rows: first copy not written", "questions", len(qs), "err", err)
		}
	})
}

func questionDocs(qs []Question) map[string]json.RawMessage {
	out := make(map[string]json.RawMessage, len(qs))
	for _, q := range qs {
		if raw, err := json.Marshal(q); err == nil {
			out[q.ID] = raw
		}
	}
	return out
}

func changedQuestions(before map[string]json.RawMessage, after []Question) ([]Question, []json.RawMessage) {
	var qs []Question
	var docs []json.RawMessage
	for _, q := range after {
		raw, err := json.Marshal(q)
		if err != nil {
			continue
		}
		if old, ok := before[q.ID]; ok && bytes.Equal(old, raw) {
			continue
		}
		qs = append(qs, q)
		docs = append(docs, raw)
	}
	return qs, docs
}

func (s *store) mirrorChanged(qs []Question, docs []json.RawMessage) {
	if s.mirror == nil || len(qs) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), mirrorTimeout)
	defer cancel()
	if err := s.mirror(ctx, qs, docs); err != nil {
		slog.Warn("question rows: changed questions not written", "questions", len(qs), "err", err)
	}
}
