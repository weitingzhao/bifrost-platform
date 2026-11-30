package releasepolicy_test

import (
	"reflect"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy/rptest"
)

// setV1 is a must-refuse set in the shape of the three real ones: a counter,
// a table and the test that holds them together.
const setV1 = `package mustrefuse_test

import "testing"

// caseCount is how many cases the set has.
const caseCount = 2

type mustRefuse struct{ name, want string }

var cases = []mustRefuse{
	{"a", "refused a"},
	{"b", "refused b"},
}

func TestNoCaseIsDropped(t *testing.T) {
	if len(cases) != caseCount {
		t.Fatal("dropped")
	}
}
`

const (
	caseA = "\t{\"a\", \"refused a\"},\n"
	caseB = "\t{\"b\", \"refused b\"},\n"
	caseC = "\t{\"c\", \"refused c\"},\n"
)

// set is setV1 with caseCount = count and each old→new replacement applied once.
func set(count string, edits ...string) string {
	s := strings.Replace(setV1, "const caseCount = 2", "const caseCount = "+count, 1)
	for i := 0; i+1 < len(edits); i += 2 {
		s = strings.Replace(s, edits[i], edits[i+1], 1)
	}
	return s
}

// #801 item 3: a must-refuse set that only gains cases is not a change to
// the trust root; any other change still waits for the Owner.
func TestAddOnlyCases(t *testing.T) {
	cases := []struct {
		name  string
		after string
		added int
		why   string
	}{
		// Positive controls.
		{"unchanged", setV1, 0, ""},
		{"a comment only", set("2", "// caseCount is how many", "// caseCount counts"), 0, ""},
		{"one case at the end", set("3", caseB, caseB+caseC), 1, ""},
		{"one case at the start", set("3", caseA, caseC+caseA), 1, ""},
		// Each of these waits for the Owner.
		{"a case dropped with the count", set("1", caseB, ""), 0, "case 2 of the old table is changed or dropped"},
		{"an expectation changed", set("2", `"refused b"`, `"b"`), 0, "case 2 of the old table is changed or dropped"},
		{"a case added without the count", set("2", caseB, caseB+caseC), 0, "1 cases were added and caseCount did not change"},
		{"the count raised past the cases", set("4", caseB, caseB+caseC), 0, "caseCount went 2 -> 4 and 1 cases were added"},
		{"the test body changed", set("2", `t.Fatal("dropped")`, "t.Skip()"), 0, "top-level declaration 5 changed"},
		{"a declaration added", setV1 + "\nfunc init() { cases = cases[:1] }\n", 0, "5 top-level declarations became 6"},
		{"an import added", set("2", `import "testing"`, "import (\n\t\"testing\"\n\t_ \"os\"\n)"), 0, "top-level declaration 1 changed"},
		{"the table's type changed", set("2", "var cases = []mustRefuse{", "var cases = []any{"), 0, "top-level declaration 4 changed"},
		{"does not parse", setV1 + "\nfunc {", 0, "the new file does not parse"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			n, why := releasepolicy.AddOnlyCases(setV1, c.after)
			if n != c.added || !strings.HasPrefix(why, c.why) || (c.why == "") != (why == "") {
				t.Fatalf("added %d why %q, want %d %q", n, why, c.added, c.why)
			}
		})
	}
}

const setPath = "internal/releasepolicy/mustrefuse/cases_test.go"

// additions is the self-check fixture's policy with owner_only_additions
// over the must-refuse set's test files.
func additions(doc map[string]any) {
	selfChecked(doc)
	doc["owner_only_additions"] = []map[string]any{
		{"repo": "repo-app", "paths": []string{"internal/releasepolicy/mustrefuse/*_test.go"}},
	}
}

// withSet puts a file's text at the deployed and the candidate commit; ""
// leaves it absent there.
func withSet(f *fixture, path, before, after string) {
	if before != "" {
		f.facts.Text["repo-app@"+rptest.SHA("old")+":"+path] = before
	}
	if after != "" {
		f.facts.Text["repo-app@"+rptest.SHA("new")+":"+path] = after
	}
}

