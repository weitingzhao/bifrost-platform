package evalreadings

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// ReworkDefinitionVersion is post_release_rework's version: 2 counts only
// commits touching a path the key's first PROD batch touched (12-audit
// m_01M9CS3171); 1 counted every commit within the 24h, now
// labels.upper_bound.
const ReworkDefinitionVersion = "2"

// reworkAfter is how long after a Work key first reached PROD a landed
// commit with the same key counts as rework.
const reworkAfter = 24 * time.Hour

// reworkLookback is how far before the window a Work key's first PROD is
// looked for: a key that first reached PROD earlier than this reads as
// first reaching PROD with its earliest landing seen.
const reworkLookback = 14 * 24 * time.Hour

// reworkReadings: post_release_rework, the commits landed in the window
// that carry a Work key which had first reached PROD at most 24 hours
// before, by the roster domain of the commit's session. Unlike
// post_release_fixes it reads no trailer written only for this count: the
// Work trailer is the one the ledger already reads to tie commits to items
// (a commit with no Work key is not counted; the note says how many), and a
// commit reaches PROD with the first successful prod deploy of its
// repository whose commit landed at or after it (a deploy carries along
// every commit landed before the one it names).
//
// runs are pipeline_seen rows from at least reworkLookback before w.From;
// deploys are release.deploy.finished rows over the same span.
func (s ledgerSource) reworkReadings(ctx context.Context, runs, deploys []eventlog.Row, w Window) []Reading {
	const name = "post_release_rework"
	d := def("event ledger pipeline_seen pipeline="+landPipeline+" outcome landed (latest fact per run uid) and release.deploy.finished env=prod change=succeeded, "+reworkLookback.String()+" before the window on; the landed commits' Work and Claude-Session trailers read from Gitea; only repositories that land through "+landPipeline,
		"commits landed in the window carrying a Work key (other than unassigned) that had first reached PROD at most 24h before the commit landed, and that change a path (same repository) changed by one of the key's commits that reached PROD with that first deploy, by the roster domain of the commit's session (unknown when the session or its domain is not there); labels.upper_bound counts the same commits without the path condition, labels.landed the commits landed in the window, both per domain. A commit reaches PROD with the first successful prod deploy of its repository naming a commit landed at or after it; a key's first PROD is the earliest over its commits landed since the lookback start. The path test is per file: a change elsewhere in the same file counts. Measure chosen by 12-audit (m_01M9CS3171 for the path condition; m_01M9CQJ6ME for maturity M2)")
	d.Version, d.Code = ReworkDefinitionVersion, "api/internal/evalreadings/rework.go"

	type landing struct {
		repo, commit string
		at           time.Time
	}
	since := w.From.Add(-reworkLookback)
	span := Window{From: since, To: w.To}
	var lands []landing
	for c := range landedCommits(runs, span) {
		lands = append(lands, landing{repo: c[0], commit: c[1]})
	}
	// landedCommits keeps no time: read it again from the runs.
	landedAt := map[[2]string]time.Time{}
	for _, r := range runs {
		b := r.Body
		if str(b, "pipeline") != landPipeline || str(b, "outcome") != "landed" {
			continue
		}
		done, ok := instant(b, "completed_at")
		if !ok || !in(done, span) {
			continue
		}
		commit := str(b, "landed_commit")
		if commit == "" {
			commit = str(b, "revision")
		}
		k := [2]string{str(b, "repo"), commit}
		if t, ok := landedAt[k]; !ok || done.Before(t) {
			landedAt[k] = done
		}
	}
	for i := range lands {
		lands[i].at = landedAt[[2]string{lands[i].repo, lands[i].commit}]
	}

	// Each prod deploy, placed by when the commit it names landed; a deploy
	// naming a commit not landed in the span is left out (counted in the note).
	type deploy struct{ landed, at time.Time }
	byRepo := map[string][]deploy{}
	unplaced := 0
	for _, r := range deploys {
		b := r.Body
		if str(b, "env") != "prod" || str(b, "change") != "succeeded" || r.At.Before(since) || !r.At.Before(w.To) {
			continue
		}
		lt, ok := landedAt[[2]string{str(b, "repo"), str(b, "sha")}]
		if !ok {
			unplaced++
			continue
		}
		byRepo[str(b, "repo")] = append(byRepo[str(b, "repo")], deploy{landed: lt, at: r.At})
	}
	for _, ds := range byRepo {
		sort.Slice(ds, func(i, j int) bool { return ds[i].at.Before(ds[j].at) })
	}
	onProd := func(l landing) (time.Time, bool) {
		for _, dp := range byRepo[l.repo] {
			if !dp.landed.Before(l.at) && !dp.at.Before(l.at) {
				return dp.at, true
			}
		}
		return time.Time{}, false
	}

	commits := make(map[[2]string]bool, len(lands))
	for _, l := range lands {
		commits[[2]string{l.repo, l.commit}] = true
	}
	tr, unread := trailersOf(ctx, s.read, commits)

	firstProd := map[string]time.Time{}
	prodAt := map[[2]string]time.Time{}
	for _, l := range lands {
		t, ok := onProd(l)
		if !ok {
			continue
		}
		prodAt[[2]string{l.repo, l.commit}] = t
		for _, k := range tr[[2]string{l.repo, l.commit}].Work {
			if k == "unassigned" {
				continue
			}
			if f, seen := firstProd[k]; !seen || t.Before(f) {
				firstProd[k] = t
			}
		}
	}

	// The candidates (upper bound): landed in the window within 24h after a
	// key of theirs first reached PROD. Each key's first batch: its commits
	// that reached PROD with that first deploy.
	type cand struct {
		l    landing
		keys []string
	}
	var cands []cand
	landedBy := map[string]int{}
	upperBy := map[string]int{}
	inWindow, noKey := 0, 0
	for _, l := range lands {
		if !in(l.at, w) {
			continue
		}
		inWindow++
		t := tr[[2]string{l.repo, l.commit}]
		landedBy[s.domain(t.Session)]++
		if len(t.Work) == 0 {
			noKey++
		}
		var ks []string
		for _, k := range t.Work {
			if f, ok := firstProd[k]; ok && l.at.After(f) && !l.at.After(f.Add(reworkAfter)) {
				ks = append(ks, k)
			}
		}
		if len(ks) > 0 {
			cands = append(cands, cand{l, ks})
			upperBy[s.domain(t.Session)]++
		}
	}
	batch := map[string][][2]string{}
	if len(cands) > 0 {
		for _, l := range lands {
			c := [2]string{l.repo, l.commit}
			t, ok := prodAt[c]
			if !ok {
				continue
			}
			for _, k := range tr[c].Work {
				if f, ok := firstProd[k]; ok && t.Equal(f) {
					batch[k] = append(batch[k], c)
				}
			}
		}
	}
	need := map[[2]string]bool{}
	for _, c := range cands {
		need[[2]string{c.l.repo, c.l.commit}] = true
		for _, k := range c.keys {
			for _, b := range batch[k] {
				need[b] = true
			}
		}
	}
	list := make([][2]string, 0, len(need))
	for c := range need {
		list = append(list, c)
	}
	files, filesUnread := filesOf(ctx, s.commitFiles, list)
	truncated := 0
	sets := make(map[[2]string]map[string]bool, len(list))
	for _, c := range list {
		fp := files[c]
		if fp.truncated {
			truncated++
		}
		set := make(map[string]bool, len(fp.paths))
		for _, p := range fp.paths {
			set[p] = true
		}
		sets[c] = set
	}
	pathsOf := func(c [2]string) map[string]bool { return sets[c] }

	by := map[string]int{}
	keys := map[string]bool{}
	for _, c := range cands {
		cp := pathsOf([2]string{c.l.repo, c.l.commit})
		hit := false
		for _, k := range c.keys {
			for _, b := range batch[k] {
				if b[0] != c.l.repo {
					continue
				}
				for p := range pathsOf(b) {
					if cp[p] {
						hit = true
					}
				}
			}
			if hit {
				keys[k] = true
				break
			}
		}
		if hit {
			by[s.domain(tr[[2]string{c.l.repo, c.l.commit}].Session)]++
		}
	}

	note := fmt.Sprintf("%d landed commits in the window (%d with no Work key), %d since the lookback start; first PROD looked for from %s; %d within 24h of their key's first PROD (labels.upper_bound)", inWindow, noKey, len(lands), since.Format(time.DateOnly), len(cands))
	if unplaced > 0 {
		note += fmt.Sprintf("; %d prod deploys name a commit not landed in the span and are left out", unplaced)
	}
	if u := unreadSessions(unread); u != "" {
		note += "; " + u
	}
	if filesUnread > 0 {
		note += fmt.Sprintf("; the changed paths of %d commits are still being read: no value until all are read", filesUnread)
	}
	if truncated > 0 {
		note += fmt.Sprintf("; %d path lists may be cut short", truncated)
	}
	if len(keys) > 0 {
		note += "; reworked Work keys: " + strings.Join(sortedKeys(keys), ", ")
	}
	doms := map[string]bool{}
	for dom := range upperBy {
		doms[dom] = true
	}
	if len(doms) == 0 {
		r := finish(Reading{Name: name, Labels: map[string]string{"upper_bound": "0", "landed": fmt.Sprint(inWindow)}, Unit: "count", Window: w, Definition: d,
			Note: note + "; no landed commit came within 24h of its key's first PROD"}, false)
		measuredZero(&r)
		return partial([]Reading{r}, unread+filesUnread)
	}
	out := make([]Reading, 0, len(doms))
	for _, dom := range sortedKeys(doms) {
		r := finish(Reading{Name: name, Labels: map[string]string{"domain": dom, "upper_bound": fmt.Sprint(upperBy[dom]), "landed": fmt.Sprint(landedBy[dom])},
			Value: count(by[dom]), Unit: "count", Samples: by[dom], Window: w, Definition: d, Note: note}, false)
		measuredZero(&r)
		out = append(out, r)
	}
	return partial(out, unread+filesUnread)
}
