package evalreadings

import (
	"context"
	"fmt"
	"maps"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// WallBlocksDefinitionVersion is wall_blocks' own version.
// 2: a land refusal's wall is the refusal_id the landing recorded; the
// prefix match is kept only for runs recorded before it carried one.
// 3: adds kind refusal, the platform server's own refusals (refusals.go).
// 4: ci_red leaves out cancelled runs; a run with no failed task row is
// labelled reason:<reason> when it ended for another reason (as ci_failures).
// 5: adds kind deliver_failed, a failed delivery run's failed tasks
// (pipeline_seen failed_tasks).
// 6: deliver_failed reads the run's own failed_tasks, not the evidence
// lookup (the evidence ledger keeps no delivery rows).
// 7: prod_refused leaves out the conditions that wait on a state
// (prodWaits): they are no wall and no block; prod_wait_minutes counts them.
// 8: ci_red labels a failed Go test a wall claims <task>/<TestName>, as
// ci_failures 3. A landing run recorded before refusal_id is labelled with
// the admission id its text matches, not the matched text; land_refused
// leaves out the refusals that report a state (landStates).
// 9: a change is counted once per (kind, wall): the commits that carry the
// same Change-Id (a ready commit and its rebased copy on the landing train)
// are one change; a commit whose message is not read counts by its sha.
// 10: a red CI run of a batch candidate (pipeline_seen batch true: several
// changes stacked on the landing train) names no seat: seat is batch and the
// candidate counts by its sha, since its Change-Id is only its top change's.
const WallBlocksDefinitionVersion = "10"

// CommitMessage is a commit's whole message as the Git server holds it; ok
// is false when the commit is not there. The server lends it (the delivery
// domain's read); wall_blocks reads the Claude-Session trailer from it.
type CommitMessage func(ctx context.Context, repo, sha string) (msg string, ok bool, err error)

// seatUnknown is the seat of a block whose commit names no session.
const seatUnknown = "unknown"

// seatBatch is the seat of a red CI run of a batch candidate: the run judged
// several changes at once and does not say whose change failed.
const seatBatch = "batch"

var sessionTrailer = regexp.MustCompile(`(?m)^Claude-Session:\s*(local_[A-Za-z0-9-]{1,100})\s*$`)

// workTrailer is the Work trailer: the ledger ids a commit names (TD-n, W-n,
// LANE-…), comma-separated, or "unassigned".
var workTrailer = regexp.MustCompile(`(?m)^Work:\s*(\S.*?)\s*$`)

// fixesTrailer is the Fixes trailer: the Change-Id of a released commit this
// commit fixes, one per line; values in any other form are not read.
var fixesTrailer = regexp.MustCompile(`(?m)^Fixes:\s*(I[0-9a-f]{40})\s*$`)

// changeIDTrailer is the commit's own Change-Id; the landing train keeps it
// when it rebases a commit, so it names one change across its copies.
var changeIDTrailer = regexp.MustCompile(`(?m)^Change-Id:\s*(I[0-9a-f]{40})\s*$`)

// commitTrailers are what the readout reads from a commit's message.
type commitTrailers struct {
	Session  string   // seatUnknown when the message names none
	Work     []string // nil when the message has no Work trailer
	Fixes    []string // the Change-Ids a Fixes trailer names; nil when none
	ChangeID string   // the commit's own Change-Id; "" when it names none
}

func parseTrailers(msg string) commitTrailers {
	t := commitTrailers{Session: seatUnknown}
	if m := sessionTrailer.FindStringSubmatch(msg); m != nil {
		t.Session = m[1]
	}
	if m := workTrailer.FindAllStringSubmatch(msg, -1); m != nil {
		for _, id := range strings.Split(m[len(m)-1][1], ",") {
			if id = strings.TrimSpace(id); id != "" {
				t.Work = append(t.Work, id)
			}
		}
	}
	for _, m := range fixesTrailer.FindAllStringSubmatch(msg, -1) {
		t.Fixes = append(t.Fixes, m[1])
	}
	if m := changeIDTrailer.FindAllStringSubmatch(msg, -1); m != nil {
		t.ChangeID = m[len(m)-1][1]
	}
	return t
}

// sessions caches repo@sha -> commitTrailers across requests: a commit's
// message does not change, so a read that succeeded is never read again.
var sessions sync.Map

// sessionReadBudget is how long one readout waits for commit messages. The
// reads go on after it in the background and fill the cache, so the next
// readout has them: a cold cache (a fresh process) holds hundreds of commits,
// and reading them all within the request took the whole 15-second budget.
var sessionReadBudget = 5 * time.Second

type sessionDeadlineKey struct{}

// withSessionDeadline makes every trailersOf under ctx stop waiting at t, so
// the readings that read commits share one budget per readout (two waits of
// 5s each on a cold cache, with the rest, passed the 15-second budget).
func withSessionDeadline(ctx context.Context, t time.Time) context.Context {
	return context.WithValue(ctx, sessionDeadlineKey{}, t)
}

// sessionWait is how long trailersOf may still wait under ctx.
func sessionWait(ctx context.Context) time.Duration {
	if t, ok := ctx.Value(sessionDeadlineKey{}).(time.Time); ok {
		return time.Until(t)
	}
	return sessionReadBudget
}

// sessionReading marks the commits being read, so two readouts at once do not
// read the same commit twice.
var sessionReading sync.Map

// commitReadSlots bounds the commit messages read from Gitea at once in this
// process, over every readout: a fresh process reads thousands, and 8 a
// readout, three windows at once, in two processes of two environments held
// Gitea at 3.5 cores and timed the landings out (incident 2026-12-05 09:00
// CT). The readouts are served partial meanwhile. Three a process still
// held Gitea at 3.6 cores while a fresh STG process filled (each read costs
// Gitea about a third of a core), so one: a fill takes longer, landings keep
// their headroom.
var commitReadSlots = make(chan struct{}, 1)

// sessionsOf names the session of each commit (trailersOf).
func sessionsOf(ctx context.Context, read CommitMessage, commits map[[2]string]bool) (map[[2]string]string, int) {
	t, unread := trailersOf(ctx, read, commits)
	out := make(map[[2]string]string, len(t))
	for c, x := range t {
		out[c] = x.Session
	}
	return out, unread
}

// trailersOf reads the trailers of each commit, at most cap(commitReadSlots) at a time in the process; a
// commit that is not there names no session and no Work. unread counts the
// commits whose message was not read before the budget ran out or whose read
// failed: they name none here, so what is split by them is not yet the
// window's value (partial).
func trailersOf(ctx context.Context, read CommitMessage, commits map[[2]string]bool) (out map[[2]string]commitTrailers, unread int) {
	none := commitTrailers{Session: seatUnknown}
	out = make(map[[2]string]commitTrailers, len(commits))
	var todo [][2]string
	for c := range commits {
		if v, ok := sessions.Load(c[0] + "@" + c[1]); ok {
			out[c] = v.(commitTrailers)
			continue
		}
		out[c] = none
		if read != nil && c[0] != "" && c[1] != "" {
			todo = append(todo, c)
		}
	}
	if len(todo) == 0 {
		return out, 0
	}
	var mu sync.Mutex
	pending, failed := map[[2]string]bool{}, map[[2]string]bool{}
	for _, c := range todo {
		pending[c] = true
	}
	closed := false
	done := make(chan struct{})
	safego.Go("evalreadings.sessions", func() {
		defer close(done)
		bg, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		var wg sync.WaitGroup
		slots := commitReadSlots
		for _, c := range todo {
			key := c[0] + "@" + c[1]
			if _, busy := sessionReading.LoadOrStore(key, true); busy {
				// Another readout is reading this commit (a compare reads two
				// windows at once): wait for that read instead of counting the
				// commit unread.
				wg.Add(1)
				safego.Go("evalreadings.sessionShared", func() {
					defer wg.Done()
					tick := time.NewTicker(50 * time.Millisecond)
					defer tick.Stop()
					for {
						if v, ok := sessions.Load(key); ok {
							mu.Lock()
							delete(pending, c)
							if !closed {
								out[c] = v.(commitTrailers)
							}
							mu.Unlock()
							return
						}
						if _, still := sessionReading.Load(key); !still {
							// The other read ended without an answer: it failed.
							mu.Lock()
							delete(pending, c)
							failed[c] = true
							mu.Unlock()
							return
						}
						select {
						case <-bg.Done():
							return
						case <-tick.C:
						}
					}
				})
				continue
			}
			wg.Add(1)
			slots <- struct{}{}
			safego.Go("evalreadings.session", func() {
				defer wg.Done()
				defer func() { <-slots }()
				defer sessionReading.Delete(key)
				msg, ok, err := read(bg, c[0], c[1])
				if err != nil {
					mu.Lock()
					delete(pending, c)
					failed[c] = true
					mu.Unlock()
					return
				}
				t := none
				if ok {
					t = parseTrailers(msg)
				}
				sessions.Store(key, t)
				mu.Lock()
				delete(pending, c)
				if !closed {
					out[c] = t
				}
				mu.Unlock()
			})
		}
		wg.Wait()
	})
	timer := time.NewTimer(max(sessionWait(ctx), 0))
	defer timer.Stop()
	select {
	case <-done:
	case <-timer.C:
	case <-ctx.Done():
	}
	mu.Lock()
	defer mu.Unlock()
	closed = true
	maps.Copy(pending, failed)
	for c := range pending {
		if _, ok := sessions.Load(c[0] + "@" + c[1]); !ok {
			unread++
		}
	}
	if st := statsOf(ctx); st != nil {
		st.unread.Add(int64(unread))
	}
	snap := make(map[[2]string]commitTrailers, len(out))
	for k, v := range out {
		snap[k] = v
	}
	return snap, unread
}

// landRefusals are the landing's refusals as infra scripts/landing/
// admission.yaml lists them (refusals[].id and .match) for runs recorded
// before pipeline_seen carried refusal_id; %s stands for a commit or a number.
// The wall label is the id, as newer runs carry it, so blocks_as names one
// label for old and new records alike.
var landRefusals = []struct{ id, match string }{
	{"not-ready-branch", "refused: not a ready/ branch with a full commit id"},
	{"repo-not-landing", "refused: this repository is not in LANDING_REPOS"},
	{"no-change-id", "refused: commit %s has no Change-Id trailer"},
	{"change-id-not-last", "refused: commit %s has its Change-Id outside the last paragraph"},
	{"ci-not-green", "refused: no CI run of"},
	{"ci-red", "refused: CI of"},
	{"ci-not-on-main", "refused: CI did not judge"},
	{"ci-timeout", "refused: CI for"},
	{"main-kept-moving", "refused: main kept moving"},
	{"queue-too-long", "refused: older landings took"},
	{"rebase-conflict", "refused: the branch is behind main and Gitea could not rebase it"},
	{"branch-moved", "refused: the branch moved after this run started"},
	{"branch-moved-while-read", "refused: the branch moved while this run read it"},
	{"rebase-changed-content", "refused: after its rebase the branch does not hold the same changes"},
	{"pull-request-closed", "refused: pull request #"},
	{"too-many-commits", "refused: more than 500 commits in one pull request"},
	{"d10-guard-path", "refused: %s is a trade-execution guard path"},
	{"merger-secret-missing", "refused: Secret cicd/gitea-merger is not installed"},
	{"pull-request-unreadable", "refused: a pull request for this branch exists but could not be read"},
	{"gitea-read-failed", "refused: could not"},
	{"gitea-merge-error", "refused: Gitea"},
	{"merge-failed", "refused: merge failed"},
	{"run-list-paged", "refused: the run list is paged"},
}

// refusalWall names the wall a refusal's text hit: the id of the longest
// match whose parts appear in order from the start, or "other".
func refusalWall(text string) string {
	best, bestLen := "other", 0
	for _, r := range landRefusals {
		parts := strings.Split(r.match, "%s")
		if !strings.HasPrefix(text, parts[0]) {
			continue
		}
		rest, ok := text[len(parts[0]):], true
		for _, p := range parts[1:] {
			i := strings.Index(rest, p)
			if i < 0 {
				ok = false
				break
			}
			rest = rest[i+len(p):]
		}
		if ok && len(r.match) > bestLen {
			best, bestLen = r.id, len(r.match)
		}
	}
	return best
}

// landStates are the landing refusals that report a state, not a wall (walls
// rule 17; 1-plan/I19, as I15 did for prodWaits): a real conflict with main,
// a branch a newer push replaced, a Gitea read that failed. wall_blocks leaves
// them out; land_outcomes counts them by id (gitea-read-failed is the Git
// server's availability).
var landStates = map[string]bool{"rebase-conflict": true, "branch-moved": true, "branch-moved-while-read": true, "rebase-changed-content": true, "gitea-read-failed": true}

// prodWaits are the PROD head-release conditions that hold a release only
// until time passes or a run settles: waits, not walls (walls rule 17), so
// wall_blocks leaves them out and prod_wait_minutes counts what they cost
// (1-plan/I15). soaked, spaced and in_hours left with LAW-14 二; older
// records still name them. differs_from_prod failing means PROD already runs
// the candidate: nothing is held, so it is counted nowhere.
var prodWaits = map[string]bool{"soaked": true, "spaced": true, "in_hours": true, "prod_settled": true, "stg_settled": true, "window_free": true}

const prodRepo = "bifrost-platform"

// wallBlockReadings: wall_blocks, the times in the window a wall stopped a
// commit, by kind, wall and seat (the commit's Claude-Session trailer):
//   - land_refused: a landing run (pipeline_seen, pipeline bifrost-land)
//     completed in the window with a refusal; wall = its refusal_id (the
//     admission refusal it matched), or for older runs the id of the
//     admission refusal its text matches.
//   - ci_red: a failed CI run (pipeline_seen kind=ci) completed in the
//     window and not cancelled; wall = each failed task (as ci_failures);
//     one per commit and task, so reruns do not add.
//   - deliver_failed: a failed delivery run (pipeline_seen kind=delivery)
//     completed in the window and not cancelled; wall = <pipeline>/<label>,
//     label a task of the run's failed_tasks, else reason:<reason> or
//     unrecorded as ci_red's: a
//     delivery pipeline's own tasks are walls (a schema check before the
//     roll, a digest check after it), and one task name recurs across
//     pipelines; one per (pipeline, commit, label).
//   - prod_refused: the PROD head-release judgement (prod_release_judged)
//     held a platform commit; wall = each failing condition, once per
//     commit and condition; class says whether it waits on time or is a gate.
//
// Card tiers (approvalreadings /readings/wall-blocks) and the agent guard
// (guard_blocks) are counted elsewhere.
func wallBlockReadings(ctx context.Context, runs, judged []eventlog.Row, tasksOf func(repo, uid string) ([]string, error), read CommitMessage, w Window) []Reading {
	d := def("event ledger pipeline_seen (bifrost-land refusals; kind=ci Failed with the evidence row's failed tasks; kind=delivery Failed with its own failed_tasks) and prod_release_judged; seat from the commit's Claude-Session trailer read from Gitea",
		"count by (kind, wall, seat), each change (Change-Id; the sha when its message is not read) once per kind and wall; a red CI run of a batch candidate (pipeline_seen batch true) counts by its sha under seat batch: land_refused per refused landing run, wall = refusal_id (older runs: the id the text matches), states (rebase-conflict, branch-moved, branch-moved-while-read, rebase-changed-content, gitea-read-failed) not counted; ci_red once per (commit, failed task, as ci_failures labels it), cancelled runs not counted; deliver_failed once per (pipeline, commit, failed task) of a kind=delivery Failed run, tasks from its pipeline_seen failed_tasks, wall = <pipeline>/<task>, cancelled runs not counted; prod_refused once per (commit, failing gate condition), differs_from_prod and the waits (window_free, prod_settled, stg_settled, soaked, spaced, in_hours) not counted")
	d.Version = WallBlocksDefinitionVersion
	blocks := wallBlocks(runs, judged, tasksOf, w)
	commits := map[[2]string]bool{}
	for _, b := range blocks {
		commits[[2]string{b.repo, b.commit}] = true
	}
	trailers, unread := trailersOf(ctx, read, commits)
	unreadNote := unreadSessions(unread)
	type key struct{ kind, wall, class, seat string }
	counts := map[key]int{}
	changes := map[string]bool{}
	for _, b := range blocks {
		t := trailers[[2]string{b.repo, b.commit}]
		change := b.repo + "@" + b.commit
		if b.batch {
			t.Session = seatBatch
		} else if t.ChangeID != "" {
			change = b.repo + "@" + t.ChangeID
		}
		k := b.kind + "|" + b.wall + "|" + change
		if changes[k] {
			continue
		}
		changes[k] = true
		counts[key{b.kind, b.wall, b.class, t.Session}]++
	}
	if len(counts) == 0 {
		// pipeline_seen records every run: no block is a measured zero.
		r := finish(Reading{Name: "wall_blocks", Unit: "count", Window: w, Definition: d}, false)
		measuredZero(&r)
		return []Reading{r}
	}
	keys := make([]key, 0, len(counts))
	for k := range counts {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		a, b := keys[i], keys[j]
		if a.kind != b.kind {
			return a.kind < b.kind
		}
		if a.wall != b.wall {
			return a.wall < b.wall
		}
		return a.seat < b.seat
	})
	out := make([]Reading, 0, len(keys))
	for _, k := range keys {
		labels := map[string]string{"kind": k.kind, "wall": k.wall, "seat": k.seat}
		if k.class != "" {
			labels["class"] = k.class
		}
		out = append(out, finish(Reading{Name: "wall_blocks", Labels: labels, Value: count(counts[k]), Unit: "count",
			Samples: counts[k], Window: w, Definition: d, Note: unreadNote}, false))
	}
	return partial(out, unread)
}

