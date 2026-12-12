package coordapi

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

type messageBody struct {
	To   string `json:"to"`
	Kind string `json:"kind"`
	Body string `json:"body"`
	// Matter is the domain the letter's matter belongs to, as the sender
	// says (a domain id or unknown; optional): coord.SendMessage.
	Matter string `json:"matter"`
}

// HandleSendMessage records a message from the caller (as for proposals: the
// Owner, a seat, or the thread its session header names) to another actor.
func (rt Routes) HandleSendMessage(w http.ResponseWriter, r *http.Request) {
	var b messageBody
	if !rt.Host.Decode(w, r, &b) {
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	if coord.Fans(b.To) {
		rt.sendFanned(w, r, who, b)
		return
	}
	to := b.To
	ro := rt.roster()
	if strings.HasPrefix(to, coord.RosterPrefix) {
		if to, err = ro.ResolveAddress(b.To); err != nil {
			rt.Host.Fail(w, err)
			return
		}
	}
	// A thread a seat moved away from, or an ask to a script mailbox, goes on
	// (coord.Roster.Forward).
	to, forwardedFrom := ro.Forward(to, b.Kind)
	id, err := coord.SendMessage(r.Context(), rt.Host.DB(), who, to, b.Kind, []byte(b.Body), b.Matter)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	out := map[string]any{"message_id": id, "from": who.Actor, "to": to}
	if to != b.To {
		out["resolved_from"] = b.To
	}
	if forwardedFrom != "" {
		out["forwarded_from"] = forwardedFrom
		out["forward_note"] = forwardedFrom + " sits no seat now; the letter went to " + to + ", which sits its seat (the roster's history)"
		if ro.DeskOwners[forwardedFrom] != "" {
			out["forward_note"] = forwardedFrom + " is a script mailbox that answers no ask; the ask went to " + to + ", the seat it works for"
		}
	}
	// The letter is sent; a failed count only leaves the receiver's state out.
	if coord.Leaks([]byte(b.Body)) {
		out["secret_note"] = "this letter looks like it holds a secret (a key, token or password); Ops shows letters masked, but the stored text keeps it: do not write secrets into letters"
	}
	if coord.ReadsMail(to) {
		if rm, err := coord.ReadRecipientMail(r.Context(), rt.Host.DB(), to, id, time.Now()); err == nil {
			out["recipient"] = rm
		}
	}
	rt.Host.JSON(w, http.StatusOK, out)
}

// sendFanned sends one letter to each actor team:<seat> or up resolves to
// (coord.Roster.Recipients), in order, an envelope marked via the address
// (coord.WithVia); it stops at the first that is refused and answers what
// was sent before it.
func (rt Routes) sendFanned(w http.ResponseWriter, r *http.Request, who actor.Writer, b messageBody) {
	ro := coord.Roster{}
	if rt.Roster != nil {
		ro = rt.Roster()
	}
	to, err := ro.Recipients(b.To, who.Actor)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	ids := []string{}
	body := coord.WithVia([]byte(b.Body), b.To)
	for _, one := range to {
		id, err := coord.SendMessage(r.Context(), rt.Host.DB(), who, one, b.Kind, body, b.Matter)
		if err != nil {
			if len(ids) == 0 {
				rt.Host.Fail(w, err)
				return
			}
			rt.Host.JSON(w, http.StatusOK, map[string]any{"message_ids": ids, "from": who.Actor, "to": to[:len(ids)], "resolved_from": b.To,
				"not_sent": to[len(ids):], "error": err.Error()})
			return
		}
		ids = append(ids, id)
	}
	out := map[string]any{"message_ids": ids, "from": who.Actor, "to": to, "resolved_from": b.To}
	if len(ids) == 1 {
		out["message_id"] = ids[0]
	}
	if coord.Leaks([]byte(b.Body)) {
		out["secret_note"] = "this letter looks like it holds a secret (a key, token or password); Ops shows letters masked, but the stored text keeps it: do not write secrets into letters"
	}
	rt.Host.JSON(w, http.StatusOK, out)
}

// mailReconcile is how often a waiting reader re-reads its inbox without being
// woken: the wake is a hint from the bus (MailWake), the inbox is the record,
// and this covers a wake that did not come.
const mailReconcile = 5 * time.Second

// HandleReadMessages is the caller's unread messages, oldest first (GET /messages):
// wait= 0 to 25 seconds holds the request until one arrives, woken by the bus
// (seat.mail.arrived through MailWake), limit= 1 to 100. A thread reads only
// with the token its session is held to (coord.Unread, TD-370).
func (rt Routes) HandleReadMessages(w http.ResponseWriter, r *http.Request) {
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	q := r.URL.Query()
	wait, limit := 0, 100
	if s := q.Get("wait"); s != "" {
		if wait, err = strconv.Atoi(s); err != nil || wait < 0 || wait > 25 {
			rt.Host.Error(w, http.StatusBadRequest, "bad_request", "wait is 0 to 25 seconds")
			return
		}
	}
	if s := q.Get("limit"); s != "" {
		if limit, err = strconv.Atoi(s); err != nil || limit < 1 || limit > 100 {
			rt.Host.Error(w, http.StatusBadRequest, "bad_request", "limit is 1 to 100")
			return
		}
	}
	// The unread letters of the threads whose seats the reader sits now are
	// the reader's too (coord.Successors).
	also := rt.roster().Successors.Predecessors(who.Actor)
	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(wait)*time.Second)
	defer cancel()
	poll := rt.Host.ClaimPoll()
	if poll <= 0 {
		poll = mailReconcile
	}
	// Listen before the first read: mail landing between a read and the wait
	// still wakes this request.
	var woken <-chan struct{}
	if wait > 0 && rt.Host.MailWake() != nil {
		var stop func()
		woken, stop = rt.Host.MailWake()(who.Actor)
		defer stop()
	}
	for {
		qctx := r.Context()
		if wait > 0 {
			qctx = ctx
		}
		ms, err := coord.Unread(qctx, rt.Host.DB(), who, limit, also...)
		switch {
		case err != nil && r.Context().Err() != nil:
			return // the client went away
		case err != nil && wait > 0 && ctx.Err() != nil:
			ms = nil // the wait is over (review 264 B5)
		case err != nil:
			rt.Host.Fail(w, err)
			return
		}
		if ctx.Err() != nil && wait > 0 {
			if ms == nil {
				ms = []coord.Message{}
			}
			rt.Host.JSON(w, http.StatusOK, map[string]any{"actor": who.Actor, "messages": ms})
			return
		}
		if len(ms) > 0 || wait == 0 {
			if ms == nil {
				ms = []coord.Message{}
			}
			rt.Host.JSON(w, http.StatusOK, map[string]any{"actor": who.Actor, "messages": ms})
			return
		}
		select {
		case <-ctx.Done():
			rt.Host.JSON(w, http.StatusOK, map[string]any{"actor": who.Actor, "messages": []coord.Message{}})
			return
		case <-woken:
		case <-time.After(poll):
		}
	}
}

