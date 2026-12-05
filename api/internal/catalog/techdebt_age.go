package catalog

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"
)

// When each tech-debt entry first appeared (5-approvals/I10): the plan page's
// Debt part said the oldest debt was "not measured" because no entry carried
// a date. The map walks the debt file's history once, one commit's diff at a
// time, and then keeps up with each new commit that changes the file; the
// readers read what was kept and never Gitea.
//
// What first appeared means: the commit that added the entry's "### TD-n"
// head and from which the file has held it since. An entry deleted (paid) and
// added back is first seen at the commit that added it back; one whose head
// line was only edited or moved keeps its date.

const (
	keptTechDebtAges = "tech-debt-ages"
	// techDebtDiffsPerRound bounds the diffs one scan round reads (事故
	// 2026-12-05, Gitea overloaded by per-commit reads): the first walk of
	// about 730 commits takes a few hours of rounds, then a round reads the
	// one or two commits that changed the file since.
	techDebtDiffsPerRound = 30
	// techDebtLogEvery is how often the file's commits are listed again when
	// the repository's head moved (TD-619: the head of infra moves many
	// times an hour, and a list that fails was retried every round). Ages
	// in days do not need fresher.
	techDebtLogEvery = 10 * time.Minute
)

// FirstSeen is the commit that added a debt and its committer time.
type FirstSeen struct {
	Commit string    `json:"commit"`
	At     time.Time `json:"at"`
}

// DebtCommit is one commit of the debt file's history.
type DebtCommit struct {
	SHA string    `json:"sha"`
	At  time.Time `json:"at"`
	// Files are the paths the commit changes, when Log read them; nil is
	// not read. A listed commit whose Files leave out the debt file is not
	// walked: Gitea's path filter has listed commits that do not change it
	// (TD-619, 2026-12-05: 2132 listed, 474 change the file).
	Files []string `json:"files,omitempty"`
}

// DebtHistory reads the debt file's history; the platform hands it Gitea's
// readers. Log lists the commits that change path from head back, newest
// first, stopping at stop (not included) when it is met; Diff is one commit's
// diff text.
type DebtHistory struct {
	Log  func(ctx context.Context, repo, path, head, stop string) ([]DebtCommit, error)
	Diff func(ctx context.Context, repo, sha string) ([]byte, error)
}

// techDebtAgesKept is the walk: the commits listed and not applied yet
// (oldest first), the last one applied, and the entries present after it.
type techDebtAgesKept struct {
	Head     string               `json:"head"`
	Listed   string               `json:"listed"`
	Pending  []DebtCommit         `json:"pending"`
	Seen     map[string]FirstSeen `json:"seen"`
	Complete bool                 `json:"complete"`
	// LoggedAt is when the commits were last listed, read or not.
	LoggedAt time.Time `json:"logged_at"`
	// Filtered says Pending was listed with the commits that do not change
	// the file left out; a walk kept before that is listed again from Head.
	Filtered bool `json:"filtered"`
	// Walk is the walk's version: a walk kept by an older one starts over
	// (2: Gitea's paged list repeated commits, TD-619, and a repeated diff
	// applied out of order can bring a removed entry back).
	Walk int `json:"walk"`
}

// techDebtWalk is the walk's version; see techDebtAgesKept.Walk.
const techDebtWalk = 2

var debtHeadLine = regexp.MustCompile(`^([+-])### (TD-\d+)\b`)

