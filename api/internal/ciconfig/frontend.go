package ciconfig

import (
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/unitplan"
	"sort"
	"strings"
)

type frontendDeclaration struct {
	Root   string               `json:"root"`
	Groups map[string]Ownership `json:"groups"`
}
type FrontendGroup struct {
	SourceInputs      []string `json:"source_inputs"`
	TestInputs        []string `json:"test_inputs"`
	Path              string   `json:"path"`
	Files             []string `json:"files"`
	Imports           []string `json:"imports"`
	TestImports       []string `json:"test_imports"`
	ExternalImports   []string `json:"external_imports"`
	UnresolvedImports []string `json:"unresolved_imports"`
	Ownership
}
type FrontendView struct {
	Root              string          `json:"root"`
	Module            string          `json:"module"`
	Source            string          `json:"source"`
	Groups            []FrontendGroup `json:"groups"`
	Tasks             []string        `json:"tasks"`
	Inputs            []string        `json:"inputs"`
	Files             int             `json:"files"`
	Unresolved        int             `json:"unresolved"`
	InventoryComplete bool            `json:"inventory_complete"`
}

// Frontend declarations describe ownership, never create independent CI units.
// The groups' files and imports are computed from the commit (buildFrontend).
func readFrontend(t *unitplan.Tree, manifest *unitplan.Manifest, plan *unitplan.Plan, d *frontendDeclaration, check func(Ownership) error) (*FrontendView, error) {
	if d.Root == "" {
		return nil, fmt.Errorf("frontend declaration has no root")
	}
	groups, err := buildFrontend(t, d)
	if err != nil {
		return nil, err
	}
	out := &FrontendView{Root: d.Root, Source: "computed from " + d.Root, Groups: []FrontendGroup{}, Tasks: []string{}, Inputs: []string{}}
	for _, m := range manifest.Modules {
		if d.Root == m.Root || strings.HasPrefix(d.Root, m.Root+"/") {
			if m.Kind == "go" || out.Module != "" {
				return nil, fmt.Errorf("frontend root must belong to one non-Go module")
			}
			out.Module = m.Name
			out.Inputs = append(out.Inputs, m.Needs...)
		}
	}
	if out.Module == "" {
		return nil, fmt.Errorf("frontend root has no CI module")
	}
	for _, u := range plan.Units {
		if u.Module == out.Module {
			out.Tasks = append(out.Tasks, u.Task)
		}
	}
	files := 0
	for _, g := range groups {
		o := d.Groups[g.Path]
		if err := check(o); err != nil {
			return nil, err
		}
		g.Ownership = o
		if o.Status != "assigned" {
			out.Unresolved++
		}
		for _, target := range append(append([]string{}, g.Imports...), g.TestImports...) {
			if _, ok := d.Groups[target]; !ok {
				return nil, fmt.Errorf("frontend import names missing group: %s", target)
			}
		}
		files += len(g.Files)
		out.Groups = append(out.Groups, g)
	}
	out.Files = files
	out.InventoryComplete = true
	sort.Strings(out.Tasks)
	return out, nil
}
