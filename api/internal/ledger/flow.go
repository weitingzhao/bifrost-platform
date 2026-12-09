package ledger

import (
	"regexp"
	"slices"
	"strings"
	"time"
)

// Flow is where an open item stands at the time of the read, from the
// records: its commits, its wait, how far its commits got, and the task
// letters to or from the line's thread that name its Work id. It is served
// on a line's page (GET /ledger/lines/{line}) for each open item and left
// out while the item's state is not read (State.Unread).
type Flow struct {
	// Kind is doing (a commit of the item, or its task letter read or
	// delivered, within flowDoing), waiting (on what it names, on a task
	// letter to be delivered or judged, or its commits on a release), idle
	// (started, neither) or not_started (nothing measured yet).
	Kind string `json:"kind"`
	What string `json:"what"`
	// Who is whose the newest sign was when doing or idle, and the line or
	// thread waited on when waiting on one.
	Who string `json:"who,omitempty"`
	// At is the newest sign's time, or when the wait began; nil when no
	// record gives it.
	At *time.Time `json:"at,omitempty"`
	// Held is what keeps an item from moving: line (it waits on another
	// line, Who), nobody (it names a Work id and neither moves nor waits),
	// unmeasured (it names no Work id, so no commit can say it moved). ""
	// when it moves, or waits on something else.
	Held string `json:"held,omitempty"`
	// Push is why an item not delivered wants someone today, the first that
	// holds: cycle (its wait closes a cycle), unowned (it waits on words
	// alone), idle, past (past its until), due (until within a day), stuck
	// (a commit waiting for main or a release over a day). PushAt is the
	// until, or when the stuck commit was made.
	Push   string     `json:"push,omitempty"`
	PushAt *time.Time `json:"push_at,omitempty"`
}

const (
	FlowDoing      = "doing"
	FlowWaiting    = "waiting"
	FlowIdle       = "idle"
	FlowNotStarted = "not_started"

	HeldLine       = "line"
	HeldNobody     = "nobody"
	HeldUnmeasured = "unmeasured"
)

// flowDoing is how recent a commit reads as someone doing the item: agents
// commit in bursts. flowDay is the push list's day.
const (
	flowDoing = 30 * time.Minute
	flowDay   = 24 * time.Hour
)

// seatWord is a word that may be a line's id; only one the ledger holds
// counts.
var seatWord = regexp.MustCompile(`[0-9]+-[a-z0-9][a-z0-9-]*`)

// setFlows gives each open item of d its Flow.
func setFlows(d *LineDetail, latest map[string]Version, s Structure, tasks []TaskLetter, now time.Time) {
	known := map[string]bool{}
	for _, v := range latest {
		known[v.Line] = true
	}
	for i := range d.Items {
		iv := &d.Items[i]
		if iv.Kind != KindItem || iv.Unread {
			continue
		}
		f := flowOf(*iv, d.ID, known, tasks, now)
		switch {
		case iv.Delivery != nil && iv.Delivery.Delivered:
		case slices.ContainsFunc(s.WaitCycles, func(c []string) bool { return slices.Contains(c, iv.ID) }):
			f.Push = "cycle"
		case slices.Contains(s.WaitsUnowned.IDs, iv.ID):
			f.Push = "unowned"
		case f.Kind == FlowIdle:
			f.Push = "idle"
		case iv.Until != nil && iv.Until.Before(now):
			f.Push, f.PushAt = "past", iv.Until
		case iv.Until != nil && iv.Until.Sub(now) <= flowDay:
			f.Push, f.PushAt = "due", iv.Until
		default:
			if at := oldestNotLive(iv.mine); !at.IsZero() && now.Sub(at) > flowDay {
				f.Push, f.PushAt = "stuck", &at
			}
		}
		iv.Flow = &f
	}
}

