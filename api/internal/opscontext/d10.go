package opscontext

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"gopkg.in/yaml.v3"
)

// D10FileName is the file that holds the D10 trade-execution freeze status,
// next to ops-context.yaml. It is the path the signed no_d10_paths list
// guards, so ops-context.yaml changes through normal landing.
const D10FileName = "d10.yaml"

// D10PathBeside returns d10.yaml in the directory of opsContextPath.
func D10PathBeside(opsContextPath string) string {
	return filepath.Join(filepath.Dir(opsContextPath), D10FileName)
}

// LoadD10 reads decisions[id=D10] from d10.yaml: a decisions list with one
// entry, the shape ops-context.yaml uses for the others.
func LoadD10(path string) (*Decision, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read d10 %s: %w", path, err)
	}
	var file struct {
		Decisions []Decision `yaml:"decisions"`
	}
	if err := yaml.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("parse d10 %s: %w", path, err)
	}
	if d := findD10(file.Decisions); d != nil {
		return d, nil
	}
	return nil, fmt.Errorf("d10 %s: no decisions[id=D10]", path)
}

// D10Status reads decisions[id=D10].status from d10.yaml beside
// opsContextPath: UNLOCKED only when it says UNLOCKED; a missing file, a
// missing entry or any other value is BLOCKED (决定 2026-12-01 #826).
func D10Status(opsContextPath string) string {
	opsContextPath = strings.TrimSpace(opsContextPath)
	if opsContextPath == "" {
		return "BLOCKED"
	}
	d, err := LoadD10(D10PathBeside(opsContextPath))
	if err != nil || !isUnlocked(d.Status) {
		return "BLOCKED"
	}
	return "UNLOCKED"
}

// MergeD10 puts the d10.yaml entry into the decisions ops-context readers
// see, so GET /api/v1/context keeps serving D10. d is nil when d10.yaml could
// not be read; the entry is then BLOCKED. An entry ops-context.yaml still
// carries is replaced, its text kept.
func MergeD10(f *File, d *Decision) {
	if f == nil {
		return
	}
	status := "BLOCKED"
	if d != nil && isUnlocked(d.Status) {
		status = "UNLOCKED"
	}
	for i := range f.Decisions {
		if strings.TrimSpace(f.Decisions[i].ID) == "D10" {
			f.Decisions[i].Status = status
			return
		}
	}
	entry := Decision{ID: "D10", Conclusion: "d10.yaml could not be read"}
	if d != nil {
		entry = *d
	}
	entry.Status = status
	f.Decisions = append(f.Decisions, entry)
}

func findD10(ds []Decision) *Decision {
	for i := range ds {
		if strings.TrimSpace(ds[i].ID) == "D10" {
			d := ds[i]
			return &d
		}
	}
	return nil
}

func isUnlocked(s string) bool {
	return strings.EqualFold(strings.TrimSpace(s), "UNLOCKED")
}
