package server

import (
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"net/http"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// GET /api/v1/units/full-ci (verificationassembly.CIRunViewFullCIRoute); this file hands it the
// runtime's database.
func (s *Server) handleUnitFullCI(w http.ResponseWriter, r *http.Request) {
	verificationassembly.CIRunViewFullCIRoute{DB: func() eventlog.DB {
		if s.agentRuntime == nil || s.agentRuntime.api == nil {
			return nil
		}
		return s.agentRuntime.api.DB
	}}.ServeHTTP(w, r)
}
