package evalreadings

import (
	"context"
	"encoding/json"
	"errors"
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

// pagedMaxPages bounds the history read: 4,000 commits, more than a 92-day
// window of any repository lands.
const pagedMaxPages = 80

// pagedBatch is the most pages one walk reads from main's head and, after
// it, from where the backfill stopped: a walk holds the repository's lock,
// and readers wait on it.
const pagedBatch = 10

// pagedWalkTimeout bounds one walk; it does not end with the asker's
// request (2026-12-05 10:35 CT: walks cut off by a readout's 15-second
// budget began again from page 1 every minute, 270 pages a minute).
const pagedWalkTimeout = time.Minute

// pagedRewalk is how soon a miss may walk main again: commits land every
// few minutes, and a miss for one that landed since the last walk is
// answered by the head's pages.
const pagedRewalk = time.Minute

// pagedFillEvery is how soon a miss walks again while the backfill is not
// done, so a fresh process reads its history in a few seconds of batches.
const pagedFillEvery = 5 * time.Second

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
	// deep is the next page of the backfill, from 1 for a repository not
	// walked yet; 0 once it reached main's root or pagedMaxPages. Commits
	// that land between two backfill batches shift the pages: a commit
	// skipped at the seam is read alone.
	deep int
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
		r = &pagedRepo{msgs: map[string]string{}, deep: 1}
		p.repo[repo] = r
	}
	p.mu.Unlock()
	r.mu.Lock()
	if msg, ok := r.msgs[sha]; ok {
		r.mu.Unlock()
		return msg, true, nil
	}
	since := time.Since(r.walked)
	if since >= pagedRewalk || (r.deep > 0 && since >= pagedFillEvery) {
		p.walk(ctx, repo, r)
	}
	msg, ok := r.msgs[sha]
	filling := r.deep > 0
	r.mu.Unlock()
	if ok {
		return msg, true, nil
	}
	if filling {
		// The history is still being read: the commit is likely in a page
		// not read yet, and reading it alone is the load the pages remove.
		return "", false, errHistoryFilling
	}
	return p.read(ctx, repo, sha)
}

// errHistoryFilling answers a commit asked for while main's history is still
// being read in batches: not read yet, asked again later.
var errHistoryFilling = errors.New("main's history is still being read")

// walk reads, under r.mu, main's pages from its head until one holds a
// commit read before (at most pagedBatch pages), then up to pagedBatch pages
// of the backfill from r.deep. A page that fails ends the walk; what it read is
// kept and the backfill goes on from there next time.
func (p *pagedMessages) walk(ctx context.Context, repo string, r *pagedRepo) {
	r.walked = time.Now()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), pagedWalkTimeout)
	defer cancel()
	// From the head only once the backfill has begun: until then the
	// backfill reads from page 1 itself.
	for n := 1; n <= pagedBatch && len(r.msgs) > 0; n++ {
		cs, ok := p.read1(ctx, repo, n)
		if !ok {
			return
		}
		met := false
		for _, c := range cs {
			if _, had := r.msgs[c.sha]; had {
				met = true
			}
			r.msgs[c.sha] = c.msg
		}
		if met || len(cs) == 0 {
			break
		}
	}
	for i := 0; i < pagedBatch && r.deep > 0; i++ {
		cs, ok := p.read1(ctx, repo, r.deep)
		if !ok {
			return
		}
		for _, c := range cs {
			r.msgs[c.sha] = c.msg
		}
		if len(cs) == 0 || r.deep >= pagedMaxPages {
			r.deep = 0
			return
		}
		r.deep++
	}
}

type pagedCommit struct{ sha, msg string }

// read1 is one page's commits; ok is false when it could not be read.
func (p *pagedMessages) read1(ctx context.Context, repo string, n int) ([]pagedCommit, bool) {
	body, err := p.page(ctx, repo, n)
	if err != nil {
		return nil, false
	}
	var cs []struct {
		SHA    string `json:"sha"`
		Commit struct {
			Message string `json:"message"`
		} `json:"commit"`
	}
	if json.Unmarshal(body, &cs) != nil {
		return nil, false
	}
	out := make([]pagedCommit, 0, len(cs))
	for _, c := range cs {
		if c.SHA != "" {
			out = append(out, pagedCommit{c.SHA, c.Commit.Message})
		}
	}
	return out, true
}
