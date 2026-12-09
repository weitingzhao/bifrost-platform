package headrelease

import (
	"fmt"
	"regexp"
	"strings"
	"time"
)

// How far a place that holds one commit of a repository is behind main,
// counted on the commits main has that PROD lacks: those newer than its own
// are the ones it lacks.

// Behind is one place's distance from main. Commits nil is not measured,
// with the reason.
type Behind struct {
	Deliverable string    `json:"deliverable,omitempty"`
	Environment string    `json:"environment,omitempty"`
	Pipeline    string    `json:"pipeline,omitempty"`
	Since       time.Time `json:"since,omitzero"`
	Commit      string    `json:"commit"`
	// Commits is how many of main's commits it lacks; AtLeast: that many or
	// more.
	Commits *int `json:"behind"`
	AtLeast bool `json:"at_least,omitempty"`
	// Oldest is the oldest commit it lacks; when BeforeProd, the oldest PROD
	// lacks, and the place's own is as old or older.
	Oldest *UnreleasedCommit `json:"oldest,omitempty"`
	// BeforeProd: its commit is not PROD's nor newer (it is older, or not on
	// main).
	BeforeProd bool   `json:"before_prod,omitempty"`
	Reason     string `json:"reason,omitempty"`
}

// mainGap is main's commits that PROD lacks, newest first.
type mainGap struct {
	main, prod string
	commits    []UnreleasedCommit
	complete   bool
	oldest     *UnreleasedCommit
}

// of counts for one commit, whole or a prefix; false when it is neither
// main, on the list, nor PROD's.
func (g mainGap) of(commit string) (Behind, bool) {
	b := Behind{Commit: commit}
	n := 0
	if strings.HasPrefix(g.main, commit) {
		b.Commits = &n
		return b, true
	}
	for i := range g.commits {
		if strings.HasPrefix(g.commits[i].Commit, commit) {
			n = i
			b.Commits = &n
			if i > 0 {
				b.Oldest = &g.commits[i-1]
			}
			return b, true
		}
	}
	if strings.HasPrefix(g.prod, commit) {
		n = len(g.commits)
		b.Commits, b.AtLeast, b.Oldest = &n, !g.complete, g.oldest
		return b, true
	}
	return b, false
}

// places is each environment that runs a commit of repo.
func (g mainGap) places(running []Running, repo string) []Behind {
	out := []Behind{}
	for _, r := range running {
		c := r.Commits[repo]
		if r.Environment == "" || r.Reason != "" || c == "" {
			continue
		}
		b, ok := g.of(c)
		if !ok {
			b.Reason = fmt.Sprintf("its commit %.9s is not on the list of main's commits PROD lacks", c)
		}
		b.Deliverable, b.Environment, b.Pipeline, b.Since = r.Deliverable, r.Environment, r.Pipeline, r.Since
		out = append(out, b)
	}
	return out
}

// at is each asked commit. One that is not found lacks PROD's commit and
// everything after it, at least.
func (g mainGap) at(commits []string) []Behind {
	out := make([]Behind, len(commits))
	for i, c := range commits {
		b, ok := g.of(c)
		if !ok {
			n := len(g.commits) + 1
			b.Commits, b.AtLeast, b.BeforeProd, b.Oldest = &n, true, true, g.oldest
		}
		out[i] = b
	}
	return out
}

// askedMax bounds the commits one read is asked about.
const askedMax = 20

var headRE = regexp.MustCompile(`^[0-9a-f]{7,40}$`)

// askedHeads are the commits of at=.
func askedHeads(q string) ([]string, error) {
	if q == "" {
		return nil, nil
	}
	heads := strings.Split(q, ",")
	if len(heads) > askedMax {
		return nil, fmt.Errorf("at names at most %d commits", askedMax)
	}
	for _, h := range heads {
		if !headRE.MatchString(h) {
			return nil, fmt.Errorf("at is a comma list of commits, each 7 to 40 hex digits")
		}
	}
	return heads, nil
}
