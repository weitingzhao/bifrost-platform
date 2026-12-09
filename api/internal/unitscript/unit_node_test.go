package unitscript

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The node script with npm and vitest stood in for: what it writes for each
// way a task ends. The stand-ins are a fake npm (FAKE_NPM_FAIL names what
// fails: ci, type-check, lint, build) and a fake npx that writes the vitest
// report FAKE_VITEST_REPORT and exits FAKE_VITEST_EXIT. The script itself
// and its node program are the real ones, so node is needed: the Go image CI
// tests in has none and the test is skipped there (it runs on a developer's
// machine; the real runs are the unit tasks themselves).
func runNode(t *testing.T, task string, env ...string) outcome {
	t.Helper()
	return runNodeRun(t, task, env...).outcome
}

// nodeRun is one run of the script: its results, its output, the npm and npx
// calls it made and the checkout it ran in ({src} in env is that checkout).
type nodeRun struct {
	outcome
	out, calls, src, install string
}

func runNodeRun(t *testing.T, task string, env ...string) nodeRun {
	t.Helper()
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node is not installed")
	}
	dir, bin, result := t.TempDir(), t.TempDir(), t.TempDir()
	write := func(p, body string, mode os.FileMode) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), mode); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(dir, "pkg", "package.json"), `{"name":"p","dependencies":{"beside":"file:../beside","left-pad":"1.0.0"}}`, 0o644)
	write(filepath.Join(dir, "pkg", "package-lock.json"), `{"lockfileVersion":3}`, 0o644)
	write(filepath.Join(dir, "beside", "package.json"), `{"name":"beside"}`, 0o644)
	write(filepath.Join(dir, "beside", "dist", "ui.css"), "", 0o644)
	write(filepath.Join(dir, "pkg", "src", "a.test.ts"), "", 0o644)
	write(filepath.Join(dir, "pkg", "src", "b.test.tsx"), "", 0o644)
	write(filepath.Join(dir, "pkg", "node_modules", "x", "c.test.ts"), "", 0o644)
	write(filepath.Join(bin, "npm"), `#!/bin/sh
echo "npm $* in $(pwd)" >> "$FAKE_LOG"
case " $FAKE_NPM_FAIL " in *" $1 "*|*" ${2:-} "*) exit 1 ;; esac
# FAKE_NPM_SHARED_FAILS: an install with the shared cache (none of its own) fails.
[ -n "${FAKE_NPM_SHARED_FAILS:-}" ] && [ "$1" = ci ] && [ -z "${npm_config_cache:-}" ] && exit 1
exit 0
`, 0o755)
	write(filepath.Join(bin, "npx"), `#!/bin/sh
echo "npx $*" >> "$FAKE_LOG"
for a in "$@"; do case "$a" in --outputFile.json=*) [ -n "${FAKE_VITEST_REPORT:-}" ] && printf '%s' "$FAKE_VITEST_REPORT" > "${a#--outputFile.json=}" ;; esac; done
exit "${FAKE_VITEST_EXIT:-0}"
`, 0o755)
	log := filepath.Join(result, "calls.log")
	cmd := exec.Command(script(t, "unit-node"), task)
	if task != "install" { // the pipeline calls unit-node itself for that one
		cmd = exec.Command(script(t, "unit-console-"+task))
	}
	cmd.Dir = filepath.Join(dir, "pkg")
	env = append([]string(nil), env...)
	for i, e := range env {
		env[i] = strings.ReplaceAll(e, "{src}", dir)
	}
	cmd.Env = append(os.Environ(), append([]string{"UNIT_RESULT_DIR=" + result, "PATH=" + bin + ":" + os.Getenv("PATH"), "FAKE_LOG=" + log, "UNIT_CACHE="}, env...)...)
	out, err := cmd.CombinedOutput()
	o := outcome{}
	if exit, ok := err.(*exec.ExitError); ok {
		o.exit = exit.ExitCode()
	} else if err != nil {
		t.Fatalf("the script did not run: %v\n%s", err, out)
	}
	read := func(name string) string {
		b, err := os.ReadFile(filepath.Join(result, name))
		if err != nil {
			t.Fatalf("no result %s: %v\n%s", name, err, out)
		}
		return string(b)
	}
	o.tests, o.failedTests, o.failClass = read("tests"), read("failed-tests"), read("fail-class")
	install, _ := os.ReadFile(filepath.Join(result, "install"))
	calls, _ := os.ReadFile(log)
	// The package beside is installed before this one, each in its directory (a second try
	// in the same directory is one install).
	var installs []string
	for _, l := range strings.Split(strings.TrimSpace(string(calls)), "\n") {
		if strings.HasPrefix(l, "npm ci ") && (len(installs) == 0 || installs[len(installs)-1] != l) {
			installs = append(installs, l)
		}
	}
	if len(installs) >= 2 && !strings.Contains(string(out), "installing") {
		if !strings.Contains(installs[0], "npm ci --prefer-offline in") || !strings.HasSuffix(installs[0], "/beside") || !strings.HasSuffix(installs[1], "/pkg") {
			t.Errorf("install order: %q then %q", installs[0], installs[1])
		}
	}
	if !strings.Contains(string(out), "unit-node: install ") && o.exit == 0 {
		t.Errorf("the output does not say how long the install took:\n%s", out)
	}
	return nodeRun{outcome: o, out: string(out), calls: string(calls), src: dir, install: string(install)}
}

