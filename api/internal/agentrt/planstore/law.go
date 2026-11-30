package planstore

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A change of law in the plan (closed loop: only a change of law opens a
// ticket, LAW-6). The Owner approves a law_amend card (the approvals
// domain's): that card is the version of the law, and its id is the version
// of the law's standards. The plan records it as one item of the newest
// round, with one step per standard, so the work toward the law is planned,
// read and judged in the plan like any other.
//
// The Owner approved the card, so its item needs no second decision card
// (one thing is confirmed in one place, CLAUDE.md §5): the plan_changed
// events name the card's approval.card.executed event as their decision and
// cause. A step starts with no done rule: its standard is unmeasured until a
// reading is named for it.
//
// The plan does not read the law register (legislation's, lawstore): the
// assembly (planwiring.LawItems) reads each card and the register and hands
// the plan a LawItem, after the register has taken the card.

// LawItem is an executed law_amend card as the plan records it: only what
// its item, its steps and the drop of a repealed law's steps need.
type LawItem struct {
	ApprovalID string
	Number     int
	// Op is the card's: add, amend, repeal, add_many, amend_many,
	// repeal_many or purge.
	Op string
	// Law names the law the card changes as a note names it (LAW-k, or
	// 「第 n 条」); empty for a new law the register has not numbered.
	Law string
	// Text is the law's text the item quotes: the new text, or the old one
	// for a repeal.
	Text string
	// Batch is how many laws an add_many or amend_many card adds or amends.
	Batch int
	// Repeals are the laws a repeal_many or purge card repeals or deletes,
	// by number.
	Repeals   []string
	Standards []LawStandard
	// Enforced is false for a framed law enacted but not enforced: only an
	// enforced law goes into the plan to be measured. A card from before the
	// framework (no frame) is enforced.
	Enforced bool
	// RepealedVersions are, for a repeal, the approval ids of the cards that
	// wrote the earlier versions of the laws it repeals: their items' steps
	// not done are dropped.
	RepealedVersions []string
}

// LawStandard is one measurable standard of the law, as the card states it.
type LawStandard struct {
	ID, Standard, Measure string
}

// lawNote marks the plan_changed event that recorded a card's law: a card is
// recorded once, whichever pass finds it first.
func lawNote(approvalID string) string { return "law_amend " + approvalID }

// LawTitle is the item's title: the law, the change and the version.
func LawTitle(c LawItem) string {
	if c.Op == "amend_many" {
		return fmt.Sprintf("修改 %d 条法（标准版本 %s #%d）", c.Batch, c.ApprovalID, c.Number)
	}
	if c.Op == "add_many" {
		return fmt.Sprintf("新增 %d 条法（标准版本 %s #%d）", c.Batch, c.ApprovalID, c.Number)
	}
	if c.Op == "repeal_many" || c.Op == "purge" {
		return fmt.Sprintf("废止 %d 条法（标准版本 %s #%d）：%s", len(c.Repeals), c.ApprovalID, c.Number, strings.Join(c.Repeals, "、"))
	}
	law := "新法"
	if c.Law != "" {
		law = c.Law
	}
	op := map[string]string{"add": "新增", "amend": "修改", "repeal": "废止"}[c.Op]
	return fmt.Sprintf("%s %s（标准版本 %s #%d）：%s", law, op, c.ApprovalID, c.Number, clip(firstLine(c.Text), 120))
}

// LawStepTitle is a standard's step title: its id, the standard and how it
// is measured.
func LawStepTitle(s LawStandard) string {
	return fmt.Sprintf("%s：%s｜量法：%s", s.ID, clip(s.Standard, 200), clip(s.Measure, 200))
}

func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > n {
		return string(r[:n]) + "…"
	}
	return s
}

// RecordLaws records each card not yet recorded and returns how many it
// recorded. A card whose executed event the ledger does not hold yet is left
// for a later pass.
func RecordLaws(ctx context.Context, db eventlog.DB, items []LawItem) (int, error) {
	n := 0
	var errs []error
	for _, c := range items {
		// A repealed law leaves the plan too: the steps of its items that are
		// not done are dropped, so it is no longer measured or enforced.
		if c.Op == "repeal" || c.Op == "repeal_many" {
			if err := dropRepealedSteps(ctx, db, c); err != nil {
				errs = append(errs, fmt.Errorf("law_amend %s: plan: %w", c.ApprovalID, err))
			}
		}
		// Only an enforced law goes into the plan to be measured: a framed
		// law enacted but not enforced, and a batch, do not.
		if c.Op == "repeal_many" || c.Op == "purge" || c.Op == "add_many" || c.Op == "amend_many" || !c.Enforced {
			continue
		}
		ok, err := recordLaw(ctx, db, c)
		if err != nil {
			errs = append(errs, fmt.Errorf("law_amend %s: %w", c.ApprovalID, err))
			continue
		}
		if ok {
			n++
		}
	}
	return n, errors.Join(errs...)
}

