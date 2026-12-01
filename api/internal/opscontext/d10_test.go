package opscontext

import (
	"os"
	"path/filepath"
	"testing"
)

const spineBody = `meta: {version: "1", catalog_version: test}
deployment: {phase: test}
focus: {headline: test}
milestones:
  - {id: m, status: OPEN}
decisions:
`

func writeD10Pair(t *testing.T, spine, own string) string {
	t.Helper()
	dir := t.TempDir()
	body := spineBody
	if spine != "" {
		body += "  - {id: D10, status: " + spine + ", conclusion: test}\n"
	}
	path := filepath.Join(dir, "ops-context.yaml")
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if own != "" {
		d := "decisions:\n  - {id: D10, status: " + own + ", conclusion: own}\n"
		if err := os.WriteFile(filepath.Join(dir, D10FileName), []byte(d), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return path
}

// 决定 2026-12-01 #826: D10 moves to d10.yaml; while both files carry it,
// unlocking needs both, and a missing side counts as frozen.
func TestD10StatusNeedsBothFilesUnlocked(t *testing.T) {
	cases := []struct {
		spine, own, want string
	}{
		{"UNLOCKED", "UNLOCKED", "UNLOCKED"},
		{"unlocked", " UNLOCKED ", "UNLOCKED"},
		{"UNLOCKED", "BLOCKED", "BLOCKED"},
		{"BLOCKED", "UNLOCKED", "BLOCKED"},
		{"UNLOCKED", "", "BLOCKED"},
		{"", "UNLOCKED", "BLOCKED"},
		{"UNLOCKED", "PARTIAL", "BLOCKED"},
	}
	for _, c := range cases {
		path := writeD10Pair(t, c.spine, c.own)
		if got := D10Status(path); got != c.want {
			t.Errorf("spine=%q d10=%q: got %s, want %s", c.spine, c.own, got, c.want)
		}
	}
	if got := D10Status(""); got != "BLOCKED" {
		t.Errorf("empty path: got %s", got)
	}
}

func TestMergeD10ServesTheStricterStatus(t *testing.T) {
	path := writeD10Pair(t, "UNLOCKED", "BLOCKED")
	f, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	d, err := LoadD10(D10PathBeside(path))
	if err != nil {
		t.Fatal(err)
	}
	MergeD10(f, d)
	if got := findD10(f.Decisions); got == nil || got.Status != "BLOCKED" || got.Conclusion != "test" {
		t.Fatalf("merged D10 = %+v", got)
	}

	f, _ = Load(path)
	MergeD10(f, nil)
	if got := findD10(f.Decisions); got == nil || got.Status != "BLOCKED" {
		t.Fatalf("unreadable d10.yaml must serve BLOCKED, got %+v", got)
	}

	f, _ = Load(writeD10Pair(t, "", "UNLOCKED"))
	d, _ = LoadD10(D10PathBeside(writeD10Pair(t, "", "UNLOCKED")))
	MergeD10(f, d)
	if got := findD10(f.Decisions); got == nil || got.Status != "BLOCKED" || got.Conclusion != "own" {
		t.Fatalf("D10 only in d10.yaml must be served, BLOCKED while the spine lacks it: %+v", got)
	}
}

func TestRepoD10FileAgreesWithSpine(t *testing.T) {
	dir := filepath.Join("..", "..", "..", "config")
	spine := filepath.Join(dir, "ops-context.yaml")
	if _, err := os.Stat(spine); err != nil {
		t.Skip("config/ops-context.yaml not found from test cwd")
	}
	f, err := Load(spine)
	if err != nil {
		t.Fatal(err)
	}
	d, err := LoadD10(filepath.Join(dir, D10FileName))
	if err != nil {
		t.Fatal(err)
	}
	s := findD10(f.Decisions)
	if s == nil || *s != *d {
		t.Fatalf("config/d10.yaml D10 %+v differs from ops-context.yaml %+v", d, s)
	}
}
