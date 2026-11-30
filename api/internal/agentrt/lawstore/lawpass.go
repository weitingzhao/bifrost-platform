package lawstore

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The register's pass of the controller (2026-11-30: it was the first half of
// the plan's laws pass, planloop.Loop.Laws): OWNER_LAW.md is transcribed, a
// law repealed seven days ago is deleted, and each executed law_amend card is
// written into the register. The assembly binds it as the first half of the
// controller's laws step; the plan's half (the cards' plan items) runs after
// it on the same cards, so a card is in the register before the plan reads
// its number.

// ErrRegisterBehind is what Register returns, wrapped with the cause, when
// OWNER_LAW.md was read and could not be transcribed: no card was written
// this pass, and the plan's half must not take one either (an added law's
// number is the register's).
var ErrRegisterBehind = errors.New("law register: OWNER_LAW.md not transcribed")

// Loop holds what the register's pass needs.
type Loop struct {
	DB eventlog.DB
	// Table reads OWNER_LAW.md as main holds it and names the file and
	// commit it read; nil, or ok false, transcribes nothing.
	Table func(ctx context.Context) (md, source string, ok bool)
	// Cards lists the executed law_amend cards the approval store still
	// holds; nil, or ok false, writes nothing.
	Cards func(ctx context.Context) (cards []LawCard, ok bool)
	// ReadTimeout bounds each source read; zero means 10 seconds.
	ReadTimeout time.Duration
}

// Register is one pass of the register. It returns how many records it
// wrote. A purge or a card that fails does not hold up the others; the
// errors come back joined.
func (l *Loop) Register(ctx context.Context) (int, error) {
	// The table first (TranscribeLaws): an added law takes the number after
	// the largest, so the table is read before any card.
	transcribed := 0
	if l.Table != nil {
		type read struct {
			md, source string
			ok         bool
		}
		r := bounded(l.ReadTimeout, ctx, func(rctx context.Context) read {
			md, source, ok := l.Table(rctx)
			return read{md, source, ok}
		})
		if r.ok {
			rows, err := ParseLawTable(r.md)
			if err != nil {
				return 0, fmt.Errorf("%w: %w", ErrRegisterBehind, err)
			}
			if transcribed, err = TranscribeLaws(ctx, l.DB, rows, r.source); err != nil {
				return transcribed, fmt.Errorf("%w: %w", ErrRegisterBehind, err)
			}
		}
	}
	// A law repealed seven days ago is deleted (PurgeRepealedLaws). Its
	// failure does not hold up the cards below; it is returned with them.
	_, purgeErr := PurgeRepealedLaws(ctx, l.DB, time.Now())
	if l.Cards == nil {
		return transcribed, purgeErr
	}
	type read struct {
		cards []LawCard
		ok    bool
	}
	r := bounded(l.ReadTimeout, ctx, func(rctx context.Context) read {
		cards, ok := l.Cards(rctx)
		return read{cards, ok}
	})
	if !r.ok || len(r.cards) == 0 {
		return transcribed, purgeErr
	}
	n, err := RegisterCards(ctx, l.DB, r.cards)
	return transcribed + n, errors.Join(purgeErr, err)
}

// bounded runs a source read with the per-read timeout.
func bounded[T any](d time.Duration, ctx context.Context, read func(context.Context) T) T {
	if d <= 0 {
		d = 10 * time.Second
	}
	rctx, cancel := context.WithTimeout(ctx, d)
	defer cancel()
	return read(rctx)
}

// RegisterCards writes each card into the register (RegisterCard), each in a
// transaction of its own, and returns how many it wrote. A card that fails
// does not stop the others; the errors come back joined.
func RegisterCards(ctx context.Context, db eventlog.DB, cards []LawCard) (int, error) {
	n := 0
	var errs []error
	for _, c := range cards {
		if err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
			_, wrote, err := RegisterCard(ctx, tx, c)
			if wrote {
				n++
			}
			return err
		}); err != nil {
			errs = append(errs, fmt.Errorf("law_amend %s: register: %w", c.ApprovalID, err))
		}
	}
	return n, errors.Join(errs...)
}

// CardInRegister is what the register holds of a card, for the plan's item
// of it: the number of the law it changed (an add's is the one the register
// gave it; empty while the register has not taken it), and, for a repeal, the
// cards that wrote the earlier versions of the laws it repeals.
type CardInRegister struct {
	Law     string
	Earlier []string
}

// CardsInRegister reads the register for each card, in the cards' order.
// The plan reads it through the assembly, after the register's pass took the
// cards; the register's records are read by the card that wrote them, the
// latest per card.
func CardsInRegister(ctx context.Context, db eventlog.DB, cards []LawCard) ([]CardInRegister, error) {
	type version struct{ approval, law string }
	var versions []version
	if err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows, err := eventlog.LatestByKey(ctx, tx, "law_recorded", "approval_id", time.Time{})
		if err != nil {
			return err
		}
		for _, r := range rows {
			a, _ := r.Body["approval_id"].(string)
			n, ok := strings.CutPrefix(r.Stream, LawStream(""))
			if a != "" && ok {
				versions = append(versions, version{a, n})
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}
	out := make([]CardInRegister, len(cards))
	for i, c := range cards {
		out[i].Law = c.Law
		if c.Op == "add" && c.Law == "" {
			for _, v := range versions {
				if v.approval == c.ApprovalID {
					out[i].Law = v.law
				}
			}
		}
		if c.Op != "repeal" && c.Op != "repeal_many" {
			continue
		}
		repealed := map[string]bool{}
		if c.Op == "repeal" {
			repealed[c.Law] = true
		}
		for _, rp := range c.Repeals {
			repealed[rp.Law] = true
		}
		for _, v := range versions {
			if repealed[v.law] && v.approval != c.ApprovalID {
				out[i].Earlier = append(out[i].Earlier, v.approval)
			}
		}
	}
	return out, nil
}
