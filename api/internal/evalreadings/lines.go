package evalreadings

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// LineDefinitionVersion is the version of the line_* readings; the
// definition is shared notes domains/2-lineage/audit/
// spec-line-scorecard-readings-2026-12-01.md. Each line's numbers are read
// apart; nothing here adds them into one score. 2 (12-06) also gives a
// thread the domain of the seat it sat before the present one sat it.
const LineDefinitionVersion = "2"

// DomainOf names the domain (an id of config/domain-ownership.json) of the
// seat a session sits, from the seat roster (charters/seats.yaml) as the map
// last kept it; "" when the roster names no domain for it. The session is
// "local_…" (a commit's Claude-Session, a card's requester) or the mailbox's
// "thread:local_…". nil leaves every line unknown.
type DomainOf func(session string) string

const lineUnknown = "unknown"

// memoDomains asks the roster once per session within one readout.
func memoDomains(f DomainOf) DomainOf {
	if f == nil {
		return nil
	}
	var mu sync.Mutex
	seen := map[string]string{}
	return func(session string) string {
		mu.Lock()
		defer mu.Unlock()
		if d, ok := seen[session]; ok {
			return d
		}
		d := f(session)
		seen[session] = d
		return d
	}
}

func (s ledgerSource) domain(session string) string {
	session = strings.TrimPrefix(strings.TrimSpace(session), "thread:")
	if s.domainOf == nil || session == "" || session == seatUnknown {
		return lineUnknown
	}
	if d := s.domainOf(session); d != "" {
		return d
	}
	return lineUnknown
}

func lineDef(source, rule string) Definition {
	d := def(source, rule+"; domain = the seat roster's domain_id for the session, as the map last kept the roster, or of the seat a thread sat before the one sitting it now (the roster's successions); unknown when the session is in neither or its seat has no domain")
	d.Version, d.Code, d.bySeat = LineDefinitionVersion, "api/internal/evalreadings/lines.go", true
	return d
}

// ownerAsk is a letter of kind ask to the Owner and the first letter he sent
// back to its sender after it (nil: none before the read's end).
type ownerAsk struct {
	From    string
	At      time.Time
	Replied *time.Time
}

// readOwnerAsks reads the asks to the Owner sent in [from, to) and, for
// each, the Owner's first letter back to its sender before to. Two plain
// range reads paired here: agentrt.message has no index for these columns,
// and the per-ask subquery it replaced scanned the table once per ask (STG
// series=day ran out of time on it).
func readOwnerAsks(ctx context.Context, tx pgx.Tx, from, to time.Time) ([]ownerAsk, error) {
	rows, err := tx.Query(ctx, `SELECT from_actor_id, created_at FROM agentrt.message
	  WHERE message_kind = 'ask' AND to_actor_id = 'owner' AND created_at >= $1 AND created_at < $2`, from, to)
	if err != nil {
		return nil, err
	}
	var out []ownerAsk
	for rows.Next() {
		var a ownerAsk
		if err := rows.Scan(&a.From, &a.At); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, a)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}
	replies, err := tx.Query(ctx, `SELECT to_actor_id, created_at FROM agentrt.message
	  WHERE from_actor_id = 'owner' AND created_at >= $1 AND created_at < $2`, from, to)
	if err != nil {
		return nil, err
	}
	defer replies.Close()
	back := map[string][]time.Time{}
	for replies.Next() {
		var who string
		var at time.Time
		if err := replies.Scan(&who, &at); err != nil {
			return nil, err
		}
		back[who] = append(back[who], at)
	}
	if err := replies.Err(); err != nil {
		return nil, err
	}
	pairOwnerReplies(out, back)
	return out, nil
}

// pairOwnerReplies sets each ask's Replied to the Owner's first letter to its
// sender after the ask (back holds his letters by recipient, any order).
func pairOwnerReplies(asks []ownerAsk, back map[string][]time.Time) {
	for i := range asks {
		for _, at := range back[asks[i].From] {
			if at.After(asks[i].At) && (asks[i].Replied == nil || at.Before(*asks[i].Replied)) {
				t := at
				asks[i].Replied = &t
			}
		}
	}
}

