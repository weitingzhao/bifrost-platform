package server

import (
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	"net/http"
)

// GET /api/v1/governance/instruments (instruments.Route); this file hands it
// Gitea, once.
func (s *Server) handleInstruments(w http.ResponseWriter, r *http.Request) {
	ownerassembly.InstrumentsRoute{Service: func() *ownerassembly.InstrumentsService {
		if s.delivery == nil {
			return nil
		}
		s.instrumentsOnce.Do(func() {
			s.unitTreesOf()
			s.instruments = ownerassembly.NewInstruments(ownerassembly.InstrumentsGiteaSource{Trees: s.unitTrees, Head: s.giteaMainHead})
		})
		return s.instruments
	}}.ServeHTTP(w, r)
}
