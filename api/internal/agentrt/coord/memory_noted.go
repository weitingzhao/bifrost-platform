package coord

// lands: LAW-18.2 kind: measure
// How often an agent says it noted something ("noted", "I'll remember") and
// whether that turn wrote it into any home (LAW-18 s2). A session's Stop hook
// counts each turn's own reply against a versioned word list and the turn's
// writes; the platform only keeps the counts. Each turn is one
// memory_noted_counted record on memory-noted:<session>, kept once per turn
// (a hook that sends a turn again records nothing). The readings sum them by
// Chicago week; the standard is a week with nothing said and left unwritten.

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// NotedCount is one turn's count, as a session's hook reports it.
type NotedCount struct {
	Session string `json:"session"`
	// Turn names the turn (its last reply's id); a turn is kept once.
	Turn      string    `json:"turn"`
	Said      int       `json:"said"`
	Unwritten int       `json:"unwritten"`
	Lexicon   string    `json:"lexicon"`
	Harness   string    `json:"harness"`
	At        time.Time `json:"at"`
}

var (
	// notedSessionRE: a Claude session is local_<id>; a Codex session has no
	// local_ id and is its rollout's session id, a lowercase UUID (the key
	// the heartbeat and owner_said use for Codex threads). TD-608.
	notedSessionRE = regexp.MustCompile(`^(local_[0-9a-f-]{8,64}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`)
	notedTurnRE    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
	notedLexiconRE = regexp.MustCompile(`^v[0-9]{1,4}$`)
)

// NotedStream is a session's stream of turn counts.
func NotedStream(session string) string { return "memory-noted:" + session }

// RecordNotedCounts records each turn not recorded before (1 to 50 a call)
// and answers how many were new; At defaults to now and is at most five
// minutes ahead.
func RecordNotedCounts(ctx context.Context, db eventlog.DB, w actor.Writer, counts []NotedCount) (int, error) {
	if len(counts) == 0 || len(counts) > 50 {
		return 0, eventlog.Invalid("1 to 50 counts a call")
	}
	now := time.Now().UTC()
	for i, c := range counts {
		switch {
		case !notedSessionRE.MatchString(c.Session):
			return 0, eventlog.Invalid("session is local_<id>, or a Codex session's lowercase UUID")
		case c.Harness == "claude" && !strings.HasPrefix(c.Session, "local_"):
			return 0, eventlog.Invalid("%s: a claude session is local_<id>", c.Session)
		case !notedTurnRE.MatchString(c.Turn):
			return 0, eventlog.Invalid("%s: turn is an id (letters, digits, _ -, at most 80)", c.Session)
		case c.Said < 0 || c.Unwritten < 0 || c.Unwritten > c.Said:
			return 0, eventlog.Invalid("%s/%s: said is at least 0 and unwritten is 0 to said", c.Session, c.Turn)
		case !notedLexiconRE.MatchString(c.Lexicon):
			return 0, eventlog.Invalid("%s/%s: lexicon is the word list's version, v<n>", c.Session, c.Turn)
		case !memoryHarnessRE.MatchString(c.Harness):
			return 0, eventlog.Invalid("harness is a harness name, such as claude or codex")
		case c.At.After(now.Add(5 * time.Minute)):
			return 0, eventlog.Invalid("%s/%s: at is not in the future", c.Session, c.Turn)
		}
		if c.At.IsZero() {
			counts[i].At = now
		}
	}
	added := 0
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, true); err != nil {
			return err
		}
		for _, c := range counts {
			have, err := eventlog.HasBody(ctx, tx, "memory_noted_counted", "", map[string]any{"session": c.Session, "turn": c.Turn})
			if err != nil {
				return err
			}
			if have {
				continue
			}
			body := map[string]any{"session": c.Session, "turn": c.Turn, "said": c.Said, "unwritten": c.Unwritten,
				"lexicon": c.Lexicon, "harness": c.Harness, "at": c.At.UTC().Format(time.RFC3339)}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: NotedStream(c.Session), Type: "memory_noted_counted", Actor: w.Actor, Body: body}); err != nil {
				return err
			}
			added++
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return added, nil
}

// NotedWeek is one Chicago week's sums, the week named by its Monday.
type NotedWeek struct {
	Week      string `json:"week"`
	Turns     int    `json:"turns"`
	Said      int    `json:"said"`
	Unwritten int    `json:"unwritten"`
}

// NotedReadings are the s2 sums: by week, oldest first, and how many of
// those weeks left nothing unwritten.
type NotedReadings struct {
	Weeks     []NotedWeek `json:"weeks"`
	ZeroWeeks int         `json:"zero_weeks"`
	Said      int         `json:"said"`
	Unwritten int         `json:"unwritten"`
}

var chicago = func() *time.Location {
	if l, err := time.LoadLocation("America/Chicago"); err == nil {
		return l
	}
	return time.FixedZone("CST", -6*3600)
}()

// weekOf is the Monday (Chicago) of the week t falls in.
func weekOf(t time.Time) string {
	d := t.In(chicago)
	back := (int(d.Weekday()) + 6) % 7
	return d.AddDate(0, 0, -back).Format("2006-01-02")
}

// sumNoted sums turn records by week.
func sumNoted(rows []eventlog.Row) NotedReadings {
	by := map[string]*NotedWeek{}
	out := NotedReadings{Weeks: []NotedWeek{}}
	for _, r := range rows {
		n := func(k string) int { v, _ := strconv.Atoi(fmt.Sprint(r.Body[k])); return v }
		at := r.At
		if s, _ := r.Body["at"].(string); s != "" {
			if t, err := time.Parse(time.RFC3339, s); err == nil {
				at = t
			}
		}
		k := weekOf(at)
		w := by[k]
		if w == nil {
			w = &NotedWeek{Week: k}
			by[k] = w
		}
		w.Turns++
		w.Said += n("said")
		w.Unwritten += n("unwritten")
	}
	for _, w := range by {
		out.Weeks = append(out.Weeks, *w)
		out.Said += w.Said
		out.Unwritten += w.Unwritten
		if w.Unwritten == 0 {
			out.ZeroWeeks++
		}
	}
	sort.Slice(out.Weeks, func(i, j int) bool { return out.Weeks[i].Week < out.Weeks[j].Week })
	return out
}
