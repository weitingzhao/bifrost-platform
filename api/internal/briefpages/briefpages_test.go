package briefpages

// Origin: 2026-12-08, BRIEF-SPEC 5f (Owner): which widgets a summary shows is the user's to set, and the user makes
// summaries of their own from the registered widgets; a preset's list is its default and reset takes a change back.

import (
	"reflect"
	"testing"
)

func TestCheckTakesPagesListsAndResets(t *testing.T) {
	ok := []struct {
		page, title string
		blocks      []string
		reset       bool
	}{
		{"sdk", "", []string{"sdk-conclusion", "widget-inventory"}, false},
		{"my-morning", "Morning", []string{"ci-conclusion"}, false},
		{"sdk", "", nil, true},
		{"my-empty", "Empty", []string{}, false},
	}
	for _, c := range ok {
		if err := Check(c.page, c.title, c.blocks, c.reset); err != nil {
			t.Errorf("%v refused: %v", c, err)
		}
	}
	bad := []struct {
		page, title string
		blocks      []string
	}{
		{"", "", nil}, {"SDK", "", nil}, {"my-x", "", []string{"a"}}, {"sdk", "", []string{"a b"}},
		{"sdk", "", []string{"a", "a"}},
	}
	for _, c := range bad {
		if Check(c.page, c.title, c.blocks, false) == nil {
			t.Errorf("%v taken", c)
		}
	}
	long := make([]string, MaxBlocks+1)
	for i := range long {
		long[i] = "b" + string(rune('a'+i%26)) + string(rune('a'+i/26))
	}
	if Check("sdk", "", long, false) == nil {
		t.Error("a list past the limit taken")
	}
}

func TestApplySetsResetsAndLeavesTheGivenMap(t *testing.T) {
	m, _ := Apply(Map{}, "sdk", "ignored", []string{"a", "b"}, false)
	if !reflect.DeepEqual(m, Map{"sdk": {Blocks: []string{"a", "b"}}}) {
		t.Fatalf("a preset kept a title or lost its list: %v", m)
	}
	m2, _ := Apply(m, "my-x", " Mine ", []string{"c"}, false)
	if !reflect.DeepEqual(m, Map{"sdk": {Blocks: []string{"a", "b"}}}) {
		t.Fatalf("the map given was changed: %v", m)
	}
	if m2["my-x"].Title != "Mine" {
		t.Fatalf("own title = %q", m2["my-x"].Title)
	}
	back, _ := Apply(m2, "sdk", "", nil, true)
	if _, ok := back["sdk"]; ok || len(back) != 1 {
		t.Fatalf("reset did not take the preset back: %v", back)
	}
}

func TestApplyKeepsTheMapBounded(t *testing.T) {
	m := Map{}
	for i := 0; i < MaxPages; i++ {
		m[OwnPrefix+string(rune('a'+i%26))+string(rune('a'+i/26))] = Page{Title: "x"}
	}
	if _, err := Apply(m, "my-new", "New", nil, false); err == nil {
		t.Fatal("a user past the page limit made another page")
	}
	if _, err := Apply(m, "my-aa", "Again", []string{"x"}, false); err != nil {
		t.Fatalf("changing a kept page refused at the limit: %v", err)
	}
}

func TestMapOfDropsWhatIsMalformed(t *testing.T) {
	got := mapOf(map[string]any{"pages": map[string]any{
		"sdk":  map[string]any{"blocks": []any{"a", "b c", 3}},
		"Bad!": map[string]any{"blocks": []any{"a"}},
		"my-x": map[string]any{"title": "X", "blocks": []any{}},
	}})
	want := Map{"sdk": {Blocks: []string{"a"}}, "my-x": {Title: "X", Blocks: []string{}}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("mapOf = %v", got)
	}
}