func TestUnitNodeResults(t *testing.T) {
	const pass = `{"numTotalTests":3,"numPassedTests":2,"numFailedTests":0,"numPendingTests":1,"testResults":[{"name":"src/a.test.ts","status":"passed","assertionResults":[{"status":"passed","fullName":"a one"}]}]}`
	const red = `{"numTotalTests":3,"numPassedTests":1,"numFailedTests":2,"testResults":[{"name":"src/a.test.ts","status":"failed","assertionResults":[{"status":"failed","fullName":"a two, with a comma","failureMessages":["expected 1 to be 2"]},{"status":"failed","fullName":"a slow one","failureMessages":["Error: Test timed out in 5000ms."]}]}]}`
	const slow = `{"numTotalTests":2,"numPassedTests":1,"numFailedTests":1,"testResults":[{"name":"src/a.test.ts","status":"failed","assertionResults":[{"status":"failed","fullName":"a slow one","failureMessages":["Error: Test timed out in 5000ms."]}]}]}`
	const broken = `{"numTotalTests":0,"numPassedTests":0,"numFailedTests":0,"testResults":[{"name":"src/a.test.ts","status":"failed","assertionResults":[]}]}`
	for name, tc := range map[string]struct {
		task  string
		env   []string
		exit  int
		class string
		tests string // what the tests result starts and ends with
		fails string
	}{
		"tests pass":                     {"test", []string{"FAKE_VITEST_REPORT=" + pass}, 0, "", "3 |2 1", ""},
		"a red test":                     {"test", []string{"FAKE_VITEST_REPORT=" + red, "FAKE_VITEST_EXIT=1"}, 1, "test", "3 |3 0", "src/a.test.ts > a slow one,src/a.test.ts > a two; with a comma"},
		"every failure is a timeout":     {"test", []string{"FAKE_VITEST_REPORT=" + slow, "FAKE_VITEST_EXIT=1"}, 1, "", "2 |2 0", "src/a.test.ts > a slow one"},
		"a test file that does not load": {"test", []string{"FAKE_VITEST_REPORT=" + broken, "FAKE_VITEST_EXIT=1"}, 1, "build", "0 |0 0", ""},
		"vitest dies with no report":     {"test", []string{"FAKE_VITEST_EXIT=137"}, 137, "", "", ""},
		"the install fails":              {"test", []string{"FAKE_NPM_FAIL=ci"}, 1, "", "", ""},
		// 2026-12-03: errno -116 on the shared cache in the install of the package beside
		// (bifrost-ui), which had no second try; both installs now take one.
		"the shared cache fails": {"test", []string{"FAKE_VITEST_REPORT=" + pass, "FAKE_NPM_SHARED_FAILS=1"}, 0, "", "3 |2 1", ""},
		"typecheck passes":       {"typecheck", nil, 0, "", "", ""},
		"typecheck fails":        {"typecheck", []string{"FAKE_NPM_FAIL=type-check"}, 1, "build", "", ""},
		"lint fails":             {"lint", []string{"FAKE_NPM_FAIL=lint"}, 1, "test", "", ""},
		"build fails":            {"build", []string{"FAKE_NPM_FAIL=build"}, 1, "build", "", ""},
	} {
		o := runNode(t, tc.task, tc.env...)
		start, end, _ := strings.Cut(tc.tests, "|")
		if o.exit != tc.exit || o.failClass != tc.class || o.failedTests != tc.fails || !strings.HasPrefix(o.tests, start) || !strings.HasSuffix(o.tests, end) {
			t.Errorf("%s: exit %d, fail-class %q, tests %q, failed-tests %q", name, o.exit, o.failClass, o.tests, o.failedTests)
		}
		// The list the parts are cut from is the package's test files, not its dependencies'.
		if tc.tests != "" && (len(strings.Fields(o.tests)) != 4 || len(strings.Fields(o.tests)[1]) != 64) {
			t.Errorf("%s: the list hash is %q", name, strings.Fields(o.tests)[1])
		}
	}
	a := runNode(t, "test", "FAKE_VITEST_REPORT="+pass, "UNIT_SHARD_INDEX=1", "UNIT_SHARD_TOTAL=4")
	b := runNode(t, "test", "FAKE_VITEST_REPORT="+pass)
	if strings.Fields(a.tests)[1] != strings.Fields(b.tests)[1] {
		t.Error("two parts of one package report different lists")
	}
}

