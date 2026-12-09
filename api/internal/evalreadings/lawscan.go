package evalreadings

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/evalreadings/checkup"
)

// LawScanDefinitionVersion is the version of the law_scan_<scan> readings.
// 2: the rule says what a window's value counts (a day's commits or main's
// state, by scan) and that rule versions differ; a flow record that names
// its span (since) is placed by it.
// 4: a stock record checked within lawScanNight after Chicago midnight is the
// day before's, so a day's value is there the same morning.
const LawScanDefinitionVersion = "4"

// lawScanNight is how long after Chicago midnight a stock scan's record still
// shows main at the end of the day before: the daily job is a fixed UTC time,
// 00:30 in winter and 01:30 in summer.
const lawScanNight = 3 * time.Hour

// lawScans are the scanners that report (evalreadings/checkup.LawScans).
// The ui_ scans are ZONE-2's (scripts/ui-blocks/scan.py): skill entries
// describing a block by hand, view lines writing /api/v1, view imports of an
// api/ client other than the engine's (blocks declared but not registered are
// the map's ui-block check, not a reading). ui_layer_ three read the registry
// itself: blocks drawn inside a
// block of a lower data layer, blocks with no layer, and blocks drawn after
// a block of a lower layer in a product's order. ui_hardcoded_ids counts code
// lines naming a roster seat or ledger entry id in a string literal.
// The scans read here are the ones POST /api/v1/readings/law-scan accepts: one list (checkup.LawScans), so a scan
// can never be read here and refused at the door (ui_block_standard was, 400, laws-checkup 12-09).
var lawScans = checkup.LawScans

// lawFlowScans count hits on the commits that entered main in a span (git
// log --since/--until); the others count what main's head holds.
var lawFlowScans = map[string]bool{"origin": true, "label": true}

// lawScanWhat says what one record of scan counts and which day it is.
func lawScanWhat(scan string) string {
	const rerun = " A manual run of a record without since may read another span the record does not name."
	if lawFlowScans[scan] {
		return "A record counts the hits on the commits that entered main in the span the scanner read. A record that names its span (since, until) is placed by since, so window D counts the commits of D; one that does not is placed by checked_at, and the daily run after Chicago midnight reads the Chicago day before, so there window D counts the commits of D-1. A flow: days add up." + rerun
	}
	stock := "A record counts what main's head held when the scanner ran (checked_at); one checked in the first 3 hours after Chicago midnight (the daily run) is placed in the day before, so window D shows main at the end of D; any other is placed by checked_at. Until the daily run has posted, the day that just ended has no such record. A stock: days do not add up."
	if what, ok := infraScanWhat[scan]; ok {
		return what + " " + stock
	}
	if what, ok := uiScanWhat[scan]; ok {
		return what + " Read at each repository's universe commit (laws-checkup); one record per repository, by_repo names each and the value is their sum; a repository the job could not read sends no record. " + stock
	}
	return stock
}

// infraScanWhat says what an infra scripts/laws/ scan counts, where its name
// does not say it; the unit is count.
var infraScanWhat = map[string]string{
	"owner_law": "residual_scan's owner_law.drift: rows of agent-config/OWNER_LAW.md marked landed whose file or section they name is no longer there.",
}

