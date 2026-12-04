package evalreadings

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// LawWaitDefinitionVersion is the law_wait_* readings' version.
const LawWaitDefinitionVersion = "1"

// lawWaitReadings: how long cards waited for the Owner, by the law of the
// wall their action stands for (the map's blocks_as, "action:<action id>"):
//   - law_wait_minutes{law}: median of decided_at - created_at, minutes;
//   - law_wait_minutes_total{law}: the sum.
//
// Cards the Owner decided himself in the window (decided_by owner), as
// owner_wait_p50_seconds counts them; expired, withdrawn and rule-run cards
// are not his wait. A window that starts before decided_by was recorded,
// or is longer than 92 days, is unmeasured.
func (s ledgerSource) lawWaitReadings(w Window) ([]Reading, error) {
	mk := func(rule string) Definition {
		d := def("event ledger approval_seen (latest fact per card: action, created_at, decided_at, decided_by) and the map's kept status (walls.blocks_as action:<id>, walls.list law)", rule)
		d.Version, d.Code = LawWaitDefinitionVersion, "api/internal/evalreadings/lawwait.go"
		return d
	}
	pd := mk("median over the cards the Owner decided in the window of decided_at - created_at in minutes, by the law of the wall blocks_as gives for action:<the card's action>; unknown when none")
	td := mk("sum of decided_at - created_at in minutes over the same cards, by the same law")
	unmeasured := func(note string) []Reading {
		return []Reading{
			finish(Reading{Name: "law_wait_minutes", Unit: "minutes", Window: w, Definition: pd, Note: note}, true),
			finish(Reading{Name: "law_wait_minutes_total", Unit: "minutes", Window: w, Definition: td, Note: note}, false),
		}
	}
	if w.To.Sub(w.From) > lawWindowCap {
		return unmeasured("windows over 92 days are not computed"), nil
	}
	if w.From.Before(decidedBySince) {
		return unmeasured("decided_by is recorded from " + decidedBySince.Format(time.RFC3339) + "; this window starts earlier"), nil
	}
	facts, err := s.latestByKey("approval_seen", "approval", time.Time{})
	if err != nil {
		return nil, fmt.Errorf("approval_seen: %w", err)
	}
	m, mapNote := s.readMapLaws()
	waits := map[string][]float64{}
	cards, matched := 0, 0
	for _, r := range facts {
		created, ok1 := instant(r.Body, "created_at")
		decided, ok2 := instant(r.Body, "decided_at")
		if !ok1 || !ok2 || !in(decided, w) || str(r.Body, "decided_by") != "owner" {
			continue
		}
		law := m.lawOf("action", str(r.Body, "action"))
		cards++
		if law != lawUnknown {
			matched++
		}
		waits[law] = append(waits[law], decided.Sub(created).Minutes())
	}
	if cards == 0 {
		rs := unmeasured("no card the Owner decided in the window")
		measuredZero(&rs[1])
		return rs, nil
	}
	note := fmt.Sprintf("%d of %d cards have an action blocks_as maps to a wall with a law", matched, cards)
	if mapNote != "" {
		note = mapNote + "; " + note
	}
	laws := make([]string, 0, len(waits))
	for l := range waits {
		laws = append(laws, l)
	}
	sort.Strings(laws)
	var out []Reading
	for _, l := range laws {
		xs := waits[l]
		sum := 0.0
		for _, x := range xs {
			sum += x
		}
		out = append(out,
			finish(Reading{Name: "law_wait_minutes", Labels: map[string]string{"law": l}, Value: median(xs), Unit: "minutes", Samples: len(xs), Window: w, Definition: pd, Note: note}, true),
			finish(Reading{Name: "law_wait_minutes_total", Labels: map[string]string{"law": l}, Value: &sum, Unit: "minutes", Samples: len(xs), Window: w, Definition: td, Note: note}, false))
	}
	return out, nil
}

// LongNames are the readings a window longer than 31 days (up to 92) may
// ask for: the law readings read only the event ledger and the map.
var LongNames = map[string]bool{"law_blocks": true, "law_wait_minutes": true, "law_wait_minutes_total": true}

// LongWindowDays is the longest window LongNames are computed for.
const LongWindowDays = 92

// lawReadings computes only LongNames over w, from the ledger (pipeline_seen,
// prod_release_judged, wall.request.refused, approval_seen) and the map's status.
func lawReadings(ctx context.Context, db eventlog.DB, lk Lookups, w Window) ([]Reading, error) {
	ctx = withSessionDeadline(ctx, time.Now().Add(sessionReadBudget))
	tx, err := db.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	memo := memoOf(ctx, w)
	src := ledgerSource{
		latestByKey: memo.latestByKey(func(typ, key string, since time.Time) ([]eventlog.Row, error) {
			return eventlog.LatestByKey(ctx, tx, typ, key, since)
		}),
		ofType: memo.ofType(func(typ string, from, to time.Time) ([]eventlog.Row, error) {
			return eventlog.OfType(ctx, tx, typ, from, to)
		}),
		ctx: ctx, mapStatus: lk.MapStatus,
	}
	if lk.Tasks != nil {
		m, _ := src.readMapLaws()
		src.tasks = labelledTasks(ctx, lk.Tasks, claimedTests(m))
	}
	return src.lawOnly(w)
}

// lawOnly is lawReadings over a ledger source (tests give it rows).
func (s ledgerSource) lawOnly(w Window) ([]Reading, error) {
	runs, err := s.latestByKey("pipeline_seen", "uid", w.From)
	if err != nil {
		return nil, fmt.Errorf("pipeline_seen: %w", err)
	}
	judged, err := s.ofType("prod_release_judged", w.From, farFuture)
	if err != nil {
		return nil, fmt.Errorf("prod_release_judged: %w", err)
	}
	refused, err := s.refusalReadings(w, wallBlocks(runs, judged, s.tasks, w))
	if err != nil {
		return nil, err
	}
	waits, err := s.lawWaitReadings(w)
	if err != nil {
		return nil, err
	}
	var out []Reading
	for _, r := range append(refused, waits...) {
		if LongNames[r.Name] {
			out = append(out, r)
		}
	}
	return out, nil
}
