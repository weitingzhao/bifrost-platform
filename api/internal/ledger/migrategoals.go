package ledger

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The goal layer's removal (5-approvals/I41) as a one-off on the stored
// ledger: each line's goals are copied verbatim into one note of the line and
// archived, naming the note. Nothing else is written: reads ignore parents
// and a round's goals and standards, so they stay as stored.

// goalNoteTitlePrefix starts the title of the note a line's goals go to;
// a line with such a note has been migrated.
const goalNoteTitlePrefix = "本线目标（原 "

// goalArchivedPrefix starts the archived reason MigrateGoals writes on a
// goal; a goal archived with it is migrated.
const goalArchivedPrefix = "goal layer removed 2026-12-07 (5-approvals/I41)"

// MigrationLine is what MigrateGoals did on one line.
type MigrationLine struct {
	Line string `json:"line"`
	// Note is the note holding the goals' text, written now or found.
	Note        string `json:"note"`
	NoteWritten bool   `json:"note_written"`
	// Archived are the goals archived now; Skipped those already archived
	// by an earlier run.
	Archived []string `json:"archived"`
	Skipped  []string `json:"skipped"`
}

// MigrationReport is every line with goals, by line id.
type MigrationReport struct {
	Lines []MigrationLine `json:"lines"`
}

// MigrateGoals moves every line's goals out of the goal layer, by: one note
// <line>/N<next free> titled 本线目标（原 G1、G2…） whose text copies each
// goal's title and text, and a new version of each goal archived with the
// reason naming that note. It is idempotent: a line that already has such a
// note keeps it, and a goal already archived with that reason is skipped.
// Each line is one transaction, under the line's stream lock, written as by.
func MigrateGoals(ctx context.Context, db eventlog.DB, by actor.Writer) (MigrationReport, error) {
	out := MigrationReport{Lines: []MigrationLine{}}
	latest, err := Read(ctx, db)
	if err != nil {
		return out, err
	}
	withGoals := map[string]bool{}
	for _, v := range latest {
		if v.Kind == KindGoal {
			withGoals[v.Line] = true
		}
	}
	names := make([]string, 0, len(withGoals))
	for l := range withGoals {
		names = append(names, l)
	}
	sort.Strings(names)
	for _, line := range names {
		var ml MigrationLine
		err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
			if err := actor.Ensure(ctx, tx, by, false); err != nil {
				return err
			}
			if err := eventlog.LockStream(ctx, tx, Stream(line)); err != nil {
				return err
			}
			all, err := read(ctx, tx)
			if err != nil {
				return err
			}
			ml, err = migrateLine(ctx, tx, by, line, all)
			return err
		})
		if err != nil {
			return out, fmt.Errorf("%s: %w", line, err)
		}
		out.Lines = append(out.Lines, ml)
	}
	return out, nil
}

// migrateLine writes one line's note and archived goals inside tx.
func migrateLine(ctx context.Context, tx pgx.Tx, by actor.Writer, line string, latest map[string]Version) (MigrationLine, error) {
	ml := MigrationLine{Line: line, Archived: []string{}, Skipped: []string{}}
	var goals []Version
	for _, v := range latest {
		if v.Line == line && v.Kind == KindGoal {
			goals = append(goals, v)
		}
	}
	sort.Slice(goals, func(i, j int) bool { return idLess(goals[i].ID, goals[j].ID) })
	for id, v := range latest {
		if v.Line == line && v.Kind == KindNote && strings.HasPrefix(v.Title, goalNoteTitlePrefix) && (ml.Note == "" || idLess(id, ml.Note)) {
			ml.Note = id
		}
	}
	if ml.Note == "" {
		short := make([]string, len(goals))
		blocks := make([]string, len(goals))
		for i, g := range goals {
			short[i] = g.ID[len(line)+1:]
			b := short[i] + " " + g.Title
			if g.Text != "" {
				b += "\n" + g.Text
			}
			if g.Archived != "" && !strings.HasPrefix(g.Archived, goalArchivedPrefix) {
				b += "\n（已归档：" + g.Archived + "）"
			}
			blocks[i] = b
		}
		note := Entry{ID: nextFree(line+"/N0", latest), Line: line, Kind: KindNote,
			Title: goalNoteTitlePrefix + strings.Join(short, "、") + "）", Text: strings.Join(blocks, "\n\n")}
		if err := note.check(); err != nil {
			return ml, fmt.Errorf("the note of %s's goals: %w", line, err)
		}
		v, err := put(ctx, tx, by, note)
		if err != nil {
			return ml, err
		}
		latest[note.ID] = v
		ml.Note, ml.NoteWritten = note.ID, true
	}
	reason := goalArchivedPrefix + "; its text is in " + ml.Note
	for _, g := range goals {
		if strings.HasPrefix(g.Archived, goalArchivedPrefix) {
			ml.Skipped = append(ml.Skipped, g.ID)
			continue
		}
		e := g.Entry
		e.Archived = reason
		if err := e.check(); err != nil {
			return ml, fmt.Errorf("archiving %s: %w", g.ID, err)
		}
		if _, err := put(ctx, tx, by, e); err != nil {
			return ml, err
		}
		ml.Archived = append(ml.Archived, g.ID)
	}
	return ml, nil
}
