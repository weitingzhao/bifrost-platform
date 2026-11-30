package unitscript

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// unit-check on a throwaway repository: what it writes when its checks pass,
// when one fails, and when the repository has none of them.
func runCheck(t *testing.T, files map[string]string) outcome {
	t.Helper()
	root, result := t.TempDir(), t.TempDir()
	repo := filepath.Join(root, "some-repo")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, body := range files {
		p := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	cmd := exec.Command(script(t, "unit-check"))
	cmd.Dir = repo
	cmd.Env = append(os.Environ(), "UNIT_RESULT_DIR="+result)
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
	return o
}

func TestUnitCheckResults(t *testing.T) {
	// 2026-11-30 walls review: the spine-catalog check was removed (it compared
	// two hand-kept copies); code-health is the one check left.
	// The ratchet is called with the workspace root and the repository's name.
	const scan = "bifrost-trade-infra/agent-config/scripts/code-health/scan.sh"
	scanOK := "#!/bin/bash\n[ \"$1\" = --root ] && [ -d \"$2/some-repo\" ] && [ \"$3\" = --repo ] && [ \"$4\" = some-repo ]\n"
	for name, tc := range map[string]struct {
		files                map[string]string
		exit                 int
		class, failed, tests string // tests: what it starts and ends with
	}{
		"the check passes":       {map[string]string{scan: scanOK}, 0, "", "", "1 |1 0"},
		"the check fails":        {map[string]string{scan: "#!/bin/bash\nexit 3\n"}, 1, "test", "code-health", "1 |1 0"},
		"infra is not beside it": {map[string]string{}, 0, "", "", "1 |0 1"},
	} {
		o := runCheck(t, tc.files)
		start, end, _ := strings.Cut(tc.tests, "|")
		if o.exit != tc.exit || o.failClass != tc.class || o.failedTests != tc.failed || !strings.HasPrefix(o.tests, start) || !strings.HasSuffix(o.tests, end) || len(strings.Fields(o.tests)) != 4 {
			t.Errorf("%s: exit %d, fail-class %q, failed-tests %q, tests %q", name, o.exit, o.failClass, o.failedTests, o.tests)
		}
	}
}
