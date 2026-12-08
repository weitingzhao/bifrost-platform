package ledger

// LineHead is one line on GET /ledger/lines?view=heads: what a page that
// lists every line needs (domain, owner line, goal, scorecard counts) without
// each line's items, rollup, acceptance or daily view. The whole page ran
// 145 KB for 23 lines on 2026-12-08 when the map page (sdk-map-ui) and the
// Board's overview read only these fields (8-4-cadence's task, 8-4-cadence/S17).
type LineHead struct {
	ID string `json:"id"`
	// Goal is LineView.Goal, nil when the line has none.
	Goal         *string     `json:"goal"`
	Scorecard    ScoreCounts `json:"scorecard"`
	Backlog      int         `json:"backlog"`
	CurrentRound *RoundHead  `json:"current_round"`
}

// ScoreCounts counts a line's scorecard rows by ScoreRow.Met: true met,
// false not_met, nil unknown.
type ScoreCounts struct {
	Total   int `json:"total"`
	Met     int `json:"met"`
	NotMet  int `json:"not_met"`
	Unknown int `json:"unknown"`
}

// RoundHead is CurrentRound without its left ids.
type RoundHead struct {
	ID             string `json:"id"`
	Title          string `json:"title"`
	ItemsDelivered int    `json:"items_delivered"`
	ItemsTotal     int    `json:"items_total"`
}

// Heads is the heads view: a row per line, in the order GET /ledger/lines
// lists them, and how many lines have no goal and how many no scorecard.
type Heads struct {
	Lines                 []LineHead `json:"lines"`
	LinesWithoutGoal      int        `json:"lines_without_goal"`
	LinesWithoutScorecard int        `json:"lines_without_scorecard"`
}

func headsOf(names []string, details []LineDetail) Heads {
	out := Heads{Lines: make([]LineHead, 0, len(names))}
	for i, line := range names {
		d := details[i]
		h := LineHead{ID: line, Backlog: d.Backlog.Count}
		if d.Goal != "" {
			g := d.Goal
			h.Goal = &g
		} else {
			out.LinesWithoutGoal++
		}
		for _, row := range d.Scorecard {
			h.Scorecard.Total++
			switch {
			case row.Met == nil:
				h.Scorecard.Unknown++
			case *row.Met:
				h.Scorecard.Met++
			default:
				h.Scorecard.NotMet++
			}
		}
		if h.Scorecard.Total == 0 {
			out.LinesWithoutScorecard++
		}
		if c := d.CurrentRound; c != nil {
			h.CurrentRound = &RoundHead{ID: c.ID, Title: c.Title, ItemsDelivered: c.ItemsDelivered, ItemsTotal: c.ItemsTotal}
		}
		out.Lines = append(out.Lines, h)
	}
	return out
}
