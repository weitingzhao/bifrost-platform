package ledger

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

// Moving items from one line to another (5-approvals/I43): each item is
// copied to the next free item id of the other line, and its own next
// version names the copy in moved_to. The old id keeps every version and
// still resolves: a reference to it (delivered_by, a round's includes, a
// verification) reads the copy; the old line's page counts it nowhere and
// lists it under moved; the copy keeps its Work ids and commits, so its
// delivery is the same, and the delivery recorded for the old id carries
// to it (deliveryrecord.go carry).

// maxMoveHops is how many moved_to a reference follows; a longer chain or
// a cycle dangles.
const maxMoveHops = 5

// maxMove is how many items one move takes.
const maxMove = 50

// resolveMoved follows id's moved_to to the entry that did not move, at
// most maxMoveHops; ok false when an entry on the way is missing, or the
// chain is a cycle or longer. An entry that did not move resolves to itself.
func resolveMoved(id string, latest map[string]Version) (string, bool) {
	cur := id
	for hop := 0; ; hop++ {
		v, ok := latest[cur]
		if !ok {
			return id, false
		}
		if v.MovedTo == "" {
			return cur, true
		}
		if hop == maxMoveHops {
			return id, false
		}
		cur = v.MovedTo
	}
}

// movedOutOf are the items of line whose round is round and that moved to
// another line, in id order.
func movedOutOf(round, line string, latest map[string]Version) []string {
	var out []string
	for id, v := range latest {
		if v.Line == line && v.Kind == KindItem && v.Round == round && v.MovedTo != "" {
			out = append(out, id)
		}
	}
	sort.Slice(out, func(i, j int) bool { return idLess(out[i], out[j]) })
	return out
}

// MoveRequest is POST /ledger/move: items of one line, in order, to
// another line, into one of its rounds when to_round is given (else its
// Backlog).
type MoveRequest struct {
	FromIDs []string `json:"from_ids"`
	ToLine  string   `json:"to_line"`
	ToRound string   `json:"to_round,omitempty"`
}

// MovePair is one item and the item of the other line it is now.
type MovePair struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// MoveResult says what moved, what had already moved (skipped, with where
// it went), and the error that stopped the move, if one did.
type MoveResult struct {
	Moved   []MovePair `json:"moved"`
	Skipped []MovePair `json:"skipped"`
	Error   string     `json:"error,omitempty"`
}

// moveCopy is the entry an item becomes on to's line: what it delivers and
// waits on, as it was. Standards are their line's scorecard: they go into
// refs, with the old id.
func moveCopy(from Version, id, round string) (Entry, error) {
	refs := append([]string{}, from.Refs...)
	for _, s := range append(append([]string{}, from.Standards...), from.ID) {
		if !slices.Contains(refs, s) {
			refs = append(refs, s)
		}
	}
	if len(refs) > 20 {
		return Entry{}, eventlog.Invalid("%s: its refs, standards and old id come to %d refs; an item holds at most 20: trim its refs first", from.ID, len(refs))
	}
	e := Entry{ID: id, Line: lineOf(Entry{ID: id}), Kind: KindItem, Title: from.Title, Text: from.Text, Measure: from.Measure,
		Work: from.Work, Commits: from.Commits, Superseded: from.Superseded, Dropped: from.Dropped, More: from.More,
		DeliveredBy: from.DeliveredBy, Wait: from.Wait, WaitingOn: from.WaitingOn, Request: from.Request, Refs: refs, Round: round}
	return e, nil
}

