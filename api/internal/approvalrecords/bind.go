package approvalrecords

import (
	"context"
	"encoding/json"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
	"github.com/weitingzhao/bifrost-platform/api/internal/questions"
)

// Bind writes the approval cards and the questions to the Owner as rows
// beside their ConfigMaps, once the agent runtime's database is connected.
// A nil service is left alone.
func Bind(db eventlog.DB, cards *approvals.Service, qs *questions.Service) {
	if db == nil {
		return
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
	if qs != nil {
		qs.SetMirror(func(ctx context.Context, list []questions.Question, docs []json.RawMessage) error {
			rows := make([]Row, len(list))
			for i, q := range list {
				rows[i] = Row{ID: q.ID, Status: q.Status, CreatedAt: q.CreatedAt, Doc: docs[i]}
			}
			_, err := Write(ctx, db, Questions, rows)
			return err
		})
	}
}