// wallBlock is one time a wall stopped a commit (wallBlockReadings); wall
// is the label the block record carries (refusal id, failed task, failing
// condition).
type wallBlock struct {
	kind, wall, class, repo, commit string
	batch                           bool // a CI run of a batch candidate (pipeline_seen batch true)
}

// wallBlocks are the blocks of the window, as wallBlockReadings counts them.
func wallBlocks(runs, judged []eventlog.Row, tasksOf func(repo, uid string) ([]string, error), w Window) []wallBlock {
	var blocks []wallBlock
	seen := map[string]bool{}
	for _, r := range runs {
		b := r.Body
		done, ok := instant(b, "completed_at")
		if !ok || !in(done, w) {
			continue
		}
		repo, commit := str(b, "repo"), str(b, "revision")
		if str(b, "pipeline") == "bifrost-land" && str(b, "refusal") != "" {
			wall := landRefusalID(b)
			if !landStates[wall] {
				blocks = append(blocks, wallBlock{kind: "land_refused", wall: wall, repo: repo, commit: commit})
			}
			continue
		}
		if str(b, "result") != "Failed" || cancelledRun(b) {
			continue
		}
		if str(b, "kind") == "delivery" {
			p := str(b, "pipeline")
			for _, t := range deliverLabels(b) {
				k := "deliver|" + p + "|" + commit + "|" + t
				if !seen[k] {
					seen[k] = true
					blocks = append(blocks, wallBlock{kind: "deliver_failed", wall: p + "/" + t, repo: repo, commit: commit})
				}
			}
			continue
		}
		if str(b, "kind") != "ci" {
			continue
		}
		for _, t := range failedLabels(b, tasksOf) {
			k := "ci|" + repo + "|" + commit + "|" + t
			if !seen[k] {
				seen[k] = true
				blocks = append(blocks, wallBlock{kind: "ci_red", wall: t, repo: repo, commit: commit, batch: b["batch"] == true})
			}
		}
	}
	for _, r := range judged {
		rec, _ := r.Body["record"].(map[string]any)
		if rec == nil || rec["would_release"] == true {
			continue
		}
		at, ok := instant(rec, "at")
		if !ok || !in(at, w) {
			continue
		}
		commit := str(rec, "to")
		for _, c := range strList(rec, "failing") {
			if c == "differs_from_prod" {
				continue
			}
			if prodWaits[c] {
				continue
			}
			k := "prod|" + commit + "|" + c
			if seen[k] {
				continue
			}
			seen[k] = true
			blocks = append(blocks, wallBlock{kind: "prod_refused", wall: c, class: "gate", repo: prodRepo, commit: commit})
		}
	}
	return blocks
}

