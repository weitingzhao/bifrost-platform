package evalreadings

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// FixesDefinitionVersion is post_release_fixes' version: 2 reads the Fixes
// trailer (1 had no record and was always unmeasured).
const FixesDefinitionVersion = "2"

// fixesSince is the first whole Chicago day after commits began to carry
// the Fixes trailer (infra 9b863f53); a window starting earlier is
// unmeasured, not 0.
var fixesSince = time.Date(2026, 12, 5, 6, 0, 0, 0, time.UTC)

// fixReadings: post_release_fixes, the commits landed in the window whose
// message names a released commit it fixes (Fixes: <Change-Id>), by the
// roster domain of the commit's session. The trailer is written by the
// author and checked by nothing; a value not of the Change-Id form is not
// counted.
func (s ledgerSource) fixReadings(ctx context.Context, runs []eventlog.Row, w Window) []Reading {
	const name = "post_release_fixes"
	d := def("event ledger pipeline_seen pipeline="+landPipeline+" outcome landed, latest fact per run uid; the landed commit's Fixes and Claude-Session trailers read from Gitea; only repositories that land through "+landPipeline,
		"commits landed in the window whose message has at least one Fixes: <Change-Id> trailer (the author names the released commit it fixes), by the roster domain of the commit's session; unknown when the session or its domain is not there")
	d.Version, d.Code = FixesDefinitionVersion, "api/internal/evalreadings/fixes.go"
	if w.From.Before(fixesSince) {
		return []Reading{finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "commits carry the Fixes trailer from " + fixesSince.Format(time.RFC3339) + "; this window starts earlier"}, false)}
	}
	commits := landedCommits(runs, w)
	tr, unread := trailersOf(ctx, s.read, commits)
	by := map[string]int{}
	var named []string
	for c := range commits {
		t := tr[c]
		if len(t.Fixes) == 0 {
			continue
		}
		by[s.domain(t.Session)]++
		named = append(named, t.Fixes...)
	}
	note := fmt.Sprintf("%d landed commits read; counts only the Fixes trailers authors choose to write (none on 303 commits of 2026-12-07..08), so 0 does not show no rework: post_release_rework is the system's own count", len(commits))
	if u := unreadSessions(unread); u != "" {
		note += "; " + u
	}
	if len(by) == 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: note + "; none names a fixed commit"}, false)
		measuredZero(&r)
		return partial([]Reading{r}, unread)
	}
	note += "; fixed Change-Ids: " + strings.Join(sortedUnique(named), ", ")
	out := make([]Reading, 0, len(by))
	for _, dom := range sortedKeys(by) {
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"domain": dom}, Value: count(by[dom]), Unit: "count",
			Samples: by[dom], Window: w, Definition: d, Note: note}, false))
	}
	return partial(out, unread)
}

// landedCommits are the (repo, commit) pairs the landing pipeline landed in
// w: post_release_fixes reads their trailers.
func landedCommits(runs []eventlog.Row, w Window) map[[2]string]bool {
	commits := map[[2]string]bool{}
	for _, r := range runs {
		b := r.Body
		if str(b, "pipeline") != landPipeline || str(b, "outcome") != "landed" {
			continue
		}
		done, ok := instant(b, "completed_at")
		if !ok || !in(done, w) {
			continue
		}
		commit := str(b, "landed_commit")
		if commit == "" {
			commit = str(b, "revision")
		}
		commits[[2]string{str(b, "repo"), commit}] = true
	}
	return commits
}

func sortedUnique(xs []string) []string {
	seen := map[string]bool{}
	for _, x := range xs {
		seen[x] = true
	}
	return sortedKeys(seen)
}
