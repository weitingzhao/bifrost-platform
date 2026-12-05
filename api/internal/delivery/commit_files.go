package delivery

import (
	"context"
	"net/url"
	"strings"
)

// commitFilesMaybeCut is the length at which a commit's file list is said to
// be possibly cut short: Gitea's single-commit endpoint may stop listing a
// large commit's files, and a short list must not read as the whole change.
const commitFilesMaybeCut = 100

// CommitFiles are the paths one commit changes in repo, read through Gitea
// (GET /git/commits/{sha}); a rename gives both its old and new path. ok is
// false when the commit is not there; truncated is true when the list is
// long enough that Gitea may have cut it short. Read-only: the evaluation
// readout reads which domains a commit touched from it.
func (f PolicyFacts) CommitFiles(ctx context.Context, repo, sha string) (paths []string, truncated, ok bool, err error) {
	var c struct {
		Files []struct {
			Filename         string `json:"filename"`
			PreviousFilename string `json:"previous_filename"`
		} `json:"files"`
	}
	found, err := f.giteaGet(ctx, url.PathEscape(repo)+"/git/commits/"+url.PathEscape(sha)+"?stat=false&verification=false&files=true", &c)
	if err != nil || !found {
		return nil, false, found, err
	}
	seen := map[string]bool{}
	for _, x := range c.Files {
		for _, p := range []string{x.Filename, x.PreviousFilename} {
			if p = strings.TrimSpace(p); p != "" && !seen[p] {
				seen[p] = true
				paths = append(paths, p)
			}
		}
	}
	return paths, len(c.Files) >= commitFilesMaybeCut, true, nil
}

// CommitParents are one commit's parent shas, read through Gitea
// (GET /git/commits/{sha}); ok is false when the commit is not there.
// Read-only: the ledger compares a manifest before and after a commit.
func (f PolicyFacts) CommitParents(ctx context.Context, repo, sha string) (parents []string, ok bool, err error) {
	var c struct {
		Parents []struct {
			SHA string `json:"sha"`
		} `json:"parents"`
	}
	found, err := f.giteaGet(ctx, url.PathEscape(repo)+"/git/commits/"+url.PathEscape(sha)+"?stat=false&verification=false&files=false", &c)
	if err != nil || !found {
		return nil, found, err
	}
	for _, p := range c.Parents {
		parents = append(parents, p.SHA)
	}
	return parents, true, nil
}
