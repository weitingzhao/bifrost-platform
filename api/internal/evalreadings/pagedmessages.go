package evalreadings

import (
	"context"
	"encoding/json"
	"net/url"
	"strconv"
	"sync"
	"time"
)

// CommitPage is one page of main's history of repo as Gitea lists it (GET
// /repos/{org}/{repo}/commits?sha=main&limit=50&page=n, without stat, files
// or verification), the answer's raw JSON; page counts from 1.
type CommitPage func(ctx context.Context, repo string, page int) ([]byte, error)

// GiteaPages is CommitPage through get, a GET under the organization's
// repositories in Gitea's API (gitread.Trees.Get).
func GiteaPages(get func(ctx context.Context, path string, limit int64) ([]byte, error)) CommitPage {
	return func(ctx context.Context, repo string, page int) ([]byte, error) {
		return get(ctx, url.PathEscape(repo)+"/commits?sha=main&stat=false&verification=false&files=false&limit="+strconv.Itoa(pagedLimit)+"&page="+strconv.Itoa(page), 8<<20)
	}
}

// pagedLimit is the commits a page holds (Gitea's default maximum).
const pagedLimit = 50

// pagedMaxPages bounds one walk: 4,000 commits, more than a 92-day window of
// any repository lands.
const pagedMaxPages = 80

// pagedRewalk is how soon a miss may walk main again from its head: commits
// land every few minutes, and a miss for one that landed since the last walk
// is answered by the head's pages.
const pagedRewalk = time.Minute

// pagedMessages answers a commit's message from main's history read in pages
// of pagedLimit, and from read one commit at a time for a commit the pages do
// not hold (a ready/ branch's commit before its rebase, a commit older than
// the walk). A fresh process asked for thousands of commits read each one
// (incident 2026-12-05 09:00 CT: Gitea at 3.6 cores; with one read at a time
// a fill still kept it near 3 cores for minutes); pages read 50 a request.
type pagedMessages struct {
	page CommitPage
	read CommitMessage
	mu   sync.Mutex
	repo map[string]*pagedRepo
}

type pagedRepo struct {
	mu     sync.Mutex
	msgs   map[string]string
	walked time.Time
	// head is the newest commit the last walk read: a walk from main's head
	// stops at it.
	head string
	// full is true once a walk reached main's root or pagedMaxPages.
	full bool
}

// PagedMessages wraps read so a commit's message comes from main's history
// read a page at a time (page); with page nil it is read.
func PagedMessages(read CommitMessage, page CommitPage) CommitMessage {
	if page == nil || read == nil {
		return read
	}
	p := &pagedMessages{page: page, read: read, repo: map[string]*pagedRepo{}}
	return p.message
}

func (p *pagedMessages) message(ctx context.Context, repo, sha string) (string, bool, error) {
	p.mu.Lock()
	r := p.repo[repo]
	if r == nil {
		r = &pagedRepo{msgs: map[string]string{}}
		p.repo[repo] = r
	}
	p.mu.Unlock()
	r.mu.Lock()
	if msg, ok := r.msgs[sha]; ok {
		r.mu.Unlock()
		return msg, true, nil
	}
	if time.Since(r.walked) >= pagedRewalk {
		p.walk(ctx, repo, r)
	}
	msg, ok := r.msgs[sha]
	r.mu.Unlock()
	if ok {
		return msg, true, nil
	}
	return p.read(ctx, repo, sha)
}

// walk reads main's pages from its head, under r.mu: until the commit the
// last walk began at, or to the root or pagedMaxPages on the first walk. A
// page that fails ends the walk; what it read is kept.
func (p *pagedMessages) walk(ctx context.Context, repo string, r *pagedRepo) {
	r.walked = time.Now()
	newest := ""
	for n := 1; n <= pagedMaxPages; n++ {
		body, err := p.page(ctx, repo, n)
		if err != nil {
			return
		}
		var cs []struct {
			SHA    string `json:"sha"`
			Commit struct {
				Message string `json:"message"`
			} `json:"commit"`
		}
		if json.Unmarshal(body, &cs) != nil {
			return
		}
		if n == 1 && len(cs) > 0 {
			newest = cs[0].SHA
		}
		met := false
		for _, c := range cs {
			if c.SHA == "" {
				continue
			}
			if c.SHA == r.head && r.full {
				met = true
			}
			r.msgs[c.SHA] = c.Commit.Message
		}
		if newest != "" {
			r.head = newest
		}
		if met {
			return
		}
		// An empty page is the end: a server whose page holds fewer than
		// pagedLimit still has more pages after a short one.
		if len(cs) == 0 || n == pagedMaxPages {
			r.full = true
			return
		}
	}
}