// wall: coord.letters-read law: LAW-5 四 reviewed: 2026-12-02 guards: an agent thread reading every letter between agents, which would undo coord.thread-read revoke: when a thread's identity is bound to its token for reads too basis: wall_blocks
// HandleLetters is the letters between agents for the Ops page (GET
// /letters?since=&with=&kind=&limit=): the Console's viewer token, the Owner and
// seats read it; an agent thread does not, as for a conversation
// (coord.thread-read). Texts are masked (coord.ReadAllLetters).
func (rt Routes) HandleLetters(w http.ResponseWriter, r *http.Request) {
	if actuation.PrincipalFromContext(r.Context()).Role != actuation.RoleViewer {
		who, err := rt.Host.Writer(r)
		if err != nil || (who.Actor != "owner" && !strings.HasPrefix(who.Actor, "seat:")) {
			wallrefusal.Mark(r.Context(), "coord.letters-read")
			rt.Host.Error(w, http.StatusForbidden, "forbidden", "the letters are read on Ops by the Console, the Owner or a seat, not by an agent thread")
			return
		}
	}
	q := r.URL.Query()
	f := coord.LetterFilter{Actor: q.Get("with"), Kind: q.Get("kind"), Unanswered: q.Get("unanswered") == "1", About: q.Get("about")}
	if s := q.Get("since"); s != "" {
		t, err := time.Parse(time.RFC3339, s)
		if err != nil {
			rt.Host.Error(w, http.StatusBadRequest, "bad_request", "since is an RFC 3339 time")
			return
		}
		f.Since = t
	}
	if s := q.Get("limit"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > 500 {
			rt.Host.Error(w, http.StatusBadRequest, "bad_request", "limit is 1 to 500")
			return
		}
		f.Limit = n
	}
	now := time.Now()
	letters, err := coord.ReadAllLetters(r.Context(), rt.Host.DB(), f, now)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	if letters == nil {
		letters = []coord.Letter{}
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"letters": letters, "read_at": now.UTC().Format(time.RFC3339),
		"note": "texts and summaries are masked for secrets (notice.Redact); account contents have no fixed shape and are not caught. unanswered=1 keeps the asks (kind ask) no letter came back for from their receiver to their sender, filtered before limit; about=<id> keeps letters whose about names the id. waited_seconds is for asks (kind ask, or type ask or decide): to answered_at, or, unanswered, to this answer's read_at, not to the letter's read_at"})
}

