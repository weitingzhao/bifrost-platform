package briefpages

// Origin: 2026-12-08, BRIEF-SPEC 5f (Owner): which widgets a summary shows is the user's to set, and the user makes
// summaries of their own from the registered widgets; a preset's list is its default and reset takes a change back.

import (
	"encoding/json"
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
		if err := Check(c.page, Page{Title: c.title, Blocks: c.blocks}, c.reset); err != nil {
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
		if Check(c.page, Page{Title: c.title, Blocks: c.blocks}, false) == nil {
			t.Errorf("%v taken", c)
		}
	}
	long := make([]string, MaxBlocks+1)
	for i := range long {
		long[i] = "b" + string(rune('a'+i%26)) + string(rune('a'+i/26))
	}
	if Check("sdk", Page{Blocks: long}, false) == nil {
		t.Error("a list past the limit taken")
	}
}

func TestApplySetsResetsAndLeavesTheGivenMap(t *testing.T) {
	m, _ := Apply(Map{}, "sdk", Page{Title: "ignored", Blocks: []string{"a", "b"}}, false)
	if !reflect.DeepEqual(m, Map{"sdk": {Blocks: []string{"a", "b"}}}) {
		t.Fatalf("a preset kept a title or lost its list: %v", m)
	}
	m2, _ := Apply(m, "my-x", Page{Title: " Mine ", Blocks: []string{"c"}}, false)
	if !reflect.DeepEqual(m, Map{"sdk": {Blocks: []string{"a", "b"}}}) {
		t.Fatalf("the map given was changed: %v", m)
	}
	if m2["my-x"].Title != "Mine" {
		t.Fatalf("own title = %q", m2["my-x"].Title)
	}
	back, _ := Apply(m2, "sdk", Page{Title: "", Blocks: nil}, true)
	if _, ok := back["sdk"]; ok || len(back) != 1 {
		t.Fatalf("reset did not take the preset back: %v", back)
	}
}

func TestApplyKeepsTheMapBounded(t *testing.T) {
	m := Map{}
	for i := 0; i < MaxPages; i++ {
		m[OwnPrefix+string(rune('a'+i%26))+string(rune('a'+i/26))] = Page{Title: "x"}
	}
	if _, err := Apply(m, "my-new", Page{Title: "New", Blocks: nil}, false); err == nil {
		t.Fatal("a user past the page limit made another page")
	}
	if _, err := Apply(m, "my-aa", Page{Title: "Again", Blocks: []string{"x"}}, false); err != nil {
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

// 2026-12-08, BRIEF-SPEC 5i (Owner): widgets grouped in one place of a page, drawn L or XL; a widget is in one place.
func TestCheckTakesGroupsThatArePlacedOnceAndHoldWidgetsOnce(t *testing.T) {
	good := Page{Blocks: []string{"sdk-conclusion", "group-1"}, Groups: map[string]Group{"group-1": {Title: "Use", Size: "L", Blocks: []string{"services-hooks", "services-skills"}}}}
	if err := Check("sdk", good, false); err != nil {
		t.Fatalf("a group refused: %v", err)
	}
	bad := map[string]Page{
		"not placed":    {Blocks: []string{"a"}, Groups: map[string]Group{"group-1": {Size: "L"}}},
		"not defined":   {Blocks: []string{"group-2"}},
		"size":          {Blocks: []string{"group-1"}, Groups: map[string]Group{"group-1": {Size: "M"}}},
		"twice":         {Blocks: []string{"a", "group-1"}, Groups: map[string]Group{"group-1": {Size: "L", Blocks: []string{"a"}}}},
		"nested":        {Blocks: []string{"group-1", "group-2"}, Groups: map[string]Group{"group-1": {Size: "L", Blocks: []string{"group-2"}}, "group-2": {Size: "L"}}},
		"bad group key": {Blocks: []string{"grp"}, Groups: map[string]Group{"grp": {Size: "L"}}},
	}
	for why, p := range bad {
		if Check("sdk", p, false) == nil {
			t.Errorf("%s taken", why)
		}
	}
	m, _ := Apply(Map{}, "sdk", good, false)
	got := mapOf(map[string]any{"pages": map[string]any{"sdk": map[string]any{"blocks": []any{"sdk-conclusion", "group-1"},
		"groups": map[string]any{"group-1": map[string]any{"title": "Use", "size": "L", "blocks": []any{"services-hooks", "services-skills"}}}}}})
	if !reflect.DeepEqual(got, m) {
		t.Fatalf("a group did not come back as kept: %v != %v", got, m)
	}
}

// A page that fills itself (BRIEF-SPEC 5r) keeps what was taken off it and the
// sort chosen for it, so a widget it has never seen is told from one taken off.
func TestAPageKeepsWhatWasTakenOffAndItsSort(t *testing.T) {
	p := Page{Blocks: []string{"ci-issues"}, Off: []string{"stg-smoke"}, Sort: "urgent"}
	if err := Check("health-ci", p, false); err != nil {
		t.Fatal(err)
	}
	m, err := Apply(Map{}, "health-ci", p, false)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	back := mapOf(map[string]any{"pages": body})["health-ci"]
	if len(back.Off) != 1 || back.Off[0] != "stg-smoke" || back.Sort != "urgent" {
		t.Fatalf("read back %+v", back)
	}
	for why, bad := range map[string]Page{
		"on the page and off it": {Blocks: []string{"a"}, Off: []string{"a"}},
		"a sort there is not":    {Blocks: []string{"a"}, Sort: "random"},
		"off is no block id":     {Blocks: []string{"a"}, Off: []string{"NO"}},
	} {
		if Check("health-ci", bad, false) == nil {
			t.Errorf("%s was taken", why)
		}
	}
}
