package server

import (
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
)

// mainOf is the one way display readers ask where main of repo is
// (bushook.MainOf): the ledger where this environment keeps it, else fallback.
func (s *Server) mainOf(reader string, fallback coordassembly.BusHookMainReader) coordassembly.BusHookMainReader {
	return coordassembly.BusHookMainOf(s.bus.gitLedger.Load(), s.bus.db, reader, fallback)
}