func recordLaw(ctx context.Context, db eventlog.DB, c LawItem) (bool, error) {
	if c.ApprovalID == "" {
		return false, eventlog.Invalid("a law card names its approval")
	}
	recorded := false
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var root string
		err := tx.QueryRow(ctx, `SELECT plan_node_id FROM agentrt.plan_node WHERE parent_plan_node_id IS NULL AND node_kind = 'round'
		  ORDER BY ordinal DESC LIMIT 1`).Scan(&root)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if err := LockTree(ctx, tx, root); err != nil {
			return err
		}
		if done, err := eventlog.HasBody(ctx, tx, "plan_changed", "", map[string]any{"note": lawNote(c.ApprovalID)}); err != nil || done {
			return err
		}
		executed, ok, err := eventlog.LatestWithField(ctx, tx, "approval.card.executed", "id", c.ApprovalID, time.Time{})
		if err != nil || !ok {
			return err
		}
		decided := executed.ID
		item, err := applyLawChanges(ctx, tx, root, decided, c.ApprovalID, []PlanChange{{Op: "add_node", Parent: root, Kind: "item", Title: LawTitle(c)}})
		if err != nil {
			return err
		}
		if len(c.Standards) > 0 {
			steps := make([]PlanChange, 0, len(c.Standards))
			for _, s := range c.Standards {
				steps = append(steps, PlanChange{Op: "add_node", Parent: item[0], Kind: "step", StepKind: "manual", Title: LawStepTitle(s)})
			}
			if _, err := applyLawChanges(ctx, tx, root, decided, c.ApprovalID, steps); err != nil {
				return err
			}
		}
		recorded = true
		return nil
	})
	return recorded, err
}

// applyLawChanges applies the changes under a plan_changed event noted as
// the card's.
func applyLawChanges(ctx context.Context, tx pgx.Tx, root string, decided int64, approvalID string, changes []PlanChange) ([]string, error) {
	if err := checkChanges(root, lawNote(approvalID), changes); err != nil {
		return nil, err
	}
	return applyChangesNoted(ctx, tx, "controller", root, decided, lawNote(approvalID), changes)
}

// refuseLawStandardEdits refuses a plan change that retitles, drops or
// re-marks a standard of an approved law (closed loop, standard 3: the line
// that does the work cannot change an approved standard). A law's item is
// the one the laws pass made, titled with its version (「标准版本 appr_…」);
// its steps are its standards, and they change only by a new law_amend card
// (a new version, a new item). A done rule may still be set on such a step:
// that names the reading the standard is measured by, not the standard.
func refuseLawStandardEdits(ctx context.Context, tx pgx.Tx, changes []PlanChange) error {
	for _, c := range changes {
		if c.Op != "retitle" && c.Op != "drop_step" && c.Op != "set_marks" && c.Op != "rebind_step" {
			continue
		}
		var lawItem bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM agentrt.plan_node s JOIN agentrt.plan_node i ON i.plan_node_id = s.parent_plan_node_id
		  WHERE s.plan_node_id = $1 AND i.node_kind = 'item' AND strpos(i.title, '（标准版本 appr_') > 0)`, c.Node).Scan(&lawItem); err != nil {
			return err
		}
		if lawItem {
			return eventlog.Invalid("%s is a standard of an approved law: it changes only by a law_amend card (%s refused)", c.Node, c.Op)
		}
	}
	return nil
}

// dropRepealedSteps drops the steps not done of the plan items of the laws a
// card repeals: a repealed law does not linger (ISSUE-24).
// A law's items are the ones the laws pass made for its versions, found by
// the approval ids of the cards that wrote them (RepealedVersions); the drop
// is noted as the card's, so it passes the lock on a law's standards
// (refuseLawStandardEdits).
func dropRepealedSteps(ctx context.Context, db eventlog.DB, c LawItem) error {
	return eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		executed, ok, err := eventlog.LatestWithField(ctx, tx, "approval.card.executed", "id", c.ApprovalID, time.Time{})
		if err != nil || !ok {
			return err
		}
		for _, id := range c.RepealedVersions {
			rows, err := tx.Query(ctx, `SELECT s.plan_node_id, i.parent_plan_node_id FROM agentrt.plan_node s
			  JOIN agentrt.plan_node i ON i.plan_node_id = s.parent_plan_node_id
			  WHERE i.node_kind = 'item' AND strpos(i.title, $1) > 0 AND s.node_kind = 'step' AND s.state IN ('planned', 'active')`, id)
			if err != nil {
				return err
			}
			byRoot := map[string][]PlanChange{}
			for rows.Next() {
				var step, root string
				if err := rows.Scan(&step, &root); err != nil {
					rows.Close()
					return err
				}
				byRoot[root] = append(byRoot[root], PlanChange{Op: "drop_step", Node: step})
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				return err
			}
			for root, changes := range byRoot {
				if err := LockTree(ctx, tx, root); err != nil {
					return err
				}
				if _, err := applyChangesNoted(ctx, tx, "controller", root, executed.ID, lawNote(c.ApprovalID)+" repeal", changes); err != nil {
					return err
				}
			}
		}
		return nil
	})
}