// uiScanWhat says what each ZONE-2 count of scripts/ui-blocks/scan.py
// counts; the unit is count for each.
var uiScanWhat = map[string]string{
	"ui_skill_ungenerated":   "ZONE-2 s2 two: lines in bifrost-trade-infra agent-config/claude/skills naming a registered block (a table row or heading) in a file with no generated header.",
	"ui_api_direct":          "ZONE-2 s1 one: lines that write /api/v1 in bifrost-platform console/src outside console/src/api/ and in bifrost-ui src, tests left out.",
	"ui_layer_inverted":      "ZONE-2 layers one: blocks of bifrost-platform console/ui-blocks.json whose within names a block showing a lower data layer than theirs (a goal drawn inside an item, by the registry's layers table) or a block the registry does not have.",
	"ui_layer_order":         "ZONE-2 layers three: in a product of bifrost-platform console/ui-blocks.json that shows a layer itself (plan), blocks drawn after a block of a lower data layer with the same within, in the product's order (rounds above their goal).",
	"ui_block_lacks":         "ZONE-2 block registry, Brief spec 1a have or lack: blocks of bifrost-platform console/ui-blocks.json lacking a part (S among families, a card summary, an ask, a line); target 0.",
	"ui_block_asks_guessed":  "ZONE-2 block registry, Brief spec 1a how good: blocks of bifrost-platform console/ui-blocks.json with every part whose ask_source is not said (the ask is not the Owner's words); lower is better.",
	"ui_block_standard":      "ZONE-2 block registry, Brief spec 5k alignment: one place per brief block of bifrost-platform console/ui-blocks.json and clause of the widget standard it misses (S, card, line, ask, tab of 14 characters at most, own card, a size above S drawn by its own card), each ref <line>/<block>: <clause> so each line reads its own; of = brief blocks x clauses; target 0.",
	"ui_widgets_outside":     "ZONE-2 block registry, Brief spec 1a have or lack over every widget drawn: <OpsSection> sections bifrost-platform console/src draws outside console/ui-blocks.json (tests left out); target 0.",
	"ui_trade_widgets":       "ZONE-2 block registry, Brief spec 1a have or lack over every widget drawn: <SectionPanel> panels bifrost-trade-frontend src draws, none of them in a block registry yet (tests left out); lower is better.",
	"ui_routes_no_block":     "ZONE-2 block registry, Brief spec 0 (an agent sees the whole system on the blocks): GET routes of bifrost-platform config/domain-ownership.json's contracts that no block of console/ui-blocks.json reads (liveness probes left out); each record's ref names the domain; lower is better.",
	"ui_events_unseen":       "ZONE-2 block registry, Brief spec 5a (sources layer): event types of bifrost-platform api/internal/bus/registry/rocket.yaml whose ref route no block of console/ui-blocks.json reads; each record's ref names the domain; lower is better.",
	"ui_events_off_register": "ZONE-2 block registry, Brief spec 5b (sources layer, its rule): bus event types the Go code of bifrost-platform declares (a constant named for a type, of the bus's three-part shape, tests left out) that api/internal/bus/registry/rocket.yaml does not list, of every type declared; a type built at run time is not seen; target 0.",
	"ui_readings_no_block":   "ZONE-2 block registry, Brief spec 5a (reads layer): evaluation reading names of bifrost-platform api/internal/evalreadings/evalreadings.go's list that no block of console/ui-blocks.json names in its reads; lower is better.",
	"ui_routes_no_tool":      "ZONE-2 block registry, Brief spec 5a (reads layer, sideways): GET routes of bifrost-platform config/domain-ownership.json's contracts an agent cannot read: no MCP tool of api/internal/mcp/tools.json calls the route, no block with a text face reads it, and console/ui-blocks.json does not say nobody asks it (liveness probes left out); each record's ref names the domain; lower is better.",
	"ui_blocks_no_summary":   "ZONE-2 block registry, Brief spec 5a (blocks layer): blocks of the brief product of bifrost-platform console/ui-blocks.json that no preset shows, less those saying why (no_summary); lower is better.",
	"ui_skills_dangling":     "ZONE-2 block registry, Brief spec 5a (assembly layer): b=<id> and preset=<id> addresses in bifrost-trade-infra agent-config/claude/skills naming no block or preset of console/ui-blocks.json; target 0.",
	"ui_code_copied":         "ZONE-2 code, Brief spec 5p (code layer): TypeScript files of bifrost-platform console/src, tests and generated files left out, that share a run of 50 tokens with another of them (code written twice), of every file read; lower is better.",
	"ui_api_copied":          "ZONE-2 code, Brief spec 5p (code layer): Go files of bifrost-platform api/, tests and generated files left out, that share a run of 50 tokens with another of them (code written twice), of every file read; lower is better.",
	"ui_page_logic":          "ZONE-2 code, Brief spec 5p (code layer): entries of bifrost-platform console/page-logic.json, the verdicts and sums the Console works out that belong behind the API, whose code still stands in the page, of every entry; lower is better.",
	"ui_layer_unset":         "ZONE-2 layers two: blocks of bifrost-platform console/ui-blocks.json, of a product that has layers, with no shows, or any whose shows names no layer of its layers table.",
	"ui_hardcoded_ids":       "ZONE-2 views read data, not ids: code lines of bifrost-platform console/src and bifrost-ui src, tests left out, whose string literals name a seat of the roster (bifrost-trade-infra agent-config/charters/seats.yaml, the whole literal) or a ledger entry (<seat>/<G|S|I|N|D|R><n>); comments do not count. A page that writes which line it serves reads the wrong line once seats change; target 0.",
	"ui_ledger_counts":       "ZONE-2 views show what reads give, R6 I41 the front end does not count the ledger: code lines of bifrost-platform console/src, tests left out, in a file handling ledger entries (it names the ledger read or a type the console gives entries: LedgerEntry, PlanItem, PlanGoal, LinePlanView, PlanStages, RoundDelivery, Rollup), that count a filtered collection of entries (entries, items, members, goals, rounds, rel, cs, tasks: .filter(..).length) or take a share of done over a total. The ledger read gives such numbers itself; target 0.",
	"ui_api_imports":         "ZONE-2 s1 two: imports, by bifrost-platform console/src files outside console/src/api/, of an api/ client other than engine.ts that requests /api/v1, tests left out.",
}