// #801 item 3, in the engine. Positive control of the cases below: the
// policy names the set under owner_only_additions, the commit's CI ran it,
// and the set only gains a case or only moves.
func TestOwnerOnlyAdditionsPass(t *testing.T) {
	f := newSelfCheckFixture(t, additions)
	f.facts.Files["repo-app"] = []string{setPath}
	withSet(f, setPath, setV1, set("3", caseB, caseB+caseC))
	d := f.decide(nil)
	wantAuto(t, d)
	if want := []string{"repo-app:" + setPath}; !reflect.DeepEqual(d.OwnerOnlyAdditions, want) {
		t.Fatalf("additions = %q, want %q", d.OwnerOnlyAdditions, want)
	}
	if !strings.HasSuffix(d.ClauseText(), ",owner_only,owner_only_additions") {
		t.Fatalf("clauses = %s", d.ClauseText())
	}

	moved := "internal/releasepolicy/mustrefuse/refusals_test.go"
	f = newSelfCheckFixture(t, additions)
	f.facts.Files["repo-app"] = []string{setPath, moved}
	withSet(f, setPath, setV1, "")
	withSet(f, moved, "", setV1)
	wantAuto(t, f.decide(nil))
}

// #801 item 3: the passing release above with one thing wrong; each still
// waits for the Owner.
func TestOwnerOnlyAdditionsWithOneThingWrongWait(t *testing.T) {
	added := set("3", caseB, caseB+caseC)
	cases := map[string]struct {
		policy func(doc map[string]any)
		world  func(f *fixture)
	}{
		"a case dropped":                {world: func(f *fixture) { withSet(f, setPath, setV1, set("1", caseB, "")) }},
		"the policy names no additions": {policy: selfChecked, world: func(f *fixture) { withSet(f, setPath, setV1, added) }},
		"CI did not succeed": {world: func(f *fixture) {
			withSet(f, setPath, setV1, added)
			f.facts.Green = map[string]bool{}
		}},
		"a new file in the set": {world: func(f *fixture) {
			extra := "internal/releasepolicy/mustrefuse/extra_test.go"
			f.facts.Files["repo-app"] = []string{extra}
			withSet(f, extra, "", setV1)
		}},
		"the set deleted":         {world: func(f *fixture) { withSet(f, setPath, setV1, "") }},
		"the file cannot be read": {world: func(f *fixture) {}},
		"an owner-only file outside the candidates": {world: func(f *fixture) {
			f.facts.Files["repo-app"] = []string{"internal/releasepolicy/mustrefuse/testdata/policy.json"}
		}},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			policy := c.policy
			if policy == nil {
				policy = additions
			}
			f := newSelfCheckFixture(t, policy)
			f.facts.Files["repo-app"] = []string{setPath}
			c.world(f)
			d := f.decide(nil)
			if d.Auto || !strings.Contains(strings.Join(d.Reasons, "; "), "touches owner-only paths: ") || len(d.OwnerOnlyAdditions) != 0 {
				t.Fatalf("auto=%v reasons=%q additions=%q", d.Auto, d.Reasons, d.OwnerOnlyAdditions)
			}
		})
	}
}

// #801 item 2 (#692): the owner-only and trust-anchor rules judge the
// difference of the deployed and the candidate trees, so a path a commit in
// the range touched and a later commit put back is no change.
func TestTrustRulesJudgeTheTreeDifference(t *testing.T) {
	f := newSelfCheckFixture(t, nil)
	f.facts.Files["repo-app"] = []string{"docs/readme.md", anchorFile, ownerOnlyFile}
	f.facts.TreeFiles = map[string][]string{"repo-app": {"docs/readme.md"}}
	d := f.decide(nil)
	wantAuto(t, d)
	if !strings.HasSuffix(d.ClauseText(), ",no_trust_anchor_change,owner_only") || len(d.SelfCheckedAnchors) != 0 {
		t.Fatalf("clauses = %s self-checked = %q", d.ClauseText(), d.SelfCheckedAnchors)
	}

	// Positive control: the owner-only path in the tree difference waits.
	f.facts.TreeFiles["repo-app"] = []string{"docs/readme.md", ownerOnlyFile}
	if d := f.decide(nil); d.Auto {
		t.Fatalf("auto with an owner-only path in the tree difference")
	}

	// The tree difference unread: the commits' union is judged.
	f.facts.TreeFiles = nil
	if d := f.decide(nil); d.Auto {
		t.Fatalf("auto with no tree difference to read")
	}
}
