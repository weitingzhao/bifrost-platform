package evalreadings

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
)

// EdgeDefinitionVersion is the domain_edge_* readings' version.
const EdgeDefinitionVersion = "2"

// letterRow is one letter between seats; Replied is, for an ask, the first
// letter its recipient sent back to its sender after it (nil: none before the
// read's end). Type is the envelope's type and WorkOrder its work-order mark,
// as message_posted keeps them ("" and false for a letter without them).
type letterRow struct {
	ID, From, To, Kind, Type string
	WorkOrder                bool
	At                       time.Time
	Replied                  *time.Time
}

// readLetters reads the letters sent in [from, to), none to the status board
// (the board's own notices are read, and counted apart), with each ask's
// first reply (the asks' judgement, readAsks) and its message id: the
// letter's message_posted event, read through the event log, carries the
// envelope's type and work-order mark (withTypes).
func readLetters(ctx context.Context, tx pgx.Tx, from, to time.Time) ([]letterRow, error) {
	all, err := windowLetters(ctx, tx, from, to)
	if err != nil {
		return nil, err
	}
	out := make([]letterRow, 0, len(all))
	for _, l := range all {
		if l.To != coord.StatusBoard {
			out = append(out, l)
		}
	}
	return out, nil
}

// windowLetters reads every letter sent in [from, to) in one range read and
// sets each ask's Replied to the first letter from its recipient back to its
// sender after it (and before to). agentrt.message has no index for a reply
// lookup, and the per-ask subquery this replaced scanned the table once per
// ask (STG series=day ran out of time on it). A reply to an ask sent in the
// window is itself in the window, so the window's letters are enough.
func windowLetters(ctx context.Context, tx pgx.Tx, from, to time.Time) ([]letterRow, error) {
	rows, err := tx.Query(ctx, `SELECT message_id, from_actor_id, to_actor_id, message_kind, created_at
	  FROM agentrt.message WHERE created_at >= $1 AND created_at < $2`, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []letterRow
	for rows.Next() {
		var l letterRow
		if err := rows.Scan(&l.ID, &l.From, &l.To, &l.Kind, &l.At); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	pairReplies(out)
	return out, nil
}

// pairReplies sets each ask's Replied to the earliest letter from its
// recipient to its sender sent after it.
func pairReplies(ls []letterRow) {
	by := map[[2]string][]time.Time{}
	for _, l := range ls {
		k := [2]string{l.From, l.To}
		by[k] = append(by[k], l.At)
	}
	for i := range ls {
		if ls[i].Kind != "ask" {
			continue
		}
		for _, at := range by[[2]string{ls[i].To, ls[i].From}] {
			if at.After(ls[i].At) && (ls[i].Replied == nil || at.Before(*ls[i].Replied)) {
				t := at
				ls[i].Replied = &t
			}
		}
	}
}

// edgeSide is one end of an edge: the roster domain of a thread, "owner" for
// the Owner, unknown for anyone else (a thread the roster does not hold, a
// seat: alias).
func (s ledgerSource) edgeSide(actor string) string {
	actor = strings.TrimSpace(actor)
	if actor == "owner" {
		return "owner"
	}
	if strings.HasPrefix(actor, "thread:") {
		return s.domain(actor)
	}
	return lineUnknown
}

// edgeReadings: how the domains work together, by (from, to) domain:
//   - domain_edge_letters{from,to,kind,type}: letters sent in the window,
//     type the envelope's (ask, decide, deliver, status, note, task) or none;
//   - domain_edge_work_orders{from,to}: request_work orders among them;
//   - domain_edge_controller_letters{to}: the status board's own notices, by
//     receiving domain, kept out of the edges as on the Bus page;
//   - domain_edge_open_asks{from,to}: at the window's end, the asks of the 7
//     days before it with no letter back from their recipient;
//   - domain_edge_open_ask_oldest_seconds{from,to}: how long the oldest of
//     them has waited.
//
// Only letters through the platform mailbox count: talk inside one Claude
// Desktop conversation, or between conversations outside it, is not seen.
func (s ledgerSource) edgeReadings(w Window) ([]Reading, error) {
	mk := func(rule string) Definition {
		d := lineDef("agentrt.message (from, to, kind, created_at), none to the status board, whose own notices are counted apart; type and work_order from the letter's message_posted event (by message id); answered = the first letter from the recipient to the sender after the ask", rule)
		d.Version, d.Code = EdgeDefinitionVersion, "api/internal/evalreadings/edges.go"
		return d
	}
	dl := mk("letters sent in the window by (from domain, to domain, kind, type); owner is the Owner; type is the envelope's, none for a letter without one; the status board's notices are not among them")
	dwo := mk("request_work orders sent in the window by (from domain, to domain)")
	dc := mk("the status board's (controller) letters sent in the window, by receiving domain")
	do := mk("asks sent in the 7 days before the window's end with no answer by its end, by (from domain, to domain)")
	dw := mk("seconds from the oldest open ask of the edge to the window's end")
	const typeNote = "only letters through the platform mailbox: talk inside or between Claude Desktop conversations is not seen; whether a work order was done is not read yet"
	if s.letters == nil {
		note := "the messages are not readable on this platform"
		return []Reading{
			finish(Reading{Name: "domain_edge_letters", Unit: "count", Window: w, Definition: dl, Note: note}, false),
			finish(Reading{Name: "domain_edge_work_orders", Unit: "count", Window: w, Definition: dwo, Note: note}, false),
			finish(Reading{Name: "domain_edge_controller_letters", Unit: "count", Window: w, Definition: dc, Note: note}, false),
			finish(Reading{Name: "domain_edge_open_asks", Unit: "count", Window: w, Definition: do, Note: note}, false),
			finish(Reading{Name: "domain_edge_open_ask_oldest_seconds", Unit: "seconds", Window: w, Definition: dw, Note: note}, false),
		}, nil
	}
	from := w.From
	if lb := w.To.Add(-askLookBack); lb.Before(from) {
		from = lb
	}
	rows, err := s.letters(from, w.To)
	if err != nil {
		return nil, fmt.Errorf("letters: %w", err)
	}
	if err := s.withTypes(rows, from, w.To); err != nil {
		return nil, fmt.Errorf("message_posted: %w", err)
	}
	type edge struct{ from, to string }
	type lkey struct {
		edge
		kind, typ string
	}
	letters := map[lkey]int{}
	orders := map[edge]int{}
	board := map[string]int{}
	open := map[edge]int{}
	oldest := map[edge]time.Time{}
	for _, l := range rows {
		if l.From == coord.StatusBoard {
			if in(l.At, w) {
				board[s.edgeSide(l.To)]++
			}
			continue
		}
		e := edge{s.edgeSide(l.From), s.edgeSide(l.To)}
		if in(l.At, w) {
			typ := l.Type
			if typ == "" {
				typ = "none"
			}
			letters[lkey{e, l.Kind, typ}]++
			if l.WorkOrder {
				orders[e]++
			}
		}
		if l.Kind == "ask" && l.Replied == nil && l.At.Before(w.To) && !l.At.Before(w.To.Add(-askLookBack)) {
			open[e]++
			if o, ok := oldest[e]; !ok || l.At.Before(o) {
				oldest[e] = l.At
			}
		}
	}
	var out []Reading
	if len(letters) == 0 {
		r := finish(Reading{Name: "domain_edge_letters", Unit: "count", Window: w, Definition: dl, Note: typeNote}, false)
		measuredZero(&r)
		out = append(out, r)
	} else {
		ks := make([]lkey, 0, len(letters))
		for k := range letters {
			ks = append(ks, k)
		}
		sort.Slice(ks, func(i, j int) bool {
			a, b := ks[i], ks[j]
			if a.from != b.from {
				return a.from < b.from
			}
			if a.to != b.to {
				return a.to < b.to
			}
			if a.kind != b.kind {
				return a.kind < b.kind
			}
			return a.typ < b.typ
		})
		for _, k := range ks {
			out = append(out, finish(Reading{Name: "domain_edge_letters", Labels: map[string]string{"from": k.from, "to": k.to, "kind": k.kind, "type": k.typ},
				Value: count(letters[k]), Unit: "count", Samples: letters[k], Window: w, Definition: dl, Note: typeNote}, false))
		}
	}
	out = append(out, edgeCounts("domain_edge_work_orders", w, dwo, typeNote, orders,
		func(e edge) map[string]string { return map[string]string{"from": e.from, "to": e.to} },
		func(a, b edge) bool { return a.from < b.from || a.from == b.from && a.to < b.to })...)
	out = append(out, edgeCounts("domain_edge_controller_letters", w, dc, "", board,
		func(to string) map[string]string { return map[string]string{"to": to} },
		func(a, b string) bool { return a < b })...)
	if len(open) == 0 {
		r := finish(Reading{Name: "domain_edge_open_asks", Unit: "count", Window: w, Definition: do}, false)
		measuredZero(&r)
		out = append(out, r, finish(Reading{Name: "domain_edge_open_ask_oldest_seconds", Unit: "seconds", Window: w, Definition: dw, Note: "no open ask"}, false))
		return out, nil
	}
	es := make([]edge, 0, len(open))
	for e := range open {
		es = append(es, e)
	}
	sort.Slice(es, func(i, j int) bool {
		if es[i].from != es[j].from {
			return es[i].from < es[j].from
		}
		return es[i].to < es[j].to
	})
	for _, e := range es {
		labels := map[string]string{"from": e.from, "to": e.to}
		out = append(out, finish(Reading{Name: "domain_edge_open_asks", Labels: labels, Value: count(open[e]), Unit: "count", Samples: open[e], Window: w, Definition: do}, false))
		age := w.To.Sub(oldest[e]).Seconds()
		out = append(out, finish(Reading{Name: "domain_edge_open_ask_oldest_seconds", Labels: map[string]string{"from": e.from, "to": e.to}, Value: &age, Unit: "seconds", Samples: open[e], Window: w, Definition: dw,
			Note: "oldest open since " + oldest[e].UTC().Format(time.RFC3339)}, false))
	}
	return out, nil
}

// edgeCounts is one count reading per key, in order; an empty map gives one
// measured zero reading without labels.
func edgeCounts[K comparable](name string, w Window, d Definition, note string, m map[K]int, labels func(K) map[string]string, less func(a, b K) bool) []Reading {
	if len(m) == 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: note}, false)
		measuredZero(&r)
		return []Reading{r}
	}
	ks := make([]K, 0, len(m))
	for k := range m {
		ks = append(ks, k)
	}
	sort.Slice(ks, func(i, j int) bool { return less(ks[i], ks[j]) })
	out := make([]Reading, 0, len(ks))
	for _, k := range ks {
		out = append(out, finish(Reading{Name: name, Labels: labels(k), Value: count(m[k]), Unit: "count", Samples: m[k], Window: w, Definition: d, Note: note}, false))
	}
	return out
}

// withTypes sets each letter's envelope type and work-order mark from the
// message_posted events of [from, to), by message id; without the event log
// the letters keep none.
func (s ledgerSource) withTypes(rows []letterRow, from, to time.Time) error {
	if s.ofType == nil || len(rows) == 0 {
		return nil
	}
	posted, err := s.ofType("message_posted", from, to)
	if err != nil {
		return err
	}
	type mark struct {
		typ string
		wo  bool
	}
	byID := make(map[string]mark, len(posted))
	for _, p := range posted {
		id, _ := p.Body["message_id"].(string)
		t, _ := p.Body["type"].(string)
		wo, _ := p.Body["work_order"].(bool)
		if id != "" {
			byID[id] = mark{t, wo}
		}
	}
	for i := range rows {
		if m, ok := byID[rows[i].ID]; ok {
			rows[i].Type, rows[i].WorkOrder = m.typ, m.wo
		}
	}
	return nil
}