// lawScanReadings: law_scan_<scan>, the places a law scanner found across
// the repositories it scanned, from each repository's latest record in the
// window. A scanner with no record in the window is unmeasured, not zero.
func (s ledgerSource) lawScanReadings(w Window) ([]Reading, error) {
	// Rows are posted after the scan ran: read every row posted from the
	// window's start on and place each by checked_at.
	rows, err := s.ofType("law.scan.recorded", w.From, farFuture)
	if err != nil {
		return nil, fmt.Errorf("law.scan.recorded: %w", err)
	}
	latest, samples := latestLawScans(rows, w)
	out := make([]Reading, 0, len(lawScans))
	for _, scan := range lawScans {
		name := "law_scan_" + scan
		src := "infra scripts/laws/"
		if strings.HasPrefix(scan, "ui_") {
			src = "bifrost-platform scripts/ui-blocks/scan.py, run by the same daily job"
		}
		d := def("event ledger law.scan.recorded (one per scanner run and repository, POST /api/v1/readings/law-scan; "+src+")",
			"scan = "+scan+"; latest record by checked_at per repo in the window; value = sum of count over those repositories. "+lawScanWhat(scan)+
				" The label rule names the scanner's rule version; values under different rule versions are not comparable."+
				" The label stale names the repositories whose record scanned a commit other than the one the platform's universe named for that repository (platform_universe_commit): the scanner read another checkout than the one the platform knows, so that repository's count may not match it. It does not say the number is old."+
				" The label of, when every repository's record sends one, is the sum of what the scans looked at, the value being the part of it found (a layer of Brief spec 5a reads of minus value wired of of)")
		d.Version = LawScanDefinitionVersion
		d.Counts = CountsStock
		if lawFlowScans[scan] {
			d.Counts = CountsFlow
		}
		if samples[scan] == 0 {
			out = append(out, finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
				Note: "no law.scan.recorded for this scan in the window (placed by since, else checked_at, a stock checked in the first 3 hours of a day in the day before)"}, false))
			continue
		}
		repos := make([]string, 0, len(latest[scan]))
		for repo := range latest[scan] {
			repos = append(repos, repo)
		}
		sort.Strings(repos)
		total, of, ofAll := 0, 0, true
		var byRepo, stale []string
		rules := map[string]bool{}
		for _, repo := range repos {
			b := latest[scan][repo].body
			n, _ := num(b, "count")
			total += n
			if m, ok := num(b, "of"); ok {
				of += m
			} else {
				ofAll = false
			}
			byRepo = append(byRepo, fmt.Sprintf("%s %d", repo, n))
			rules[str(b, "rule")] = true
			if uc := str(b, "platform_universe_commit"); uc != "" && uc != str(b, "commit") {
				stale = append(stale, repo)
			}
		}
		ruleList := make([]string, 0, len(rules))
		for r := range rules {
			ruleList = append(ruleList, r)
		}
		sort.Strings(ruleList)
		labels := map[string]string{"by_repo": strings.Join(byRepo, ", "), "rule": strings.Join(ruleList, ", ")}
		if len(stale) > 0 {
			labels["stale"] = strings.Join(stale, ", ")
		}
		if ofAll {
			labels["of"] = strconv.Itoa(of)
		}
		out = append(out, finish(Reading{Name: name, Labels: labels, Value: count(total), Unit: "count",
			Samples: samples[scan], Window: w, Definition: d}, false))
	}
	return out, nil
}

// lawScanRec is one law.scan.recorded body and the time it was checked.
type lawScanRec struct {
	at   time.Time
	body map[string]any
}

// latestLawScans keeps, per scan and repository, the record checked last of
// those the window holds (a record naming its span by since, a stock record
// of the night by the day before, else by checked_at), and counts the records per scan. law_scan_<scan> and GET
// /readings/law-scan/places read the same records through it.
func latestLawScans(rows []eventlog.Row, w Window) (map[string]map[string]lawScanRec, map[string]int) {
	latest := map[string]map[string]lawScanRec{}
	samples := map[string]int{}
	for _, r := range rows {
		at, ok := instant(r.Body, "checked_at")
		if !ok {
			continue
		}
		// A flow record that names its span is placed by the span's start.
		if since, ok := instant(r.Body, "since"); ok {
			if !in(since, w) {
				continue
			}
		} else if !in(lawScanPlaced(str(r.Body, "scan"), at), w) {
			continue
		}
		scan, repo := str(r.Body, "scan"), str(r.Body, "repo")
		samples[scan]++
		if latest[scan] == nil {
			latest[scan] = map[string]lawScanRec{}
		}
		if cur, ok := latest[scan][repo]; !ok || at.After(cur.at) {
			latest[scan][repo] = lawScanRec{at, r.Body}
		}
	}
	return latest, samples
}

// lawScanPlaced is the instant a record without a span is placed by: its
// checked_at, or the end of the day before for a stock scan of the night.
func lawScanPlaced(scan string, at time.Time) time.Time {
	if lawFlowScans[scan] {
		return at
	}
	l := at.In(Zone)
	midnight := time.Date(l.Year(), l.Month(), l.Day(), 0, 0, 0, 0, Zone)
	if at.Sub(midnight) < lawScanNight {
		return midnight.Add(-time.Nanosecond)
	}
	return at
}