// lineCIReadings: line_ci_success_ratio, landing runs (bifrost-land) that
// landed over all landing runs completed in the window, by the domain of
// the run commit's Claude-Session.
func (s ledgerSource) lineCIReadings(ctx context.Context, runs []eventlog.Row, w Window) []Reading {
	const name = "line_ci_success_ratio"
	d := lineDef("event ledger pipeline_seen pipeline="+landPipeline+", latest fact per run uid, completed in window; session from the Claude-Session trailer of the run's revision, read from Gitea",
		"runs with outcome landed / runs, by domain")
	type run struct {
		repo, commit string
		landed       bool
	}
	var list []run
	commits := map[[2]string]bool{}
	for _, r := range runs {
		b := r.Body
		if str(b, "pipeline") != landPipeline {
			continue
		}
		done, ok := instant(b, "completed_at")
		if !ok || !in(done, w) {
			continue
		}
		x := run{repo: str(b, "repo"), commit: str(b, "revision"), landed: str(b, "outcome") == "landed"}
		list = append(list, x)
		commits[[2]string{x.repo, x.commit}] = true
	}
	if len(list) == 0 {
		return []Reading{finish(Reading{Name: name, Unit: "ratio", Window: w, Definition: d, Note: "no landing run completed in the window"}, false)}
	}
	sess, unread := sessionsOf(ctx, s.read, commits)
	if unread > 0 {
		return partial([]Reading{finish(Reading{Name: name, Unit: "ratio", Samples: len(list), Window: w, Definition: d, Note: unreadSessions(unread)}, false)}, unread)
	}
	type tally struct{ runs, landed int }
	by := map[string]*tally{}
	for _, x := range list {
		dom := s.domain(sess[[2]string{x.repo, x.commit}])
		t := by[dom]
		if t == nil {
			t = &tally{}
			by[dom] = t
		}
		t.runs++
		if x.landed {
			t.landed++
		}
	}
	out := make([]Reading, 0, len(by))
	for _, dom := range sortedKeys(by) {
		t := by[dom]
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"domain": dom},
			Value: ratio(t.landed, t.runs), Unit: "ratio", Samples: t.runs, MinSamples: RatioMinSamples, Window: w, Definition: d, Note: fmt.Sprintf("landed %d of %d", t.landed, t.runs)}, false))
	}
	return out
}

