package delivery

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// The release-window table lives in infra scripts/release/window_decision.py;
// infra's check-release-chain.py holds the Tekton task's inline copy to it.
// windowPipelines is the third copy and nothing compared it (R6:6.6-5, I38):
// this test reads the pinned infra's table and requires the Go one to match,
// so a change to either side fails platform CI instead of drifting.

var (
	pyBlock  = regexp.MustCompile(`(?ms)^(GUARDED|TRADE_REPOS|TRADE_PIPELINES|SHA_PIPELINES) = (?:frozenset\()?\{\n(.*?)^\}`)
	pyEntry  = regexp.MustCompile(`^\s*"([^"]+)":\s*(?:frozenset\(\{(.*)\}\)|(TRADE_REPOS)),?\s*$`)
	pyQuoted = regexp.MustCompile(`"([^"]+)"`)
)

type pyWindowTable struct {
	repos    map[string][]string // pipeline -> sorted repos
	mustHold map[string]bool
	sha      map[string]bool
}

func readWindowDecision(t *testing.T) pyWindowTable {
	t.Helper()
	path := filepath.Join(infraTektonDir(t), "../../../scripts/release/window_decision.py")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("window_decision.py: %v", err)
	}
	blocks := map[string]string{}
	for _, m := range pyBlock.FindAllStringSubmatch(string(raw), -1) {
		blocks[m[1]] = m[2]
	}
	for _, name := range []string{"GUARDED", "TRADE_REPOS", "TRADE_PIPELINES", "SHA_PIPELINES"} {
		if blocks[name] == "" {
			t.Fatalf("window_decision.py: %s not found; this parser needs updating with it", name)
		}
	}
	quoted := func(s string) []string {
		var out []string
		for _, q := range pyQuoted.FindAllStringSubmatch(s, -1) {
			out = append(out, q[1])
		}
		sort.Strings(out)
		return out
	}
	trade := quoted(blocks["TRADE_REPOS"])
	tbl := pyWindowTable{repos: map[string][]string{}, mustHold: map[string]bool{}, sha: map[string]bool{}}
	entries := func(block string, hold bool) {
		for _, line := range strings.Split(block, "\n") {
			if strings.TrimSpace(line) == "" {
				continue
			}
			m := pyEntry.FindStringSubmatch(line)
			if m == nil {
				t.Fatalf("window_decision.py: cannot read %q", line)
			}
			if m[3] != "" {
				tbl.repos[m[1]] = trade
			} else {
				tbl.repos[m[1]] = quoted(m[2])
			}
			tbl.mustHold[m[1]] = hold
		}
	}
	entries(blocks["GUARDED"], true) // MUST_HOLD = frozenset(GUARDED)
	entries(blocks["TRADE_PIPELINES"], false)
	for _, p := range quoted(blocks["SHA_PIPELINES"]) {
		tbl.sha[p] = true
	}
	return tbl
}

func TestWindowPipelinesMatchInfraWindowDecision(t *testing.T) {
	py := readWindowDecision(t)
	if len(py.repos) != len(windowPipelines) {
		t.Errorf("window_decision.py names %d pipelines, windowPipelines %d", len(py.repos), len(windowPipelines))
	}
	for name, want := range py.repos {
		got, ok := windowPipelines[name]
		if !ok {
			t.Errorf("%s: in window_decision.py, not in windowPipelines", name)
			continue
		}
		if g := sortedKeys(got.repos); g != strings.Join(want, ",") {
			t.Errorf("%s repos: Go %s, window_decision.py %s", name, g, strings.Join(want, ","))
		}
		if got.required != py.mustHold[name] {
			t.Errorf("%s must hold: Go %t, window_decision.py %t", name, got.required, py.mustHold[name])
		}
	}
	// The platform also asks a full SHA of bifrost-build-operator-plane, which
	// takes no window and has no Tekton window task; every pipeline infra asks
	// it of must be asked here too.
	for name := range py.sha {
		if !shaRevisionPipelines[name] {
			t.Errorf("%s: window_decision.py asks a full SHA, shaRevisionPipelines does not", name)
		}
	}
}

func TestWindowDecisionParserRefusesAnUnknownLine(t *testing.T) {
	if pyEntry.MatchString(`    "bifrost-x": some_other_set(),`) {
		t.Fatal("an entry the parser does not understand must not read as a match")
	}
	if m := pyEntry.FindStringSubmatch(`    "bifrost-deliver-stg": TRADE_REPOS,`); m == nil || m[3] != "TRADE_REPOS" {
		t.Fatal("a TRADE_REPOS entry must read")
	}
}