// keepTechDebtAges advances the walk of file's history in repo by at most
// techDebtDiffsPerRound diffs. A read that fails leaves the walk where it
// stopped; the next round goes on from there.
func (s *Scanner) keepTechDebtAges(ctx context.Context, repo, file string, t Tree) {
	h := s.DebtHistory
	if h == nil || h.Log == nil || h.Diff == nil {
		return
	}
	k := s.techDebtAges()
	if k.Walk < techDebtWalk {
		k = techDebtAgesKept{Seen: map[string]FirstSeen{}, Walk: techDebtWalk, LoggedAt: k.LoggedAt}
	}
	if !k.Filtered {
		k.Pending, k.Listed, k.Filtered = nil, "", true
	}
	if len(k.Pending) == 0 {
		if k.Listed == t.Commit {
			return
		}
		now := s.now()
		if !k.LoggedAt.IsZero() && now.Sub(k.LoggedAt) < techDebtLogEvery && !k.LoggedAt.After(now) {
			return
		}
		k.LoggedAt = now
		log, err := h.Log(ctx, repo, file, t.Commit, k.Head)
		if err != nil {
			if out, err := json.Marshal(k); err == nil {
				_ = s.kept().Write(keptTechDebtAges, out)
			}
			return
		}
		k.Pending = make([]DebtCommit, 0, len(log))
		listed := map[string]bool{}
		for i := len(log) - 1; i >= 0; i-- {
			c := log[i]
			if listed[c.SHA] || !(c.Files == nil || slices.Contains(c.Files, file)) {
				continue
			}
			listed[c.SHA] = true
			k.Pending = append(k.Pending, DebtCommit{SHA: c.SHA, At: c.At})
		}
		// Oldest first by commit time: main's commits land rebased, so their
		// times follow the history, and a list that came back out of order
		// is put back in it.
		sort.SliceStable(k.Pending, func(i, j int) bool { return k.Pending[i].At.Before(k.Pending[j].At) })
		k.Listed = t.Commit
	}
	for n := 0; n < techDebtDiffsPerRound && len(k.Pending) > 0 && ctx.Err() == nil; n++ {
		c := k.Pending[0]
		diff, err := h.Diff(ctx, repo, c.SHA)
		if err != nil {
			break
		}
		applyDebtDiff(k.Seen, diff, file, c)
		k.Head, k.Pending = c.SHA, k.Pending[1:]
	}
	if len(k.Pending) == 0 {
		k.Complete = true
	}
	if out, err := json.Marshal(k); err == nil {
		_ = s.kept().Write(keptTechDebtAges, out)
	}
}

func (s *Scanner) techDebtAges() techDebtAgesKept {
	k := techDebtAgesKept{Seen: map[string]FirstSeen{}}
	if b, err := s.kept().Read(keptTechDebtAges); err == nil && b != nil {
		_ = json.Unmarshal(b, &k)
		if k.Seen == nil {
			k.Seen = map[string]FirstSeen{}
		}
	}
	return k
}

// applyDebtDiff applies one commit's diff of file to the entries present:
// a head only added is new at c, a head only removed is gone, a head both
// removed and added (edited, moved) keeps its date. Other files' sections of
// the diff are not read.
func applyDebtDiff(seen map[string]FirstSeen, diff []byte, file string, c DebtCommit) {
	added, removed := map[string]bool{}, map[string]bool{}
	in := false
	sc := bufio.NewScanner(bytes.NewReader(diff))
	sc.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
	for sc.Scan() {
		line := sc.Text()
		if strings.HasPrefix(line, "diff --git ") {
			in = strings.HasSuffix(line, " b/"+file)
			continue
		}
		if !in || strings.HasPrefix(line, "+++ ") || strings.HasPrefix(line, "--- ") {
			continue
		}
		if m := debtHeadLine.FindStringSubmatch(line); m != nil {
			if m[1] == "+" {
				added[m[2]] = true
			} else {
				removed[m[2]] = true
			}
		}
	}
	for id := range removed {
		if !added[id] {
			delete(seen, id)
		}
	}
	for id := range added {
		if _, ok := seen[id]; !ok && !removed[id] {
			seen[id] = FirstSeen{Commit: c.SHA, At: c.At}
		}
	}
}

// TechDebtAges is when each debt present after the walk's last commit first
// appeared, and that commit; ok is false until the first walk of the file's
// history is complete (a partial walk could still see an entry removed and
// added back). An entry the walk never saw added has no date.
func (s *Scanner) TechDebtAges() (ages map[string]FirstSeen, head string, ok bool) {
	k := s.techDebtAges()
	if !k.Complete {
		return nil, "", false
	}
	return k.Seen, k.Head, true
}
