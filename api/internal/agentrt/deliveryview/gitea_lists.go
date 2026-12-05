package deliveryview

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// What the ready queue and the unreleased list read of Gitea: a
// repository's branches with their heads, and the commits one commit has
// that another lacks. The mirror is Gitea 1.21: it has no compare route, so
// "a lacks b" is the commit list with not= (git log <sha> --not <not>),
// read a page of 50 at a time, the most Gitea answers in one page.

// GiteaGet reads one answer of Gitea's API under the organization's
// repositories ("<repo>/branches?…"), at most limit bytes.
type GiteaGet func(ctx context.Context, path string, limit int64) ([]byte, error)

// giteaPage is the most items Gitea answers in one page of a list.
const giteaPage = 50

// giteaListLimit bounds one page of a list: 50 commits with their messages.
const giteaListLimit = 8 << 20

// GiteaCommit is one commit of a list: its id, message, when it was
// committed and its parents; Files, the paths it changes, only when the
// list was read with them (CommitsWithFilesNotIn).
type GiteaCommit struct {
	SHA       string
	Message   string
	Committed time.Time
	Parents   []string
	Files     []string
}

// Title is the first line of the message.
func (c GiteaCommit) Title() string {
	t, _, _ := strings.Cut(strings.TrimSpace(c.Message), "\n")
	return strings.TrimSpace(t)
}

// GiteaBranch is one branch and the commit it points at.
type GiteaBranch struct {
	Name string
	Head GiteaCommit
}

// ReadBranches lists the branches of repo whose name begins with prefix,
// at most maxPages pages; complete is false when there were more.
func ReadBranches(ctx context.Context, get GiteaGet, repo, prefix string, maxPages int) (out []GiteaBranch, complete bool, err error) {
	for page := 1; page <= maxPages; page++ {
		body, err := get(ctx, url.PathEscape(repo)+"/branches?limit="+strconv.Itoa(giteaPage)+"&page="+strconv.Itoa(page), giteaListLimit)
		if err != nil {
			return nil, false, err
		}
		var rows []struct {
			Name   string `json:"name"`
			Commit struct {
				ID        string    `json:"id"`
				Message   string    `json:"message"`
				Timestamp time.Time `json:"timestamp"`
			} `json:"commit"`
		}
		if err := json.Unmarshal(body, &rows); err != nil {
			return nil, false, fmt.Errorf("gitea: %s branches: %w", repo, err)
		}
		for _, r := range rows {
			if strings.HasPrefix(r.Name, prefix) {
				out = append(out, GiteaBranch{Name: r.Name, Head: GiteaCommit{SHA: r.Commit.ID, Message: r.Commit.Message, Committed: r.Commit.Timestamp.UTC()}})
			}
		}
		if len(rows) < giteaPage {
			return out, true, nil
		}
	}
	return out, false, nil
}

// ReadBranchHead reads the commit a branch of repo points at.
func ReadBranchHead(ctx context.Context, get GiteaGet, repo, branch string) (string, error) {
	body, err := get(ctx, url.PathEscape(repo)+"/branches/"+url.PathEscape(branch), 1<<20)
	if err != nil {
		return "", err
	}
	var b struct {
		Commit struct {
			ID string `json:"id"`
		} `json:"commit"`
	}
	if err := json.Unmarshal(body, &b); err != nil {
		return "", fmt.Errorf("gitea: %s %s: %w", repo, branch, err)
	}
	if b.Commit.ID == "" {
		return "", fmt.Errorf("gitea: %s %s: no commit", repo, branch)
	}
	return b.Commit.ID, nil
}

// CommitsNotIn lists the commits sha has and not lacks (git log sha --not
// not), newest first, at most maxPages pages; complete is false when there
// were more.
func CommitsNotIn(ctx context.Context, get GiteaGet, repo, sha, not string, maxPages int) (out []GiteaCommit, complete bool, err error) {
	return commitsNotIn(ctx, get, repo, sha, not, maxPages, false)
}

// CommitsWithFilesNotIn is CommitsNotIn with each commit's Files. Gitea
// reads them with --no-renames, so a rename is the old path and the new.
func CommitsWithFilesNotIn(ctx context.Context, get GiteaGet, repo, sha, not string, maxPages int) (out []GiteaCommit, complete bool, err error) {
	return commitsNotIn(ctx, get, repo, sha, not, maxPages, true)
}