func flowOf(iv ItemView, line string, known map[string]bool, tasks []TaskLetter, now time.Time) Flow {
	f := Flow{Kind: FlowIdle}
	if len(iv.mine) > 0 { // newest first
		c := iv.mine[0]
		at := c.At.UTC()
		f.At, f.Who, f.What = &at, c.Session, "commit "+c.Repo+"@"+c.SHA
		if c.Subject != "" {
			f.What += ": " + c.Subject
		}
	}
	// The newest letters of the item's Work ids: one delivered and not
	// judged, and one someone else is to deliver.
	var judge, out *TaskLetter
	for i, t := range tasks {
		if !slices.Contains(iv.Work, t.Work) {
			continue
		}
		for _, x := range []struct {
			at   *time.Time
			what string
		}{{t.ReadAt, "task letter read"}, {t.DeliveredAt, "task letter delivered"}} {
			if x.at != nil && (f.At == nil || x.at.After(*f.At)) {
				at := x.at.UTC()
				f.At, f.Who, f.What = &at, strings.TrimPrefix(t.To, "thread:"), x.what+" ("+t.ID+")"
			}
		}
		if t.DeliveredAt != nil && !t.Judged && (judge == nil || t.DeliveredAt.After(*judge.DeliveredAt)) {
			judge = &tasks[i]
		}
		if t.Open && !t.Own && (out == nil || t.At.After(out.At)) {
			out = &tasks[i]
		}
	}
	waits := ""
	switch {
	case f.At != nil && now.Sub(*f.At) <= flowDoing:
		f.Kind = FlowDoing
	case iv.Status == StateBoundary:
		waits = iv.WaitingOn
		f = Flow{Kind: FlowWaiting}
		if w := iv.Wait; w != nil {
			if waits == "" {
				waits = w.What
			}
			since := w.Since.UTC()
			f.At = &since
		} else if waits == "" && iv.Request != "" {
			waits = iv.Request
		}
		f.What = "waits on " + waits
		f.Who = otherLine(iv, waits, line, known)
	case judge != nil:
		at := judge.DeliveredAt.UTC()
		f = Flow{Kind: FlowWaiting, What: "waits on acceptance of " + judge.ID, Who: strings.TrimPrefix(judge.From, "thread:"), At: &at}
	case out != nil:
		at := out.At.UTC()
		f = Flow{Kind: FlowWaiting, What: "waits on delivery of " + out.ID, Who: strings.TrimPrefix(out.To, "thread:"), At: &at}
	case iv.Status == StateUnknown && iv.Progress == nil:
		f.Kind = FlowNotStarted
		if f.What == "" {
			f.What = iv.Reason
		}
	case notLive(iv.Delivery) != "":
		f = Flow{Kind: FlowWaiting, What: "waits on landing or release: " + notLive(iv.Delivery)}
		if at := oldestNotLive(iv.mine); !at.IsZero() {
			f.At = &at
		}
	case f.What == "":
		f.What = iv.Reason
	}
	switch {
	case f.Kind == FlowWaiting && known[f.Who]:
		f.Held = HeldLine
	case f.Kind == FlowDoing:
	case len(iv.Work) == 0:
		f.Held = HeldUnmeasured
	case f.Kind != FlowWaiting:
		f.Held = HeldNobody
	}
	return f
}

// otherLine is the first line of the ledger other than line that the wait
// names: the items and seats of wait.on, else a word of the wait; "" when
// none.
func otherLine(iv ItemView, waits, line string, known map[string]bool) string {
	var words []string
	if iv.Wait != nil {
		for _, o := range iv.Wait.On {
			id, _, _ := strings.Cut(strings.TrimPrefix(o, "roster:"), "/")
			words = append(words, id)
		}
	}
	for _, w := range append(words, seatWord.FindAllString(waits, -1)...) {
		if w != line && known[w] {
			return w
		}
	}
	return ""
}

// notLive says how far a delivery's commits that wait got, "" when none is
// known to wait.
func notLive(d *Delivery) string {
	if d == nil || d.Delivered || d.Stages == nil || d.Stages.NotOnMain+d.Stages.OnMain+d.Stages.OnSTG == 0 {
		return ""
	}
	return d.Stages.words()
}

// oldestNotLive is when the oldest of the commits known to wait for main or
// a release was made; zero when none waits.
func oldestNotLive(mine []Commit) time.Time {
	var at time.Time
	for _, c := range mine {
		if !liveAt(c).IsZero() || c.Landed && c.ReachUnknown || !c.Landed && c.MainUnread {
			continue
		}
		if at.IsZero() || c.At.Before(at) {
			at = c.At.UTC()
		}
	}
	return at
}
