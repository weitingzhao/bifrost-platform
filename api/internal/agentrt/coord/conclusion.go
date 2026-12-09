package coord

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"

	writer "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/threadinbox"
)

// PostConclusion is the platform's own conclusion, once per record/state.
// It reuses the idempotency table with a permanent receipt (ordinary request
// keys expire after seven days). Receipt, message, artifact, event and outbox
// signal commit together. There is no HTTP route that accepts this sender.
func PostConclusion(ctx context.Context, db eventlog.DB, key, to, body string) error {
	return PostConclusionCaused(ctx, db, key, to, body, 0)
}

// PostConclusionCaused is PostConclusion for a conclusion that answers a
// ledger event (the bus dispatcher's wake): the letter's events
// name it as their cause.
func PostConclusionCaused(ctx context.Context, db eventlog.DB, key, to, body string, cause int64) error {
	if to == "" || threadinbox.Recipient(to) != to {
		return nil
	}
	// approval: and question: are those flows' conclusions; sub: is the bus
	// dispatcher's wake (sub:<row>:<event>, bus/subscribe), one per row and
	// event; without the sub: prefix the dispatcher's wake is refused.
	if !strings.HasPrefix(key, "approval:") && !strings.HasPrefix(key, "question:") && !strings.HasPrefix(key, "sub:") {
		return eventlog.Invalid("a conclusion names its approval, question or subscription")
	}
	id := "thread-conclusion|" + key
	sum := sha256.Sum256([]byte(key))
	return eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		return writer.Once(ctx, tx, id, "thread-conclusion", hex.EncodeToString(sum[:]), func() (map[string]any, error) {
			kind, err := writer.ActorKind(ctx, tx, to)
			if errors.Is(err, pgx.ErrNoRows) || err == nil && kind != "thread" {
				return nil, nil // never register or revive a recipient on someone else's behalf
			}
			if err != nil {
				return nil, err
			}
			msg, err := postMessageAs(ctx, tx, "controller", to, "note", []byte(body), "", "", true, cause, "")
			if err != nil {
				return nil, err
			}
			return map[string]any{"message_id": msg}, nil
		})
	})
}