// lineOwnerReadings: line_owner_asks and line_owner_wait_p50_seconds, by
// domain. An ask is a letter of kind ask to the Owner (by its sender) or an
// approval card pushed to his phone (approval.card.notified kind created; by
// the card's requester, which approval_seen carries from 2026-11-25), sent
// in the window. The wait is from sending to his answer: the Owner's first
// letter back to the sender, or the card's decided_at when decided_by is
// owner; only answers before the window's end count.
func (s ledgerSource) lineOwnerReadings(w Window) ([]Reading, error) {
	adef := lineDef("agentrt.message (kind ask, to owner) and event ledger approval.card.notified kind created joined to approval_seen (latest fact per card: created_at, requester)",
		"asks sent in the window, by domain; the note splits letters and cards")
	wdef := lineDef("as line_owner_asks; answer = the Owner's first letter back to the sender, or a card's decided_at with decided_by owner, before the window's end",
		"median of answer - sent over the asks of the window answered before its end, by domain")
	type tally struct {
		letters, cards int
		waits          []float64
	}
	by := map[string]*tally{}
	at := func(dom string) *tally {
		if by[dom] == nil {
			by[dom] = &tally{}
		}
		return by[dom]
	}
	measured := false
	if s.ownerAsks != nil {
		measured = true
		asks, err := s.ownerAsks(w.From, w.To)
		if err != nil {
			return nil, fmt.Errorf("owner asks: %w", err)
		}
		for _, a := range asks {
			t := at(s.domain(a.From))
			t.letters++
			if a.Replied != nil {
				t.waits = append(t.waits, a.Replied.Sub(a.At).Seconds())
			}
		}
	}
	note := ""
	if w.From.Before(notifiedSince) {
		note = "the ledger keeps the pushes about cards only since " + notifiedSince.Format(time.RFC3339) + "; cards before it are not counted"
	}
	// A card is pushed when it is created; read the pushes a day past the
	// window so a card created just before its end is found.
	pushed, err := s.ofType("approval.card.notified", w.From, w.To.Add(24*time.Hour))
	if err != nil {
		return nil, fmt.Errorf("approval.card.notified: %w", err)
	}
	cards := map[string]bool{}
	for _, r := range pushed {
		if str(r.Body, "kind") == "created" {
			if n, ok := r.Body["number"].(float64); ok {
				cards[fmt.Sprint(int64(n))] = true
			}
		}
	}
	if len(cards) > 0 {
		measured = true
		facts, err := s.latestByKey("approval_seen", "approval", time.Time{})
		if err != nil {
			return nil, fmt.Errorf("approval_seen: %w", err)
		}
		for _, r := range facts {
			n, ok := r.Body["approval"].(float64)
			if !ok || !cards[fmt.Sprint(int64(n))] {
				continue
			}
			created, ok := instant(r.Body, "created_at")
			if !ok || !in(created, w) {
				continue
			}
			t := at(s.domain(str(r.Body, "requester")))
			t.cards++
			if decided, ok := instant(r.Body, "decided_at"); ok && str(r.Body, "decided_by") == "owner" && decided.Before(w.To) {
				t.waits = append(t.waits, decided.Sub(created).Seconds())
			}
		}
	}
	if !measured {
		return []Reading{
			finish(Reading{Name: "line_owner_asks", Unit: "count", Window: w, Definition: adef, Note: "the messages are not readable on this platform"}, false),
			finish(Reading{Name: "line_owner_wait_p50_seconds", Unit: "seconds", Window: w, Definition: wdef, Note: "the messages are not readable on this platform"}, true),
		}, nil
	}
	if len(by) == 0 {
		z := finish(Reading{Name: "line_owner_asks", Unit: "count", Window: w, Definition: adef, Note: note}, false)
		measuredZero(&z)
		return []Reading{z, finish(Reading{Name: "line_owner_wait_p50_seconds", Unit: "seconds", Window: w, Definition: wdef, Note: "no ask to the Owner in the window"}, true)}, nil
	}
	var asks, waits []Reading
	for _, dom := range sortedKeys(by) {
		t := by[dom]
		n := t.letters + t.cards
		asks = append(asks, finish(Reading{Name: "line_owner_asks", Labels: map[string]string{"domain": dom},
			Value: count(n), Unit: "count", Samples: n, Window: w, Definition: adef, Note: joinNotes(fmt.Sprintf("letters %d, cards %d", t.letters, t.cards), note)}, false))
		// A line asks the Owner a few times a week: the median is given from 3 answers.
		waits = append(waits, finish(Reading{Name: "line_owner_wait_p50_seconds", Labels: map[string]string{"domain": dom},
			Value: median(t.waits), Unit: "seconds", Samples: len(t.waits), MinSamples: 3, Window: w, Definition: wdef}, true))
	}
	return append(asks, waits...), nil
}

// lineRollbackReading: line_rollbacks has no record that names who rolled
// back; unmeasured until one does.
func lineRollbackReading(w Window) Reading {
	return finish(Reading{Name: "line_rollbacks", Unit: "count", Window: w,
		Definition: lineDef("none", "gitops_rollback_app and reverts in the action audit, by the domain of who started them"),
		Note:       "no record yet names a rollback's initiator by session; post_release_fixes has no record either"}, false)
}

func joinNotes(parts ...string) string {
	var kept []string
	for _, p := range parts {
		if p != "" {
			kept = append(kept, p)
		}
	}
	return strings.Join(kept, "; ")
}

// lineUnreliableShare is the share of unknown above which a line_* split by
// domain is said to be unreliable.
const lineUnreliableShare = 0.2

