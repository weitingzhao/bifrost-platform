package catalog

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"
)

// A session that stamps commits but sits no seat and is no placed side
// session is still someone working: the workforce read names it in
// unlisted with why it is no member, so a page that meets its id in a
// commit trailer can say who it is and whether it is awake instead of
// guessing (10-cockpit, 2026-12-05).

// Why a committing session is no member of the read.
const (
	// UnlistedPastThread: a seat sat it before the thread that sits it now
	// (the roster's history); Seat names the seat.
	UnlistedPastThread = "past_thread"
	// UnlistedEndedSeat: the roster's row for it is ended; Seat names it.
	UnlistedEndedSeat = "ended_seat"
	// UnlistedSideUnplaced: a side session whose opener reaches no seat;
	// OpenedBy names the opener.
	UnlistedSideUnplaced = "side_unplaced"
	// UnlistedNotOnRoster: the roster, its history and the side sessions
	// heard say nothing of it (a Codex run, a session nobody registered).
	UnlistedNotOnRoster = "not_on_roster"
)

// UnlistedSession is a session that committed in the lineage's window and is
// no member here.
type UnlistedSession struct {
	// Session is the bare session as the commit trailer writes it.
	Session    string    `json:"session"`
	Thread     string    `json:"thread"`
	LastCommit time.Time `json:"last_commit"`
	// Reason is past_thread, ended_seat, side_unplaced or not_on_roster.
	Reason string `json:"reason"`
	// Seat is the seat it sat (past_thread, ended_seat), or for
	// side_unplaced the seat whose past thread opened it, when one did;
	// OpenedBy the thread that opened it (side_unplaced).
	Seat        string       `json:"seat,omitempty"`
	OpenedBy    string       `json:"opened_by,omitempty"`
	ThreadTitle string       `json:"thread_title,omitempty"`
	Sessions    []SessionRef `json:"sessions,omitempty"`
	Awake       Awake        `json:"awake"`
}

// unlistedCommitters are the lent committers no member names, sorted by
// session, each with its reason; Awake, titles and sessions are filled by
// the caller from the same signs as the members'.
func (s *Scanner) unlistedCommitters(ctx context.Context, in WorkforceInputs, doc SeatsDoc, sides []side, unplaced map[string]string, out *Workforce) []UnlistedSession {
	if in.Committers == nil {
		out.Notes = append(out.Notes, "the committers are not lent: sessions that commit but are no member are not listed")
		return nil
	}
	last, err, late := within(ctx, s.inputWait(), in.Committers)
	switch {
	case late:
		out.Notes = append(out.Notes, fmt.Sprintf("the committers were not read within %s: unlisted is empty until the next rebuild", s.inputWait()))
		out.partial = true
		return nil
	case err != nil:
		out.Notes = append(out.Notes, "the committers were not read: unlisted is empty: "+err.Error())
		out.partial = true
		return nil
	}
	bare := func(t string) string { return strings.TrimPrefix(t, "thread:") }
	member := map[string]bool{}
	ended := map[string]string{}
	for _, st := range doc.Seats {
		if st.Thread == "" {
			continue
		}
		if st.Ended == "" {
			member[bare(st.Thread)] = true
		} else {
			ended[bare(st.Thread)] = st.Seat
		}
	}
	for _, sd := range sides {
		member[sd.m.Seat] = true
	}
	pastOf := map[string]string{}
	if in.Past != nil {
		past := in.Past(doc)
		for _, st := range doc.Seats {
			if st.Ended != "" || st.Thread == "" || st.Via == "liaison" {
				continue
			}
			for _, p := range past(st.Thread) {
				pastOf[bare(p)] = st.Seat
			}
		}
	}
	var got []UnlistedSession
	for session, at := range last {
		session = bare(session)
		if session == "" || member[session] {
			continue
		}
		u := UnlistedSession{Session: session, Thread: mailThread(session), LastCommit: at.UTC(), Reason: UnlistedNotOnRoster}
		if seat, ok := pastOf[session]; ok {
			u.Reason, u.Seat = UnlistedPastThread, seat
		} else if seat, ok := ended[session]; ok {
			u.Reason, u.Seat = UnlistedEndedSeat, seat
		} else if by, ok := unplaced[session]; ok {
			u.Reason, u.OpenedBy = UnlistedSideUnplaced, by
			// An opener that is a seat's past thread names that seat: the
			// side session was opened before its seat changed session.
			u.Seat = pastOf[bare(by)]
		}
		got = append(got, u)
	}
	sort.Slice(got, func(i, j int) bool { return got[i].Session < got[j].Session })
	out.Notes = append(out.Notes, fmt.Sprintf("unlisted: %d sessions committed in the lineage's window and are no member (reason past_thread, ended_seat, side_unplaced or not_on_roster)", len(got)))
	return got
}
