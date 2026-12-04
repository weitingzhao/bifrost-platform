package coord_test

import (
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-03, ledger 8-2-comm-desk/I27: a superior reads what its
// direct reports last reported. Each report gets its newest status (to the
// status board) and newest hand-over, summaries only and masked; a letter of
// another type is skipped (the control), and a report without a thread
// reports nothing.
func TestReadTeamTakesTheNewestStatusAndDeliverPG(t *testing.T) {
	t.Parallel()
	_, pool, a := conclusionDB(t)
	ok2(t, eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		for _, m := range []struct{ to, kind, body string }{
			{coord.StatusBoard, "note", `{"v":1,"type":"status","summary":"old status","text":"x"}`},
			{coord.StatusBoard, "note", `{"v":1,"type":"status","summary":"new status token=abcd1234secret","text":"x"}`},
			{"owner", "handover", `{"v":1,"type":"deliver","summary":"shipped I26","text":"the whole text"}`},
			{"owner", "note", `{"v":1,"type":"note","summary":"a plain note","text":"y"}`},
		} {
			if _, err := coord.PostMessage(ctx, tx, a.Actor, m.to, m.kind, []byte(m.body)); err != nil {
				return err
			}
		}
		return nil
	}))
	reports := []coord.TeamReport{{Seat: "8-2-comm-desk", Thread: a.Actor}, {Seat: "8-4-idle"}}
	ok2(t, coord.ReadTeam(ctx, pool, reports, time.Now().Add(time.Second)))
	r := reports[0]
	if r.Status == nil || !strings.HasPrefix(r.Status.Summary, "new status") || strings.Contains(r.Status.Summary, "abcd1234secret") {
		t.Fatalf("status: %+v", r.Status)
	}
	if r.Deliver == nil || r.Deliver.Summary != "shipped I26" || r.Deliver.To != "owner" {
		t.Fatalf("deliver: %+v", r.Deliver)
	}
	if reports[1].Status != nil || reports[1].Deliver != nil {
		t.Fatalf("a report without a thread: %+v", reports[1])
	}
}