func commitsNotIn(ctx context.Context, get GiteaGet, repo, sha, not string, maxPages int, files bool) (out []GiteaCommit, complete bool, err error) {
	if sha == not {
		return []GiteaCommit{}, true, nil
	}
	out = []GiteaCommit{}
	for page := 1; page <= maxPages; page++ {
		q := url.Values{}
		q.Set("sha", sha)
		q.Set("not", not)
		q.Set("limit", strconv.Itoa(giteaPage))
		q.Set("page", strconv.Itoa(page))
		q.Set("stat", "false")
		q.Set("files", strconv.FormatBool(files))
		q.Set("verification", "false")
		body, err := get(ctx, url.PathEscape(repo)+"/commits?"+q.Encode(), giteaListLimit)
		if err != nil {
			return nil, false, err
		}
		var rows []struct {
			SHA    string `json:"sha"`
			Commit struct {
				Message   string `json:"message"`
				Committer struct {
					Date time.Time `json:"date"`
				} `json:"committer"`
			} `json:"commit"`
			Parents []struct {
				SHA string `json:"sha"`
			} `json:"parents"`
			Files []struct {
				Filename string `json:"filename"`
			} `json:"files"`
		}
		if err := json.Unmarshal(body, &rows); err != nil {
			return nil, false, fmt.Errorf("gitea: %s commits: %w", repo, err)
		}
		for _, r := range rows {
			c := GiteaCommit{SHA: r.SHA, Message: r.Commit.Message, Committed: r.Commit.Committer.Date.UTC()}
			for _, p := range r.Parents {
				c.Parents = append(c.Parents, p.SHA)
			}
			for _, f := range r.Files {
				c.Files = append(c.Files, f.Filename)
			}
			out = append(out, c)
		}
		if len(rows) < giteaPage {
			return out, true, nil
		}
	}
	return out, false, nil
}

// DirBlobs reads the entries of directory dir ("." the top) of repo at ref
// (the contents route): the object id of each entry that is not a
// directory, by its path. A directory absent at ref is an error, as is any
// answer that is not a listing.
func DirBlobs(ctx context.Context, get GiteaGet, repo, dir, ref string) (map[string]string, error) {
	p := url.PathEscape(repo) + "/contents"
	if dir != "." && dir != "" {
		segs := strings.Split(dir, "/")
		for i, s := range segs {
			segs[i] = url.PathEscape(s)
		}
		p += "/" + strings.Join(segs, "/")
	}
	body, err := get(ctx, p+"?ref="+url.QueryEscape(ref), giteaListLimit)
	if err != nil {
		return nil, err
	}
	var rows []struct {
		Path string `json:"path"`
		Type string `json:"type"`
		SHA  string `json:"sha"`
	}
	if err := json.Unmarshal(body, &rows); err != nil {
		return nil, fmt.Errorf("gitea: %s contents of %s: %w", repo, dir, err)
	}
	out := map[string]string{}
	for _, r := range rows {
		if r.Type != "dir" && r.Path != "" && r.SHA != "" {
			out[r.Path] = r.SHA
		}
	}
	return out, nil
}

// trailerLine is a line of a trailer block (git interpret-trailers).
var trailerLine = regexp.MustCompile(`^[A-Za-z0-9-]+: \S`)

var paragraphBreak = regexp.MustCompile(`\n[ \t]*\n`)

// ChangeID is the Change-Id trailer of a commit message, "" when it has
// none. A trailer is a line of the last paragraph, and that paragraph holds
// trailers only: the landing reads it the same way (change_id of
// pipeline-land.yaml), and a Change-Id elsewhere is text.
func ChangeID(message string) string {
	parts := paragraphBreak.Split(strings.TrimSpace(message), -1)
	if len(parts) < 2 {
		return ""
	}
	var last []string
	for _, line := range strings.Split(parts[len(parts)-1], "\n") {
		if !strings.HasPrefix(line, "(cherry picked from commit ") {
			last = append(last, line)
		}
	}
	if len(last) == 0 {
		return ""
	}
	found := ""
	for _, line := range last {
		if !trailerLine.MatchString(line) && !strings.HasPrefix(line, " ") && !strings.HasPrefix(line, "\t") {
			return ""
		}
		if v, ok := strings.CutPrefix(line, "Change-Id: "); ok {
			found = strings.TrimSpace(v)
		}
	}
	if found == "" || strings.ContainsAny(found, " \t") {
		return ""
	}
	return found
}

// CachedGet answers a path get answered less than ttl ago from memory, so a
// page refreshed every few seconds does not read Gitea each time. It keeps
// at most max answers; errors are not kept.
func CachedGet(get GiteaGet, ttl time.Duration, max int, now func() time.Time) GiteaGet {
	type kept struct {
		body []byte
		at   time.Time
	}
	var mu sync.Mutex
	m := map[string]kept{}
	return func(ctx context.Context, path string, limit int64) ([]byte, error) {
		mu.Lock()
		k, ok := m[path]
		mu.Unlock()
		if ok && now().Sub(k.at) < ttl && int64(len(k.body)) <= limit {
			return k.body, nil
		}
		body, err := get(ctx, path, limit)
		if err != nil {
			return nil, err
		}
		mu.Lock()
		defer mu.Unlock()
		if len(m) >= max {
			for p, v := range m {
				if now().Sub(v.at) >= ttl {
					delete(m, p)
				}
			}
			if len(m) >= max {
				m = map[string]kept{}
			}
		}
		m[path] = kept{body: body, at: now()}
		return body, nil
	}
}
