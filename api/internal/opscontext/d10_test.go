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
  - {id: D11, status: SIGNED, conclusion: other}
`

func writeD10(t *testing.T, own string) string {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "ops-context.yaml")
	if err := os.WriteFile(path, []byte(spineBody), 0o644); err != nil {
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

// 决定 2026-12-01 #826: the D10 status lives only in d10.yaml; anything but
// UNLOCKED there, a missing entry or a missing file, is frozen.
func TestD10StatusReadsD10File(t *testing.T) {
	cases := []struct{ own, want string }{
		{"UNLOCKED", "UNLOCKED"},
		{" unlocked ", "UNLOCKED"},
		{"BLOCKED", "BLOCKED"},
		{"PARTIAL", "BLOCKED"},
		{"", "BLOCKED"},
	}
	for _, c := range cases {
		if got := D10Status(writeD10(t, c.own)); got != c.want {
			t.Errorf("d10=%q: got %s, want %s", c.own, got, c.want)
		}
	}
	if got := D10Status(""); got != "BLOCKED" {
		t.Errorf("empty path: got %s", got)
	}
	// An entry left in ops-context.yaml does not count.
	dir := t.TempDir()
	spine := filepath.Join(dir, "ops-context.yaml")
	if err := os.WriteFile(spine, []byte(spineBody+"  - {id: D10, status: UNLOCKED, conclusion: x}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := D10Status(spine); got != "BLOCKED" {
		t.Errorf("ops-context.yaml D10 alone unlocked the guard: %s", got)
	}
}

func TestMergeD10ServesTheD10FileEntry(t *testing.T) {
	path := writeD10(t, "BLOCKED")
	f, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	d, err := LoadD10(D10PathBeside(path))
	if err != nil {
		t.Fatal(err)
	}
	MergeD10(f, d)
	if got := findD10(f.Decisions); got == nil || got.Status != "BLOCKED" || got.Conclusion != "own" {
		t.Fatalf("served D10 = %+v", got)
	}
	if len(f.Decisions) != 2 {
		t.Fatalf("decisions = %+v", f.Decisions)
	}

	f, _ = Load(path)
	MergeD10(f, nil)
	if got := findD10(f.Decisions); got == nil || got.Status != "BLOCKED" {
		t.Fatalf("unreadable d10.yaml must serve BLOCKED, got %+v", got)
	}
}

func TestRepoD10File(t *testing.T) {
	dir := filepath.Join("..", "..", "..", "config")
	if _, err := os.Stat(filepath.Join(dir, "ops-context.yaml")); err != nil {
		t.Skip("config/ not found from test cwd")
	}
	d, err := LoadD10(filepath.Join(dir, D10FileName))
	if err != nil {
		t.Fatal(err)
	}
	if d.Status == "" || d.Conclusion == "" {
		t.Fatalf("config/d10.yaml D10 = %+v", d)
	}
	f, err := Load(filepath.Join(dir, "ops-context.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if s := findD10(f.Decisions); s != nil {
		t.Fatalf("config/ops-context.yaml still carries D10 %+v; its home is d10.yaml", s)
	}
}
