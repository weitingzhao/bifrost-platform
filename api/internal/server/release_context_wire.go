package server

import (
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"net/http"

	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
)

// handleReleaseContext serves GET /api/v1/delivery/context (read-only,
// viewer and above). The assembly lives in delivery (release_context.go);
// this only hands it the platform's own read-only readers, looked up at
// request time: release records, approvals, questions and the known
// regressions on main, each read without a sweep or any write.
func (s *Server) handleReleaseContext(w http.ResponseWriter, r *http.Request) {
	src := deliveryassembly.DeliveryReleaseContextSources{}
	if s.releases != nil && s.releases.Service() != nil {
		src.Current = s.releases.Service().Current
		src.Rule = s.releases.Service().RuleOf
	}
	if s.approvals != nil {
		src.Waiting = approvalsSeen(s.approvals.Waiting)
		src.ApprovalHistory = approvalsSeen(s.approvals.Observations)
	}
	if s.questionRuntime != nil && s.questionRuntime.Svc != nil {
		src.HumanAnswers = s.questionRuntime.Svc.HumanAnswerTimes
	}
	src.OpenRegressions = s.openRegressions
	// main is shown, not gated on: read it where the ledger has it.
	src.MainHead = s.mainOf("release-context-main", s.delivery.PolicyFacts().MainHead)
	s.delivery.HandleReleaseContext(src)(w, r)
}

// approvalsSeen reads the owner's approval records as delivery's release
// context reads them (delivery.ApprovalSeen): which status is a rejection is
// the store's word, said here.
func approvalsSeen(read func() ([]ownerassembly.ApprovalsApproval, error)) func() ([]deliveryassembly.DeliveryApprovalSeen, error) {
	return func() ([]deliveryassembly.DeliveryApprovalSeen, error) {
		list, err := read()
		if err != nil {
			return nil, err
		}
		out := make([]deliveryassembly.DeliveryApprovalSeen, 0, len(list))
		for _, a := range list {
			out = append(out, deliveryassembly.DeliveryApprovalSeen{
				ID: a.ID, Number: a.Number, Action: a.Action, Requester: a.Requester, Summary: a.Summary,
				CreatedAt: a.CreatedAt, Params: a.Params, KeyParams: a.KeyParams,
				Channel: a.Channel, Rejected: a.Status == ownerassembly.ApprovalsStatusRejected, RejectReason: a.RejectReason,
				DecidedAt: a.DecidedAt, DecidedBy: a.DecidedBy,
			})
		}
		return out, nil
	}
}