// HandleLetterAsks is how a seat answers the asks sent to it (GET
// /letters/asks?to=roster:<seat>|thread:<session>&since=): counts and waits
// only, no text, so any reader reads it, an agent thread too (letter
// m_01M949KW2N: the station page's asks and reply time). since defaults to
// a week back, the most it may be.
func (rt Routes) HandleLetterAsks(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	to := strings.TrimSpace(q.Get("to"))
	if to == "" || (!strings.HasPrefix(to, coord.RosterPrefix) && actor.KindOf(to) == "") {
		rt.Host.Error(w, http.StatusBadRequest, "bad_request", "to is roster:<seat id or name> or an actor (thread:<session>)")
		return
	}
	now := time.Now()
	since := now.Add(-coord.LetterWindow)
	if s := q.Get("since"); s != "" {
		t, err := time.Parse(time.RFC3339, s)
		if err != nil {
			rt.Host.Error(w, http.StatusBadRequest, "bad_request", "since is an RFC 3339 time")
			return
		}
		since = t
	}
	ro := rt.roster()
	threads, err := ro.ThreadsOf(to)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	out, err := coord.ReadAsksTo(r.Context(), rt.Host.DB(), to, threads, since, now, ro.LineOf)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"asks": out, "read_at": now.UTC().Format(time.RFC3339),
		"note": "asks are letters of kind ask (a typed ask or decide) or help to any of the seat's threads, its earlier threads included, from outside them; answered means a later letter of any kind came back from one of those threads to the sender; reply_median_seconds is over the answered ones only, open_oldest_seconds is the oldest unanswered at read_at; by_from counts the asks by the sender's line (the roster domain of its thread, or of the seat it sat before; owner; unknown when the roster seats it nowhere) and sums to asked"})
}

// HandleMailboxes is the mail backlog of every mailbox (GET /mailboxes):
// counts and times only, no letter text, so any reader reads it (task
// m_01M99YTPXRASCJFYA33YVAZWAH: the Bus block's totals and the mail off the
// roster, which the workforce read does not cover).
func (rt Routes) HandleMailboxes(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	out, err := coord.ReadMailboxes(r.Context(), rt.Host.DB(), rt.roster(), time.Now())
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"read_at": now.UTC().Format(time.RFC3339),
		"totals": out.Totals, "boxes": out.Boxes, "off_roster": out.OffRoster,
		"note": "unread = letters not acknowledged, every mailbox but the status board's (controller); totals cover every mailbox, off the roster too; boxes are the roster's (a seated thread, the Owner, a seat: mailbox) with unread mail, a thread a seat moved away from counted to the thread sitting it now; seat is the first seat the thread sits; last_read_at is the latest acknowledgement; off_roster sums the mailboxes the roster seats nowhere"})
}

// wall: coord.thread-read law: LAW-5 四 reviewed: 2026-12-02 guards: a thread, whose identity is a session header no token binds, reading another actor's conversation by naming it revoke: when a thread's identity is bound to its token for reads too basis: wall_blocks
// HandleThreadMessages is the caller's conversation with another actor, both
// directions, read or not (GET /messages/thread?with=…&limit=1..100), for the
// Console's chief of staff page.
func (rt Routes) HandleThreadMessages(w http.ResponseWriter, r *http.Request) {
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	// A thread's identity is the session header it sends, which no token
	// binds: a conversation, read or not, is the Owner's or a seat's to read
	// (review 269 B5).
	if who.Actor != "owner" && !strings.HasPrefix(who.Actor, "seat:") {
		wallrefusal.Mark(r.Context(), "coord.thread-read")
		rt.Host.Error(w, http.StatusForbidden, "forbidden", "a conversation is read by the Owner or a seat")
		return
	}
	q := r.URL.Query()
	limit := 50
	if s := q.Get("limit"); s != "" {
		if limit, err = strconv.Atoi(s); err != nil || limit < 1 || limit > 100 {
			rt.Host.Error(w, http.StatusBadRequest, "bad_request", "limit is 1 to 100")
			return
		}
	}
	ms, err := coord.Thread(r.Context(), rt.Host.DB(), who.Actor, q.Get("with"), limit)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	if ms == nil {
		ms = []coord.Message{}
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"actor": who.Actor, "with": q.Get("with"), "messages": ms})
}

type ackBody struct {
	MessageIDs []string `json:"message_ids"`
	// OlderThanDays, in place of ids, acknowledges the caller's unread
	// letters older than that many days (coord.ArchiveOlder).
	OlderThanDays int `json:"older_than_days"`
}

// HandleAckMessages acknowledges the caller's own messages (POST /messages/ack).
func (rt Routes) HandleAckMessages(w http.ResponseWriter, r *http.Request) {
	var b ackBody
	if !rt.Host.Decode(w, r, &b) {
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	var done []string
	also := rt.roster().Successors.Predecessors(who.Actor)
	switch {
	case b.OlderThanDays != 0 && len(b.MessageIDs) > 0:
		rt.Host.Error(w, http.StatusBadRequest, "bad_request", "message_ids or older_than_days, not both")
		return
	case b.OlderThanDays != 0:
		done, err = coord.ArchiveOlder(r.Context(), rt.Host.DB(), who, b.OlderThanDays, time.Now(), also...)
	default:
		done, err = coord.AckMessages(r.Context(), rt.Host.DB(), who, b.MessageIDs, also...)
	}
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	if done == nil {
		done = []string{}
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"actor": who.Actor, "acknowledged": done})
}
