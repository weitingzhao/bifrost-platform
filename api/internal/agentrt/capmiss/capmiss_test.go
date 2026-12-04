package capmiss

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

// Origin: 2026-12-04, the #brief services-gaps block could not say which
// find_capability searches found nothing (servicesBlocks.ts notFound); the
// type is station's, so it is registered under station.
func TestTypeIsRegisteredUnderStation(t *testing.T) {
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
	for _, lt := range doc.Types {
		if lt.Type == Type {
			if lt.Domain != "station" {
				t.Fatalf("%s is registered under %q: register it under station", Type, lt.Domain)
			}
			return
		}
	}
	t.Fatalf("%s is not in types.yaml", Type)
}

// Same origin: the query is an agent's free text, so it is kept short and an
// empty one is refused.
func TestBodyKeepsQueryShortAndRefusesEmpty(t *testing.T) {
	if _, err := body(Miss{Query: "  "}); err == nil {
		t.Fatal("an empty query was accepted")
	}
	b, err := body(Miss{Query: strings.Repeat("借", 250), Harness: "claude", Session: "local_x"})
	if err != nil {
		t.Fatal(err)
	}
	if q := b["query"].(string); len([]rune(q)) != maxQuery || b["truncated"] != true {
		t.Fatalf("query kept %d characters, truncated=%v", len([]rune(q)), b["truncated"])
	}
	if b["harness"] != "claude" || b["session"] != "local_x" {
		t.Fatalf("body %v", b)
	}
	b, err = body(Miss{Query: "借算力"})
	if err != nil || b["truncated"] != nil || len(b) != 1 {
		t.Fatalf("plain query: %v %v", b, err)
	}
	if _, err := body(Miss{Query: "x", Harness: strings.Repeat("h", 33)}); err == nil {
		t.Fatal("a long harness was accepted")
	}
}