// lineUnknownShares adds line_unknown_share, for each line_* reading split by
// domain, the share of its samples in domain unknown, and notes on each of
// its rows when that share is above lineUnreliableShare.
func lineUnknownShares(list []Reading, w Window) []Reading {
	names := []string{"line_ci_success_ratio", "line_owner_asks", "line_owner_wait_p50_seconds"}
	type tally struct{ unknown, total int }
	by := map[string]*tally{}
	split := map[string]string{} // the note of a reading not split yet (its commits are still being read)
	for _, r := range list {
		if _, ok := r.Labels["domain"]; !ok {
			if r.Status == StatusTooFew {
				split[r.Name] = r.Note
			}
			continue
		}
		t := by[r.Name]
		if t == nil {
			t = &tally{}
			by[r.Name] = t
		}
		t.total += r.Samples
		if r.Labels["domain"] == lineUnknown {
			t.unknown += r.Samples
		}
	}
	d := lineDef("the line_* readings of this readout", fmt.Sprintf("samples in domain unknown / all samples, by reading; above %.0f%% the reading's split by domain is unreliable", lineUnreliableShare*100))
	for _, name := range names {
		t := by[name]
		if note, ok := split[name]; ok {
			list = append(list, Reading{Name: "line_unknown_share", Labels: map[string]string{"reading": name}, Unit: "ratio", Status: StatusTooFew, Provenance: "system", Window: w, Definition: d, Note: note})
			continue
		}
		if t == nil || t.total == 0 {
			list = append(list, finish(Reading{Name: "line_unknown_share", Labels: map[string]string{"reading": name}, Unit: "ratio", Window: w, Definition: d, Note: "no samples"}, false))
			continue
		}
		share := float64(t.unknown) / float64(t.total)
		note := fmt.Sprintf("unknown %d of %d", t.unknown, t.total)
		if share > lineUnreliableShare {
			warn := fmt.Sprintf("the split by domain is unreliable: unknown holds %.0f%% of the samples", share*100)
			note = joinNotes(note, warn)
			for i := range list {
				if list[i].Name == name {
					list[i].Note = joinNotes(list[i].Note, warn)
				}
			}
		}
		list = append(list, finish(Reading{Name: "line_unknown_share", Labels: map[string]string{"reading": name}, Value: &share, Unit: "ratio", Samples: t.total, Window: w, Definition: d, Note: note}, false))
	}
	return list
}

// lineOwnerDailyCardReadings: line_owner_daily_cards, the cards created in the
// window that reach the Owner as daily cards (approval_seen to_owner "daily",
// classified by approvals.ToOwner when the fact was written), by the line of
// the requesting thread. series=day gives them per day. Facts written before
// approval_seen carried to_owner cannot be classified: when no card of the
// window carries it the reading is unmeasured, and cards that do not are
// counted in the note.
func (s ledgerSource) lineOwnerDailyCardReadings(w Window) ([]Reading, error) {
	const name = "line_owner_daily_cards"
	d := lineDef("event ledger approval_seen (latest fact per card: created_at, requester, to_owner)",
		"cards created in the window whose to_owner is daily, by the roster domain of the requester")
	facts, err := s.latestByKey("approval_seen", "approval", time.Time{})
	if err != nil {
		return nil, fmt.Errorf("approval_seen: %w", err)
	}
	by := map[string]int{}
	classified, unclassified := 0, 0
	for _, r := range facts {
		created, ok := instant(r.Body, "created_at")
		if !ok || !in(created, w) {
			continue
		}
		cls, has := r.Body["to_owner"].(string)
		if !has {
			unclassified++
			continue
		}
		classified++
		if cls == "daily" {
			by[s.domain(str(r.Body, "requester"))]++
		}
	}
	if classified == 0 {
		return []Reading{finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "no card of the window carries to_owner (approval_seen has it only on facts written since the approvals line added it)"}, false)}, nil
	}
	note := ""
	if unclassified > 0 {
		note = fmt.Sprintf("%d cards of the window were written before approval_seen carried to_owner and are not counted", unclassified)
	}
	if len(by) == 0 {
		z := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: note}, false)
		measuredZero(&z)
		return []Reading{z}, nil
	}
	out := make([]Reading, 0, len(by))
	for _, dom := range sortedKeys(by) {
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"domain": dom}, Value: count(by[dom]), Unit: "count", Samples: by[dom], Window: w, Definition: d, Note: note}, false))
	}
	return out, nil
}

// reviewPrefix starts the title of a line's self-review ledger item
// (ISSUE-118: one every 7 days, before-and-after numbers in its text).
const reviewPrefix = "自评"

