package server

import (
	"context"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
)

// workforceInputs lends the map's workforce read each thread's signs from the
// platform's own records: its mailbox (last letter read, unread, the oldest
// unread) and the lineage's commits of the last 14 days by session.
// Heartbeats, the lines' open ledger items and the edges between domains are
// not lent yet: the read says so and leaves them null.
func (s *Server) workforceInputs() catalog.WorkforceInputs {
	return catalog.WorkforceInputs{Signs: func(ctx context.Context, threads []string) (map[string]catalog.ThreadSigns, error) {
		out := map[string]catalog.ThreadSigns{}
		lastCommit := map[string]time.Time{}
		if s.lineage != nil {
			for _, c := range s.lineage.Commits(14) {
				if c.Session != "" && c.At.After(lastCommit[c.Session]) {
					lastCommit[c.Session] = c.At
				}
			}
		}
		var rt *agentRuntime
		if s.agentRuntime != nil && s.agentRuntime.api != nil && s.agentRuntime.api.DB != nil {
			rt = s.agentRuntime
		}
		now := time.Now()
		for _, th := range threads {
			var sg catalog.ThreadSigns
			if at, ok := lastCommit[strings.TrimPrefix(th, "thread:")]; ok {
				sg.LastCommit = &at
			}
			if rt != nil {
				if mail, err := coord.ReadRecipientMail(ctx, rt.api.DB, th, "", now); err == nil {
					n := mail.Unread
					sg.Unread, sg.OldestUnread, sg.LastRead = &n, mail.OldestUnreadAt, mail.LastReadAt
				} else {
					return out, err
				}
			}
			out[th] = sg
		}
		return out, nil
	}}
}
