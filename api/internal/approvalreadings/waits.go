package approvalreadings

import (
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
	"github.com/weitingzhao/bifrost-platform/api/internal/questions"
)

// GET /api/v1/readings/waits is every thing the system is waiting on now,
// with the four things LAW-6 八 asks each to carry (#797, 2026-11-30): what
// it waits for, since when, until when at most, and whom to call when that
// passes. s16 reads two numbers from it: the share of waits with all four,
// and the waits past their end that no bell has rung for.
//
// The sources are the approval cards still pending, the questions to the
// Owner still open (both carry the four in their records), and each seat's
// latest status that says it waits: its wait in four parts when it gives one,
// else its waiting_on text alone, which counts as the four missing.

// Wait is one thing waited on.
type Wait struct {
	Source     string `json:"source"` // approval, question or seat
	Ref        string `json:"ref"`    // #n of the card or the question
	WaitingFor string `json:"waiting_for"`
	Waiter     string `json:"waiter,omitempty"` // who waits: the requester
	Since      string `json:"since,omitempty"`
	MaxUntil   string `json:"max_until,omitempty"`
	EscalateTo string `json:"escalate_to,omitempty"`
	// The seats Waiter and EscalateTo sit, when they are threads the roster
	// seats: a person reads a seat, not a thread id.
	WaiterSeat   string `json:"waiter_seat,omitempty"`
	EscalateSeat string `json:"escalate_seat,omitempty"`
	// Complete says the four are there.
	Complete bool `json:"complete"`
	// Overdue says max_until has passed.
	Overdue bool `json:"overdue"`
}

// Waits is the reading.
type Waits struct {
	AsOf  string `json:"as_of"`
	Waits []Wait `json:"waits"`
	// CompleteRatio is the share of waits with all four; null with no wait.
	CompleteRatio *float64 `json:"complete_ratio"`
	// OverdueNotRung counts the waits past max_until with no bell. No bell
	// rings yet, so it is every overdue wait.
	OverdueNotRung int `json:"overdue_not_rung"`
}

func stamp(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

// SeatWait is a seat's latest status as far as it waits, in plain data (the
// assembly converts the coordination desk's seat status into it).
type SeatWait struct {
	Seat      string
	WaitingOn string
	// HasWait says the status gave its wait in four parts (checked by the
	// coordination desk when it read the status).
	HasWait    bool
	What       string
	Since      time.Time
	MaxMinutes int
	EscalateTo string
}

// ComputeWaits reads the waits out of the records at now.
func ComputeWaits(cards []approvals.Approval, qs []questions.Question, seats []SeatWait, now time.Time) Waits {
	out := Waits{AsOf: stamp(now), Waits: []Wait{}}
	add := func(w Wait, since, until time.Time) {
		w.Since, w.MaxUntil = stamp(since), stamp(until)
		w.Complete = w.WaitingFor != "" && w.Since != "" && w.MaxUntil != "" && w.EscalateTo != ""
		w.Overdue = !until.IsZero() && now.After(until)
		out.Waits = append(out.Waits, w)
	}
	for _, a := range cards {
		if a.Status != approvals.StatusPending || a.Drill {
			continue
		}
		add(Wait{Source: "approval", Ref: fmt.Sprintf("#%d", a.Number), Waiter: a.Requester,
			WaitingFor: "a decision on card action " + a.Action, EscalateTo: "owner"}, a.CreatedAt, a.ExpiresAt)
	}
	for _, q := range qs {
		if q.Status != questions.StatusOpen {
			continue
		}
		add(Wait{Source: "question", Ref: fmt.Sprintf("q#%d", q.Number), Waiter: q.Requester,
			WaitingFor: "an answer to question: " + q.Title, EscalateTo: "owner"}, q.CreatedAt, q.ExpiresAt)
	}
	for _, s := range seats {
		if !s.HasWait && saysNoWait(s.WaitingOn) {
			continue
		}
		if !s.HasWait {
			add(Wait{Source: "seat", Ref: s.Seat, Waiter: s.Seat, WaitingFor: s.WaitingOn}, time.Time{}, time.Time{})
			continue
		}
		add(Wait{Source: "seat", Ref: s.Seat, Waiter: s.Seat, WaitingFor: s.What, EscalateTo: s.EscalateTo},
			s.Since, s.Since.Add(time.Duration(s.MaxMinutes)*time.Minute))
	}
	sort.SliceStable(out.Waits, func(i, j int) bool { return out.Waits[i].Since < out.Waits[j].Since })
	complete := 0
	for _, w := range out.Waits {
		if w.Complete {
			complete++
		}
		if w.Overdue {
			out.OverdueNotRung++
		}
	}
	if n := len(out.Waits); n > 0 {
		r := float64(complete) / float64(n)
		out.CompleteRatio = &r
	}
	return out
}

// WaitsRoute answers GET /readings/waits. A source that is nil is left out
// (a platform that keeps no questions has none to wait on).
type WaitsRoute struct {
	Approvals func() ([]approvals.Approval, error)
	Questions func() ([]questions.Question, error)
	Seats     func() ([]SeatWait, error)
	// SeatOf is the seat a thread's session sits by the roster, "" for none.
	SeatOf func(session string) string
	Now    func() time.Time
}

func (rt WaitsRoute) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	var cards []approvals.Approval
	var qs []questions.Question
	var err error
	if rt.Approvals != nil {
		if cards, err = rt.Approvals(); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "approval records unreadable: " + err.Error()})
			return
		}
	}
	if rt.Questions != nil {
		if qs, err = rt.Questions(); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "question records unreadable: " + err.Error()})
			return
		}
	}
	var seats []SeatWait
	if rt.Seats != nil {
		if seats, err = rt.Seats(); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "seat statuses unreadable: " + err.Error()})
			return
		}
	}
	now := time.Now()
	if rt.Now != nil {
		now = rt.Now()
	}
	out := ComputeWaits(cards, qs, seats, now)
	if rt.SeatOf != nil {
		for i := range out.Waits {
			x := &out.Waits[i]
			// A card's requester may be written without the thread: prefix.
			x.WaiterSeat = rt.SeatOf(strings.TrimPrefix(x.Waiter, "thread:"))
			x.EscalateSeat = rt.SeatOf(strings.TrimPrefix(x.EscalateTo, "thread:"))
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// noWaitWords are what a seat writes in waiting_on to say it waits on nothing.
var noWaitWords = map[string]bool{"": true, "none": true, "nothing": true, "n/a": true, "na": true, "-": true, "无": true, "没有": true, "无等待": true, "不等": true}

// saysNoWait is whether a waiting_on text says the seat waits on nothing.
func saysNoWait(text string) bool {
	return noWaitWords[strings.ToLower(strings.Trim(strings.TrimSpace(text), ".。"))]
}