// Move moves req's items. The writer sits the line they are on; the copies
// on to_line are written on its behalf (each version's by names it). Each
// item moves in one transaction, copy and moved_to together; an item that
// already moved is skipped. The first error stops the move: what moved
// before it stays moved and is answered with it.
func Move(ctx context.Context, db eventlog.DB, seats Seats, who actor.Writer, req MoveRequest) (MoveResult, error) {
	out := MoveResult{Moved: []MovePair{}, Skipped: []MovePair{}}
	if len(req.FromIDs) == 0 || len(req.FromIDs) > maxMove {
		return out, eventlog.Invalid("from_ids names 1 to %d items, <line>/I<n>", maxMove)
	}
	if !lineRE.MatchString(req.ToLine) {
		return out, eventlog.Invalid("to_line is a seat id")
	}
	if req.ToRound != "" && !strings.HasPrefix(req.ToRound, req.ToLine+"/R") {
		return out, eventlog.Invalid("to_round is a round of %s, %s/R<n>", req.ToLine, req.ToLine)
	}
	latest, err := Read(ctx, db)
	if err != nil {
		return out, err
	}
	from := ""
	for i, id := range req.FromIDs {
		v, ok := latest[id]
		if !itemRE.MatchString(id) || !ok || v.Kind != KindItem {
			return out, eventlog.Invalid("from_ids names items of the ledger, <line>/I<n>; %q is not one", id)
		}
		if slices.Contains(req.FromIDs[:i], id) {
			return out, eventlog.Invalid("from_ids names %s twice", id)
		}
		if from == "" {
			from = v.Line
		}
		if v.Line != from {
			return out, eventlog.Invalid("from_ids are items of one line: %s is of %s, %s of %s", req.FromIDs[0], from, id, v.Line)
		}
	}
	if from == req.ToLine {
		return out, eventlog.Invalid("to_line is another line than %s", from)
	}
	if seats == nil || !slices.Contains(seats(who.Actor), from) {
		return out, fmt.Errorf("%w: %s does not sit %s", ErrNotYours, who.Actor, from)
	}
	for _, id := range req.FromIDs {
		var pair MovePair
		skipped := false
		err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
			if err := actor.Ensure(ctx, tx, who, true); err != nil {
				return err
			}
			lines := []string{from, req.ToLine}
			sort.Strings(lines)
			for _, l := range lines {
				if err := eventlog.LockStream(ctx, tx, Stream(l)); err != nil {
					return err
				}
			}
			latest, err := read(ctx, tx)
			if err != nil {
				return err
			}
			prev := latest[id]
			if prev.MovedTo != "" {
				pair, skipped = MovePair{From: id, To: prev.MovedTo}, true
				return nil
			}
			to := nextFree(req.ToLine+"/I0", latest)
			cp, err := moveCopy(prev, to, req.ToRound)
			if err != nil {
				return err
			}
			if err := cp.check(); err != nil {
				return err
			}
			if _, err := put(ctx, tx, who, cp); err != nil {
				return err
			}
			if latest, err = read(ctx, tx); err != nil {
				return err
			}
			raw, _ := json.Marshal(map[string]any{"id": id, "moved_to": to, "merge": true})
			old, err := putEntry(raw, latest)
			if err != nil {
				return err
			}
			old.Line = lineOf(old)
			if err := old.check(); err != nil {
				return err
			}
			if _, err := put(ctx, tx, who, old); err != nil {
				return err
			}
			pair = MovePair{From: id, To: to}
			return nil
		})
		if err != nil {
			out.Error = id + ": " + err.Error()
			return out, err
		}
		if skipped {
			out.Skipped = append(out.Skipped, pair)
		} else {
			out.Moved = append(out.Moved, pair)
		}
	}
	return out, nil
}

// HandleMove is POST /ledger/move: the writer's line's items moved to
// another line (Move). Undo one: write moved_to "" on the old id with
// merge, and archive the copy. A writer that does not sit the items' line
// is refused under the same wall as PUT /ledger/entry (ledger.own-line).
func (rt Routes) HandleMove(w http.ResponseWriter, r *http.Request) {
	var req MoveRequest
	if !rt.Host.Decode(w, r, &req) {
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	out, err := Move(r.Context(), rt.Host.DB(), rt.Seats, who, req)
	switch {
	case errors.Is(err, ErrNotYours):
		wallrefusal.Mark(r.Context(), "ledger.own-line")
		rt.Host.JSON(w, http.StatusForbidden, map[string]string{"error": "forbidden", "message": err.Error()})
	case err != nil && len(out.Moved)+len(out.Skipped) == 0:
		if errors.Is(err, eventlog.ErrInvalid) {
			rt.Host.JSON(w, http.StatusBadRequest, map[string]string{"error": "bad_request", "message": err.Error()})
			return
		}
		rt.Host.Fail(w, err)
	case err != nil:
		// Some moved before the error: say what moved, and the error.
		rt.Host.JSON(w, http.StatusConflict, out)
	default:
		rt.Host.JSON(w, http.StatusOK, out)
	}
}
