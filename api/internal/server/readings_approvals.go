package server

import (
	"net/http"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planpace"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvalreadings"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
)

// The approval readings (approvalreadings.Route), in the plan's brief zone.
func (s *Server) handleApprovalReadings(w http.ResponseWriter, r *http.Request) {
	var records func() ([]ownerassembly.ApprovalsApproval, error)
	if s.approvals != nil {
		records = s.approvals.Observations
	}
	approvalreadings.Route{Zone: planpace.BriefZone, Records: records}.ServeHTTP(w, r)
}
