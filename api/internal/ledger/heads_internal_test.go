package ledger

import (
	"encoding/json"
	"testing"
)

// Origin: 8-4-cadence's task m_01M9BYGPVF00CAKY636A2X71RP (2026-12-08): GET
// /ledger/lines ran 145 KB for 23 lines while the map page read only each
// line's goal and scorecard counts. The heads view counts ScoreRow.Met by
// true, false and nil, as the whole page's scorecard reads them.
func TestHeadsCountTheScorecardAsTheWholePageReadsIt(t *testing.T) {
	yes, no := true, false
	details := []LineDetail{
		{Goal: "ship it", Backlog: Backlog{Count: 2, IDs: []string{"a/I1", "a/I2"}},
			CurrentRound: &CurrentRound{ID: "a/R1", Title: "r", ItemsDelivered: 1, ItemsTotal: 3, LeftIDs: []string{"a/I3"}},
			Scorecard:    []ScoreRow{{ID: "a/S1", Met: &yes}, {ID: "a/S2", Met: &no}, {ID: "a/S3"}, {ID: "a/S4", Met: &yes}}},
		{},
	}
	h := headsOf([]string{"a", "b"}, details)
	if h.LinesWithoutGoal != 1 || h.LinesWithoutScorecard != 1 || len(h.Lines) != 2 {
		t.Fatalf("totals: %+v", h)
	}
	a := h.Lines[0]
	if a.Goal == nil || *a.Goal != "ship it" || a.Backlog != 2 || a.Scorecard != (ScoreCounts{Total: 4, Met: 2, NotMet: 1, Unknown: 1}) {
		t.Fatalf("line a: %+v", a)
	}
	if a.CurrentRound == nil || *a.CurrentRound != (RoundHead{ID: "a/R1", Title: "r", ItemsDelivered: 1, ItemsTotal: 3}) {
		t.Fatalf("line a round: %+v", a.CurrentRound)
	}
	// Negative control: a line with nothing reads null goal and round, zero counts.
	raw, _ := json.Marshal(h.Lines[1])
	if string(raw) != `{"id":"b","goal":null,"scorecard":{"total":0,"met":0,"not_met":0,"unknown":0},"backlog":0,"current_round":null}` {
		t.Fatalf("line b: %s", raw)
	}
}
