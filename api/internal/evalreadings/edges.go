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
const EdgeDefinitionVersion = "1"

// letterRow is one letter between seats; Replied is, for an ask, the first
// letter its recipient sent back to its sender after it (nil: none before the
// read's end).
type letterRow struct {
	From, To, Kind string
	At             time.Time
	Replied        *time.Time
}

// readLetters reads the letters sent in [from, to), neither side the status
// board, with each ask's first reply (the asks' judgement, readAsks).
func readLetters(ctx context.Context, tx pgx.Tx, from, to time.Time) ([]letterRow, error) {
	rows, err := tx.Query(ctx, `SELECT m.from_actor_id, m.to_actor_id, m.message_kind, m.created_at,
	    CASE WHEN m.message_kind = 'ask' THEN (SELECT min(r.created_at) FROM agentrt.message r
	       WHERE r.from_actor_id = m.to_actor_id AND r.to_actor_id = m.from_actor_id
	       AND r.created_at > m.created_at AND r.created_at < $2) END
	  FROM agentrt.message m
	  WHERE m.created_at >= $1 AND m.created_at < $2
	    AND m.to_actor_id <> $3 AND m.from_actor_id <> $3`, from, to, coord.StatusBoard)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []letterRow
	for rows.Next() {
		var l letterRow
		if err := rows.Scan(&l.From, &l.To, &l.Kind, &l.At, &l.Replied); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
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
//   - domain_edge_letters{from,to,kind}: letters sent in the window;
//   - domain_edge_open_asks{from,to}: at the window's end, the asks of the 7
//     days before it with no letter back from their recipient;
//   - domain_edge_open_ask_oldest_seconds{from,to}: how long the oldest of
//     them has waited.
//
// The status board (controller) is left out, as on the Bus page. The letter's
// type (deliver, decide, status) and request_work orders are not recorded
// apart from the kind yet.
func (s ledgerSource) edgeReadings(w Window) ([]Reading, error) {
	mk := func(rule string) Definition {
		d := lineDef("agentrt.message (from, to, kind, created_at), neither side the status board; answered = the first letter from the recipient to the sender after the ask", rule)
		d.Version, d.Code = EdgeDefinitionVersion, "api/internal/evalreadings/edges.go"
		return d
	}
	dl := mk("letters sent in the window by (from domain, to domain, kind); owner is the Owner; the letter's type is not recorded apart from its kind")
	do := mk("asks sent in the 7 days before the window's end with no answer by its end, by (from domain, to domain)")
	dw := mk("seconds from the oldest open ask of the edge to the window's end")
	const typeNote = "the letter's type (deliver, decide, status) and request_work orders are not recorded apart from the kind yet"
	if s.letters == nil {
		note := "the messages are not readable on this platform"
		return []Reading{
			finish(Reading{Name: "domain_edge_letters", Unit: "count", Window: w, Definition: dl, Note: note}, false),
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
	type edge struct{ from, to string }
	type lkey struct {
		edge
		kind string
	}
	letters := map[lkey]int{}
	open := map[edge]int{}
	oldest := map[edge]time.Time{}
	for _, l := range rows {
		e := edge{s.edgeSide(l.From), s.edgeSide(l.To)}
		if in(l.At, w) {
			letters[lkey{e, l.Kind}]++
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
			return a.kind < b.kind
		})
		for _, k := range ks {
			out = append(out, finish(Reading{Name: "domain_edge_letters", Labels: map[string]string{"from": k.from, "to": k.to, "kind": k.kind},
				Value: count(letters[k]), Unit: "count", Samples: letters[k], Window: w, Definition: dl, Note: typeNote}, false))
		}
	}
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
