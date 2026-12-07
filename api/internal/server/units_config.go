package server

import (
	"context"
	"net/http"
	"time"

	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
)

// GET /api/v1/units/config (verificationassembly.CIConfigRoute, read by
// verificationassembly.UnitConfig); this file hands it Gitea.

func (s *Server) handleUnitConfig(w http.ResponseWriter, r *http.Request) {
	verificationassembly.CIConfigRoute{RepoOK: giteaName.MatchString, CommitOK: commitID.MatchString,
		Available: func() bool { return s.delivery != nil },
		MainHead:  s.mainHead,
		Read: func(ctx context.Context, repo, commit string) (verificationassembly.CIConfigAnswer, error) {
			return verificationassembly.UnitConfig(ctx, s.unitTreesOf(), repo, commit)
		},
		// How far each pin trails its repository's main (TD-620), read with
		// the readers this route already uses: main's head as mainHead reads
		// it, commit times and the commits between from the unit plan's
		// Gitea reader. s.ciPinAges keeps them, so a refresh reads Gitea only
		// when a pinned repository's main moved.
		Ages: func(ctx context.Context, pins []verificationassembly.CIConfigPin) []verificationassembly.CIConfigPinAge {
			s.unitTreesOf()
			return s.ciPinAges.Read(ctx, verificationassembly.CIConfigPinReader{
				Head:       s.mainHead,
				CommitTime: s.unitTrees.CommitTime,
				Behind: func(ctx context.Context, repo, head, pinned string, maxPages int) (int, bool, error) {
					commits, complete, err := deliveryassembly.ViewCommitsNotIn(ctx, s.unitTrees.Get, repo, head, pinned, maxPages)
					return len(commits), complete, err
				},
			}, time.Now(), pins)
		}}.ServeHTTP(w, r)
}

// mainHead is the commit main of repo is at: the ledger's when gate-git
// watches repo, else Gitea's (mainOf).
func (s *Server) mainHead(ctx context.Context, repo string) (string, error) {
	return s.mainOf("units-config", s.giteaMainHead)(ctx, repo)
}

// giteaMainHead is the commit main of repo is at, as Gitea says.
func (s *Server) giteaMainHead(ctx context.Context, repo string) (string, error) {
	s.unitTreesOf()
	return s.unitTrees.MainHead(ctx, repo)
}