// I15, 2026-12-04: one installed tree per lockfile, shared over UNIT_CACHE.
// Round 3 of the experiment linked only node_modules and the console could not
// read ../../bifrost-ui/dist (typecheck, build and test files failed), hence
// the dist link checked here.
func TestUnitNodeSharedTree(t *testing.T) {
	const pass = `{"numTotalTests":1,"numPassedTests":1,"numFailedTests":0,"testResults":[]}`
	cache := t.TempDir()
	env := []string{"FAKE_VITEST_REPORT=" + pass, "UNIT_CACHE=" + cache, "UNIT_SRC={src}"}
	installs := func(r nodeRun) int { return strings.Count(r.calls, "npm ci ") }

	first := runNodeRun(t, "test", env...)
	if first.exit != 0 || installs(first) == 0 || !strings.Contains(first.out, "unit-node: shared tree stored ") {
		t.Fatalf("the first task installs and stores the tree: exit %d, %d installs\n%s", first.exit, installs(first), first.out)
	}
	second := runNodeRun(t, "test", env...)
	if second.exit != 0 || installs(second) != 0 || !strings.Contains(second.out, "unit-node: shared tree "+cache) {
		t.Fatalf("the next task links to the tree and installs nothing: exit %d, %d installs\n%s", second.exit, installs(second), second.out)
	}
	for _, p := range []string{"pkg/node_modules/x", "beside/dist"} {
		if fi, err := os.Lstat(filepath.Join(second.src, p)); err != nil || fi.Mode()&os.ModeSymlink == 0 {
			t.Errorf("%s is not linked to the shared tree: %v", p, err)
		}
	}
	if _, err := os.Stat(filepath.Join(second.src, "beside", "dist", "ui.css")); err != nil {
		t.Errorf("what the package beside built is not readable through the link: %v", err)
	}
	if second.tests != first.tests {
		t.Errorf("the tests differ with the shared tree: %q, %q", second.tests, first.tests)
	}
	// The pipeline's console steps install through it and nothing more (I15).
	only := runNodeRun(t, "install", env...)
	if only.exit != 0 || only.calls != "" || !strings.Contains(only.install, " hit ") {
		t.Errorf("install links to the tree and runs nothing: exit %d, calls %q, install %q", only.exit, only.calls, only.install)
	}
	if _, err := os.Stat(filepath.Join(only.src, "pkg", "node_modules", "x")); err != nil {
		t.Errorf("install leaves node_modules linked: %v", err)
	}
	if red := runNodeRun(t, "install", "FAKE_NPM_FAIL=ci"); red.exit == 0 {
		t.Error("install passes though npm ci failed")
	}
	off := runNodeRun(t, "test", append(env, "UNIT_NODE_SHARED_TREE=0")...)
	if installs(off) == 0 || strings.Contains(off.out, "shared tree") {
		t.Errorf("UNIT_NODE_SHARED_TREE=0 installs without the tree:\n%s", off.out)
	}
	// I23 (2026-12-04): each install says how it went in the result install,
	// "<seconds> <hit|miss|off> <errno or ->", read by unitexec.Receive.
	for want, r := range map[string]nodeRun{"miss": first, "hit": second, "off": off} {
		if f := strings.Fields(r.install); len(f) != 3 || f[1] != want || f[2] != "-" || strings.Trim(f[0], "0123456789") != "" {
			t.Errorf("the %s install's result: %q", want, r.install)
		}
	}

	// 2026-12-05 (unit-4f6593d53bf0ef89-197): a tree that lost part of its
	// packages but kept .done was linked, and every console task went red
	// while CI was green. A tree that is not whole goes; the task installs.
	treeDirs, _ := filepath.Glob(filepath.Join(cache, "node-trees", "*", "pkg", "node_modules", "x"))
	if len(treeDirs) != 1 {
		t.Fatalf("one stored tree with pkg/node_modules/x, got %v", treeDirs)
	}
	if err := os.RemoveAll(treeDirs[0]); err != nil {
		t.Fatal(err)
	}
	healed := runNodeRun(t, "test", env...)
	if healed.exit != 0 || installs(healed) == 0 || !strings.Contains(healed.out, "is not whole") || !strings.Contains(healed.out, "unit-node: shared tree stored ") {
		t.Errorf("a tree missing a package is not linked; the task installs and stores it again: exit %d, %d installs\n%s", healed.exit, installs(healed), healed.out)
	}
	if again := runNodeRun(t, "test", env...); installs(again) != 0 {
		t.Errorf("the tree stored again is linked: %d installs\n%s", installs(again), again.out)
	}

	// Only the newest trees stay: with the stored one gone, the next task
	// stores it again beside nine older ones.
	trees := filepath.Join(cache, "node-trees")
	if err := os.RemoveAll(trees); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 9; i++ {
		old := filepath.Join(trees, "old"+string(rune('a'+i)))
		if err := os.MkdirAll(old, 0o755); err != nil {
			t.Fatal(err)
		}
		past := time.Now().Add(-time.Duration(i+1) * time.Hour)
		if err := os.Chtimes(old, past, past); err != nil {
			t.Fatal(err)
		}
	}
	runNodeRun(t, "test", env...)
	left, _ := os.ReadDir(trees)
	if len(left) != 8 {
		var names []string
		for _, e := range left {
			names = append(names, e.Name())
		}
		t.Errorf("%d trees kept, want 8: %v", len(left), names)
	}
	if _, err := os.Stat(filepath.Join(trees, "olda")); err != nil {
		t.Errorf("the newest old tree went: %v", err)
	}

	// A tree used in the last 30 minutes stays past the eight: a task may
	// still read it (2026-12-05, same incident). Positive control: the hours-old
	// trees above went.
	if err := os.RemoveAll(trees); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 9; i++ {
		recent := filepath.Join(trees, "recent"+string(rune('a'+i)))
		if err := os.MkdirAll(recent, 0o755); err != nil {
			t.Fatal(err)
		}
		past := time.Now().Add(-time.Duration(i+1) * time.Minute)
		if err := os.Chtimes(recent, past, past); err != nil {
			t.Fatal(err)
		}
	}
	runNodeRun(t, "test", env...)
	if left, _ := os.ReadDir(trees); len(left) != 10 {
		t.Errorf("%d trees left, want all 10 (none unused for 30 minutes)", len(left))
	}
}
