package delivery

import (
	"context"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	pathCommitsPage     = 50
	pathCommitsMaxPages = 20
)

// PathCommits lists the commits reachable from rev in repo that change a file
// under path, newest first, back to since, each with the paths it changes
// (path "": every commit, without its paths)
// (git log rev -- path, through Gitea's commit list). complete is false when
// the walk stopped at pathCommitsMaxPages before reaching since: a commit
// older than the last one listed is then not known either way. Read-only:
// the ledger reads which infra commits an auto-synced Argo application has
// applied from it, a few pages per synced revision instead of a read per
// commit (事故 2026-12-05, Gitea overloaded by the ledger's commit reads).
func (f PolicyFacts) PathCommits(ctx context.Context, repo, rev, path string, since time.Time) (commits map[string][]string, complete bool, err error) {
	commits = map[string][]string{}
	for page := 1; page <= pathCommitsMaxPages; page++ {
		q := url.Values{}
		q.Set("sha", rev)
		if path != "" {
			q.Set("path", path)
		}
		q.Set("stat", "false")
		q.Set("verification", "false")
		q.Set("files", strconv.FormatBool(path != ""))
		q.Set("limit", strconv.Itoa(pathCommitsPage))
		q.Set("page", strconv.Itoa(page))
		var listed []struct {
			SHA     string `json:"sha"`
			Created string `json:"created"`
			Files   []struct {
				Filename string `json:"filename"`
			} `json:"files"`
		}
		found, err := f.giteaGet(ctx, url.PathEscape(repo)+"/commits?"+q.Encode(), &listed)
		if err != nil {
			return nil, false, err
		}
		if !found {
			return nil, false, fmt.Errorf("%s@%s not found", repo, shortRef(rev))
		}
		older := false
		for _, c := range listed {
			var paths []string
			for _, x := range c.Files {
				if p := strings.TrimSpace(x.Filename); p != "" {
					paths = append(paths, p)
				}
			}
			commits[c.SHA] = paths
			if at, err := time.Parse(time.RFC3339, c.Created); err == nil && at.Before(since) {
				older = true
			}
		}
		if older || len(listed) < pathCommitsPage {
			return commits, true, nil
		}
	}
	return commits, false, nil
}
