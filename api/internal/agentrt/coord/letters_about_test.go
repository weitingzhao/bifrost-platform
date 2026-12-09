package coord_test

import (
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 0-foundation-decouple/I72 (2026-12-09): the artifact search read
// agentrt.message with SQL of its own; it asks here now. A letter on no
// task is the control.
func TestLettersAboutATaskPG(t *testing.T) {
	t.Parallel()
	_, db, a := conclusionDB(t)
	const task, other = "t_01M5192P0JPMJAP63ZKRPXJ2VV", "t_01M5192P0JPMJAP63ZKRPXJ2VW"
	var mine string
	ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		put := func(text, task string) string {
			id, err := coord.PostMessageAbout(ctx, tx, "owner", a.Actor, "note", []byte(text), "", task)
			ok(t, err)
			var art string
			ok(t, tx.QueryRow(ctx, `SELECT body_artifact_id FROM agentrt.message WHERE message_id = $1`, id).Scan(&art))
			return art
		}
		mine = put("on the task", task)
		put("on another", other)
		put("on none", "")
		return nil
	}))
	got, err := coord.LettersAbout(ctx, db, task, "M-1")
	ok(t, err)
	if !slices.Equal(got, []string{mine}) {
		t.Fatalf("got %v, want %s", got, mine)
	}
	if got, err = coord.LettersAbout(ctx, db, "", ""); err != nil || len(got) != 0 {
		t.Fatalf("nothing asked: %v, %v", got, err)
	}
}
