package server

import (
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"context"
	"net/http"
	"time"

)

// GET /api/v1/units/runs (verificationassembly.CIRunViewRunsRoute); this file hands it the cluster
// and the process's cache of answers (verification/assembly.RunsKept).

const unitRunsDefault = verificationassembly.CIRunViewRunsDefault

func (s *Server) handleUnitRuns(w http.ResponseWriter, r *http.Request) {
	verificationassembly.CIRunViewRunsRoute{RepoOK: giteaName.MatchString,
		Available: func() bool { return s.cluster != nil },
		Read: func(ctx context.Context, repo string, limit int) (verificationassembly.CIRunViewAnswer, error) {
			return s.unitRunsKept.Read(ctx, s.landingCI(), time.Now(), repo, limit)
		}}.ServeHTTP(w, r)
}