// reviewAgeReadings: review_age_days, per line, the days from its latest
// self-review (a ledger item whose title starts with reviewPrefix, from
// ledger_entry_written) to the window's end. A line with ledger entries but
// no self-review before the window's end is unmeasured.
func (s ledgerSource) reviewAgeReadings(w Window) ([]Reading, error) {
	const name = "review_age_days"
	d := lineDef("event ledger ledger_entry_written (the lines' ledgers, put_ledger_entry)",
		"per line: window end - the time of the latest item whose title starts with "+reviewPrefix+" written before it, in days")
	rows, err := s.ofType("ledger_entry_written", time.Time{}, w.To)
	if err != nil {
		return nil, fmt.Errorf("ledger_entry_written: %w", err)
	}
	lines := map[string]bool{}
	latest := map[string]time.Time{}
	for _, r := range rows {
		line := str(r.Body, "line")
		if line == "" || !r.At.Before(w.To) {
			continue
		}
		lines[line] = true
		if str(r.Body, "kind") != "item" || !strings.HasPrefix(strings.TrimSpace(str(r.Body, "title")), reviewPrefix) {
			continue
		}
		if r.At.After(latest[line]) {
			latest[line] = r.At
		}
	}
	if len(lines) == 0 {
		return []Reading{finish(Reading{Name: name, Unit: "days", Window: w, Definition: d, Note: "no line wrote a ledger entry before the window's end"}, false)}, nil
	}
	out := make([]Reading, 0, len(lines))
	for _, line := range sortedKeys(lines) {
		at, ok := latest[line]
		if !ok {
			out = append(out, finish(Reading{Name: name, Labels: map[string]string{"line": line}, Unit: "days", Window: w, Definition: d,
				Note: "no self-review item (title starting " + reviewPrefix + ") before the window's end"}, false))
			continue
		}
		v := w.To.Sub(at).Hours() / 24
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"line": line}, Value: &v, Unit: "days", Samples: 1, Window: w, Definition: d,
			Note: "latest self-review " + at.UTC().Format(time.RFC3339)}, false))
	}
	return out, nil
}

// lineActorShares adds line_unknown_share for two kinds of action that are
// not line_* readings: reading "messages" (message_posted, the letter's
// actor) and reading "actions" (audit.action.recorded, the platform write
// action's seat). An action is known when its actor is a session the roster
// names a domain for, or the Owner; a machine identity (operator, admin,
// head-release, a cronjob...) and a session the roster does not hold are not.
// The note splits the two and names the largest machine identities.
func (s ledgerSource) lineActorShares(w Window) ([]Reading, error) {
	type source struct {
		reading, typ, desc string
		actor              func(r eventlog.Row) string
	}
	sources := []source{
		{"messages", "message_posted", "event ledger message_posted (actor)", func(r eventlog.Row) string { return r.Actor }},
		{"actions", "audit.action.recorded", "event ledger audit.action.recorded (body seat)", func(r eventlog.Row) string { return str(r.Body, "seat") }},
	}
	var out []Reading
	for _, src := range sources {
		d := lineDef(src.desc, "actions in the window whose actor is not a session with a roster domain (nor the Owner) / all actions in the window; reading = "+src.reading)
		rows, err := s.ofType(src.typ, w.From, w.To)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", src.typ, err)
		}
		total, sessionsUnknown := 0, 0
		machines := map[string]int{}
		for _, r := range rows {
			if !in(r.At, w) {
				continue
			}
			total++
			a := strings.TrimSpace(src.actor(r))
			switch {
			case a == "owner":
			case strings.HasPrefix(a, "thread:local_") || strings.HasPrefix(a, "local_"):
				if s.domain(a) == lineUnknown {
					sessionsUnknown++
				}
			default:
				if a == "" {
					a = "none"
				}
				machines[a]++
			}
		}
		labels := map[string]string{"reading": src.reading}
		if total == 0 {
			out = append(out, finish(Reading{Name: "line_unknown_share", Labels: labels, Unit: "ratio", Window: w, Definition: d, Note: "no samples"}, false))
			continue
		}
		machineN := 0
		names := make([]string, 0, len(machines))
		for k, v := range machines {
			machineN += v
			names = append(names, k)
		}
		sort.Slice(names, func(i, j int) bool {
			if machines[names[i]] != machines[names[j]] {
				return machines[names[i]] > machines[names[j]]
			}
			return names[i] < names[j]
		})
		if len(names) > 5 {
			names = names[:5]
		}
		top := make([]string, 0, len(names))
		for _, k := range names {
			top = append(top, fmt.Sprintf("%s %d", k, machines[k]))
		}
		share := float64(machineN+sessionsUnknown) / float64(total)
		note := fmt.Sprintf("unknown %d of %d: machine identities %d, sessions the roster does not hold %d", machineN+sessionsUnknown, total, machineN, sessionsUnknown)
		if len(top) > 0 {
			note += "; largest machine identities: " + strings.Join(top, ", ")
		}
		out = append(out, finish(Reading{Name: "line_unknown_share", Labels: labels, Value: &share, Unit: "ratio", Samples: total, Window: w, Definition: d, Note: note}, false))
	}
	return out, nil
}
