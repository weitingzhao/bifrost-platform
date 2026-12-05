package server

import (
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	"net/http"
)

// The approval readings (approvalreadings.Route), in the plan's brief zone.
func (s *Server) handleApprovalReadings(w http.ResponseWriter, r *http.Request) {
	var records func() ([]ownerassembly.ApprovalsApproval, error)
	if s.approvals != nil {
		records = s.approvals.Observations
	}
	ownerassembly.ApprovalReadingsRoute{Zone: ownerassembly.PlanBriefZone, Records: records}.ServeHTTP(w, r)
}
