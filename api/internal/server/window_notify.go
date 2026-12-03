package server

import (
	"context"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// wireWindowNotices posts the release window's queue notices
// (coordassembly.WindowNoticePost) through the runtime's database.
func (s *Server) wireWindowNotices(db eventlog.DB) {
	if s.delivery == nil {
		return
	}
	s.delivery.SetWindowNotifier(func(ctx context.Context, _ /* key */, to, body string) error {
		return coordassembly.WindowNoticePost(ctx, db, to, body)
	})
}
