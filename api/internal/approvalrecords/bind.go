package approvalrecords

import (
	"context"
	"encoding/json"
	"log/slog"
	"os"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
	"github.com/weitingzhao/bifrost-platform/api/internal/questions"
)

// Bind writes the approval cards and the questions to the Owner as rows
// beside their ConfigMaps, once the agent runtime's database is connected.
// With APPROVAL_STORE=table the cards are read and written in the table and
// the ConfigMap is their copy (unset it to go back: the copy is current);
// QUESTION_STORE=table does the same for the questions. A nil service is left
// alone.
func Bind(db eventlog.DB, cards *approvals.Service, qs *questions.Service) {
	if db == nil {
		return
	}
	if cards != nil && os.Getenv("APPROVAL_STORE") == "table" {
		if err := cards.SetRows(CardTable{DB: db}); err != nil {
			slog.Error("approvals: the cards stay in the ConfigMap; the table could not take them", "err", err)
		} else {
			slog.Info("approvals: the cards are read and written in agentrt.approval_record")
			cards = nil
		}
	}
	if cards != nil {
		cards.SetMirror(func(ctx context.Context, list []approvals.Approval, docs []json.RawMessage) error {
			rows := make([]Row, len(list))
			for i, a := range list {
				rows[i] = Row{ID: a.ID, Number: int64(a.Number), Action: a.Action, Status: a.Status,
					Requester: a.Requester, CreatedAt: a.CreatedAt, Doc: docs[i]}
			}
			_, err := Write(ctx, db, Approvals, rows)
			return err
		})
	}
	if qs != nil && os.Getenv("QUESTION_STORE") == "table" {
		if err := qs.SetRows(QuestionTable{DB: db}); err != nil {
			slog.Error("questions: the questions stay in the ConfigMap; the table could not take them", "err", err)
		} else {
			slog.Info("questions: the questions are read and written in agentrt.question_record")
			qs = nil
		}
	}
	if qs != nil {
		qs.SetMirror(func(ctx context.Context, list []questions.Question, docs []json.RawMessage) error {
			_, err := Write(ctx, db, Questions, questionRows(list, docs))
			return err
		})
	}
}