// deliverLabels names what a failed delivery run failed on: the failed_tasks
// its pipeline_seen body carries (comma-separated pipeline task names; the
// evidence ledger keeps no delivery rows, so a delivery run does not turn a
// commit's CI red); with none, reason:<reason> when it ended for another
// reason than a failed task, else unrecorded.
func deliverLabels(b map[string]any) []string {
	var out []string
	for _, t := range strings.Split(str(b, "failed_tasks"), ",") {
		if t = strings.TrimSpace(t); t != "" {
			out = append(out, t)
		}
	}
	if len(out) > 0 {
		return out
	}
	return failedLabels(b, nil)
}

// unreadSessions says how many commits' sessions were not read in time.
func unreadSessions(n int) string {
	if n == 0 {
		return ""
	}
	return fmt.Sprintf("the sessions of %d commits are still being read: no value until all are read, so a window reads the same whenever it is asked", n)
}

// lineWallKinds are the wall_blocks kinds that stop a line's change on its way
// to PROD; refusal (a role wall the server put up to a viewer or an anonymous
// caller) is not a line stuck.
var lineWallKinds = map[string]bool{"ci_red": true, "land_refused": true, "prod_refused": true, "deliver_failed": true}

// lineWallBlockReadings: line_wall_blocks, the wall_blocks rows of kinds
// ci_red, land_refused, prod_refused and deliver_failed added up by line, the
// seat roster's domain for the commit's Claude-Session (no_seat when the
// roster seats it nowhere or the commit names none; batch for a batch
// candidate's red CI). labels.top_wall is the line's wall with the most
// blocks and labels.share its share of all the rows' blocks, so the rows add
// up to the kinds' total in wall_blocks (8-6-station-brief, task
// m_01M97AE83T4ZE3QNDP4NTGZ0QJ).
func (s ledgerSource) lineWallBlockReadings(walls []Reading, w Window) []Reading {
	const name = "line_wall_blocks"
	d := lineDef("wall_blocks of this readout (kinds ci_red, land_refused, prod_refused, deliver_failed)",
		"wall_blocks' counts summed by the line of labels.seat (a Claude-Session); no_seat when the roster seats the session nowhere or the commit names none, batch for seat batch; top_wall = the line's wall with the most blocks (ties: the first by name); share = the line's blocks / all four kinds' blocks")
	d.Code = "api/internal/evalreadings/wallblocks.go"
	by := map[string]int{}
	walls4 := map[string]map[string]int{}
	total, notes := 0, ""
	for _, r := range walls {
		if r.Name != "wall_blocks" || !lineWallKinds[r.Labels["kind"]] {
			continue
		}
		if r.Status == StatusTooFew {
			// Some commits are still being read (wallBlockReadings): their seats are not known.
			return []Reading{{Name: name, Unit: "count", Status: StatusTooFew, Provenance: "system", Window: w, Definition: d, Note: r.Note}}
		}
		if r.Value == nil {
			continue
		}
		n := int(*r.Value)
		line := r.Labels["seat"]
		if line != seatBatch {
			if line = s.domain(line); line == lineUnknown {
				line = capMissNoSeat
			}
		}
		by[line] += n
		if walls4[line] == nil {
			walls4[line] = map[string]int{}
		}
		walls4[line][r.Labels["wall"]] += n
		total += n
		if notes == "" {
			notes = r.Note
		}
	}
	if total == 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: notes}, false)
		measuredZero(&r)
		return []Reading{r}
	}
	out := make([]Reading, 0, len(by))
	for _, line := range sortedKeys(by) {
		top, most := "", -1
		for _, wall := range sortedKeys(walls4[line]) {
			if walls4[line][wall] > most {
				top, most = wall, walls4[line][wall]
			}
		}
		labels := map[string]string{"line": line, "top_wall": top, "share": fmt.Sprintf("%.3f", float64(by[line])/float64(total))}
		out = append(out, finish(Reading{Name: name, Labels: labels, Value: count(by[line]), Unit: "count", Samples: by[line], Window: w, Definition: d, Note: notes}, false))
	}
	return out
}
