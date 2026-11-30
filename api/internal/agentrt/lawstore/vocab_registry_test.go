package lawstore

import (
	"os"
	"path/filepath"
	"testing"

	"gopkg.in/yaml.v3"
)

// Legislation's event types are registered under plan (the legislation
// domain's id) in bus/registry/ledger/types.yaml, and every declared body is
// of a declared type.
//
// Origin: 2026-11-30. The law code and its event types moved out of
// planstore (whose TestPlanVocabularyIsRegistered held them until then), so
// that the plan packages can change hands while the laws stay.
func TestLawVocabularyIsRegistered(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "bus", "registry", "ledger", "types.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Types []struct{ Type, Domain string } `yaml:"types"`
	}
	if err = yaml.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	ledger := map[string]string{}
	for _, lt := range doc.Types {
		ledger[lt.Type] = lt.Domain
	}
	for _, typ := range lawTypes {
		if d, ok := ledger[typ]; !ok || d != "plan" {
			t.Errorf("%s is declared by lawstore but registered as %q (listed %v): register it under plan", typ, d, ok)
		}
	}
	declared := map[string]bool{}
	for _, typ := range lawTypes {
		declared[typ] = true
	}
	for typ := range lawBodies {
		if !declared[typ] {
			t.Errorf("a body is declared for %s, which is not one of lawstore's types", typ)
		}
	}
	if len(lawTypes) == 0 {
		t.Fatal("lawstore declares no type: the comparison above shows nothing")
	}
}
