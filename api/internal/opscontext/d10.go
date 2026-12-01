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
// guards, so the rest of ops-context.yaml can change through normal landing.
const D10FileName = "d10.yaml"

// D10PathBeside returns d10.yaml in the directory of opsContextPath.
func D10PathBeside(opsContextPath string) string {
	return filepath.Join(filepath.Dir(opsContextPath), D10FileName)
}

// LoadD10 reads decisions[id=D10] from d10.yaml. The file has the same
// decisions list shape as ops-context.yaml and holds one entry.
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

// D10Status is UNLOCKED only when ops-context.yaml and d10.yaml beside it
// both say UNLOCKED. A missing file, a missing entry or any other value is
// BLOCKED. Both files are read until the D10 entry leaves ops-context.yaml
// (决定 2026-12-01 #826).
func D10Status(opsContextPath string) string {
	opsContextPath = strings.TrimSpace(opsContextPath)
	if opsContextPath == "" {
		return "BLOCKED"
	}
	var spine string
	if f, err := Load(opsContextPath); err == nil {
		if d := findD10(f.Decisions); d != nil {
			spine = d.Status
		}
	}
	var own string
	if d, err := LoadD10(D10PathBeside(opsContextPath)); err == nil {
		own = d.Status
	}
	return stricterD10(spine, own)
}

// MergeD10 makes the D10 entry that ops-context readers see carry the
// combined status of both files, so GET /api/v1/context keeps its shape.
// d may be nil when d10.yaml could not be read; the entry is then BLOCKED.
func MergeD10(f *File, d *Decision) {
	if f == nil {
		return
	}
	own := ""
	if d != nil {
		own = d.Status
	}
	for i := range f.Decisions {
		if strings.TrimSpace(f.Decisions[i].ID) == "D10" {
			f.Decisions[i].Status = stricterD10(f.Decisions[i].Status, own)
			return
		}
	}
	if d != nil {
		entry := *d
		entry.Status = stricterD10("", own)
		f.Decisions = append(f.Decisions, entry)
	}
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

func stricterD10(a, b string) string {
	if isUnlocked(a) && isUnlocked(b) {
		return "UNLOCKED"
	}
	return "BLOCKED"
}

func isUnlocked(s string) bool {
	return strings.EqualFold(strings.TrimSpace(s), "UNLOCKED")
}
