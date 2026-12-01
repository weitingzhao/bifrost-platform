package delivery

import "context"

// IsAncestor says whether older is an ancestor of newer (or the same commit)
// in repo on the Gitea mirror: newer's history has every commit older's has.
// It lists the commits older has and newer lacks (git log older --not newer,
// one page of one) and answers yes when there are none.
func (s *Service) IsAncestor(ctx context.Context, repo, older, newer string) (bool, error) {
	if older == newer {
		return true, nil
	}
	user, pass, err := s.giteaCredentials(ctx)
	if err != nil {
		return false, err
	}
	commits, total, err := s.listGiteaCommits(ctx, repo, older, newer, 1, 1, user, pass)
	if err != nil {
		return false, err
	}
	return len(commits) == 0 && total <= 0, nil
}

// IsAncestor is Service.IsAncestor for the server's wiring.
func (h *Handler) IsAncestor(ctx context.Context, repo, older, newer string) (bool, error) {
	return h.svc.IsAncestor(ctx, repo, older, newer)
}
