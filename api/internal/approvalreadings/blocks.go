package approvalreadings

import (
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"time"
)

// Blocks are the times the platform actions' tiers stopped an action and
// made it a card (LAW-1 五 5): which wall, which seat, which time. Every
// card is one block: an action of tier C, D or X does not run when it is
// asked for, it waits on a decision. The wall is the action at its tier,
// and for an action whose tier depends on its scope (the catalog classifies
// it by its parameters), the action at its tier in that scope: the card's
// env (LAW-1 五 2).
//
// The facts come from the event ledger's approval_seen, the latest per card,
// because the approval records themselves are pruned by size. A fact without
// a requester (recorded before approval_seen carried one) counts for its wall
// with the seat unmeasured.

// BlocksDefinitionVersion changes when what is counted or how a wall is
// named changes. 2: walls are named by their declarations' ids.
const BlocksDefinitionVersion = "2"

// BlockFact is one card as the event ledger saw it last.
type BlockFact struct {
	Number    int
	Action    string
	Tier      string
	Env       string
	Status    string
	Requester string
	DecidedBy string
	CreatedAt time.Time
}

// Block is one time a wall stopped an action.
type Block struct {
	Card      int    `json:"card"`
	Seat      string `json:"seat"` // empty: not measured
	At        string `json:"at"`
	Status    string `json:"status"`
	DecidedBy string `json:"decided_by,omitempty"`
}

// WallBlocks are one wall's blocks in the window, newest first.
type WallBlocks struct {
	Wall   string         `json:"wall"` // the declaration's id
	Action string         `json:"action"`
	Tier   string         `json:"tier"`
	Scope  string         `json:"scope,omitempty"`
	Count  int            `json:"count"`
	BySeat map[string]int `json:"by_seat"`
	Blocks []Block        `json:"blocks"`
}

// BlocksReading is the reading.
type BlocksReading struct {
	Definition string       `json:"definition_version"`
	From       string       `json:"from"`
	To         string       `json:"to"`
	Total      int          `json:"total"`
	Walls      []WallBlocks `json:"walls"`
	// SeatUnmeasured counts the blocks whose seat is not known: no requester
	// on the fact, or a requester no seat sits as.
	SeatUnmeasured int `json:"seat_unmeasured"`
}

// scopedWalls are the actions with one wall per scope, as declared beside
// their tiers: by namespace in config/actuation-policy.yaml, by PROD in the
// actions' classify functions. The card's env is that scope.
var scopedWalls = map[string]bool{
	"apply_manifest": true, "create_job_from_cronjob": true, "run_probe_pod": true,
	"start_pipeline_run": true, "gitops_sync_app": true,
}

// WallID is the id the wall's declaration carries ("wall: <id>"):
// "action.drain_node", or "action.apply_manifest.monitoring" for an action
// with a wall per scope.
func WallID(action, scope string) string {
	if scope == "" {
		return "action." + action
	}
	return "action." + action + "." + scope
}

// ComputeBlocks folds the facts of cards created in [from, to) into walls.
// seatOf names the seat a requester sits as, "" when none.
func ComputeBlocks(facts []BlockFact, seatOf func(requester string) string, from, to time.Time) BlocksReading {
	out := BlocksReading{Definition: BlocksDefinitionVersion, From: stamp(from), To: stamp(to), Walls: []WallBlocks{}}
	byWall := map[string]*WallBlocks{}
	sorted := append([]BlockFact(nil), facts...)
	sort.SliceStable(sorted, func(i, j int) bool {
		if !sorted[i].CreatedAt.Equal(sorted[j].CreatedAt) {
			return sorted[i].CreatedAt.After(sorted[j].CreatedAt)
		}
		return sorted[i].Number > sorted[j].Number
	})
	for _, f := range sorted {
		if f.CreatedAt.Before(from) || !f.CreatedAt.Before(to) || f.Action == "" || f.Tier == "" {
			continue
		}
		scope := ""
		if scopedWalls[f.Action] {
			scope = f.Env
		}
		name := WallID(f.Action, scope)
		w := byWall[name]
		if w == nil {
			w = &WallBlocks{Wall: name, Action: f.Action, Tier: f.Tier, Scope: scope, BySeat: map[string]int{}, Blocks: []Block{}}
			byWall[name] = w
		}
		seat := ""
		if f.Requester != "" && seatOf != nil {
			seat = seatOf(f.Requester)
		}
		key := seat
		if seat == "" {
			out.SeatUnmeasured++
			key = "unmeasured"
		}
		w.Count++
		w.BySeat[key]++
		w.Blocks = append(w.Blocks, Block{Card: f.Number, Seat: seat, At: stamp(f.CreatedAt), Status: f.Status, DecidedBy: f.DecidedBy})
		out.Total++
	}
	for _, w := range byWall {
		out.Walls = append(out.Walls, *w)
	}
	sort.Slice(out.Walls, func(i, j int) bool {
		if out.Walls[i].Count != out.Walls[j].Count {
			return out.Walls[i].Count > out.Walls[j].Count
		}
		return out.Walls[i].Wall < out.Walls[j].Wall
	})
	return out
}

// BlocksRoute answers GET /readings/wall-blocks?days=n (default 30, at most
// 90): the cards created in the last n days, folded into walls.
type BlocksRoute struct {
	// Facts are the latest approval_seen of each card written since a time.
	Facts func(since time.Time) ([]BlockFact, error)
	// SeatOf names the seat a requester sits as; nil leaves every seat
	// unmeasured.
	SeatOf func() (func(requester string) string, error)
	Now    func() time.Time
}

func (rt BlocksRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if rt.Facts == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "this platform keeps no event ledger"})
		return
	}
	days := 30
	if v := r.URL.Query().Get("days"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 90 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "days is a whole number from 1 to 90"})
			return
		}
		days = n
	}
	now := time.Now()
	if rt.Now != nil {
		now = rt.Now()
	}
	from := now.Add(-time.Duration(days) * 24 * time.Hour)
	facts, err := rt.Facts(from)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "the event ledger could not be read: " + err.Error()})
		return
	}
	var seatOf func(string) string
	if rt.SeatOf != nil {
		if seatOf, err = rt.SeatOf(); err != nil {
			seatOf = nil
		}
	}
	writeJSON(w, http.StatusOK, ComputeBlocks(facts, seatOf, from, now))
}

// FactOfBody reads one approval_seen body as a BlockFact; false when it has
// no card number or no creation time.
func FactOfBody(body map[string]any) (BlockFact, bool) {
	str := func(k string) string { v, _ := body[k].(string); return v }
	var n int
	switch v := body["approval"].(type) {
	case float64:
		n = int(v)
	case int64:
		n = int(v)
	case int:
		n = v
	case json.Number:
		i, _ := v.Int64()
		n = int(i)
	}
	at, err := time.Parse(time.RFC3339, str("created_at"))
	if n == 0 || err != nil {
		return BlockFact{}, false
	}
	return BlockFact{Number: n, Action: str("action"), Tier: str("tier"), Env: str("env"), Status: str("status"),
		Requester: str("requester"), DecidedBy: str("decided_by"), CreatedAt: at}, true
}
