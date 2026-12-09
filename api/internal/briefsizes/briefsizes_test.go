package briefsizes

// Origin: 2026-12-08, BRIEF-SPEC 5d (Owner): each user sets how large a brief widget is drawn, kept on the platform
// so another device shows the same; the registry's family is the default and "default" takes a choice back.

import (
	"reflect"
	"testing"
)

func TestCheckTakesBandsAndPagesOnly(t *testing.T) {
	for _, c := range []struct{ page, block, size string }{
		{"sdk", "sdk-layers", "L"}, {"b:ci-flow,ci-queue", "ci-flow", "XL"}, {"plan", "plan-rounds", Default},
	} {
		if err := Check(c.page, c.block, c.size); err != nil {
			t.Errorf("%v refused: %v", c, err)
		}
	}
	for _, c := range []struct{ page, block, size string }{
		{"", "x", "L"}, {"SDK", "x", "L"}, {"sdk", "", "L"}, {"sdk", "x", "XXL"}, {"sdk", "x", "320px"}, {"sdk", "a b", "S"},
	} {
		if Check(c.page, c.block, c.size) == nil {
			t.Errorf("%v taken", c)
		}
	}
}

func TestApplySetsAndTakesBackWithoutChangingTheMapItWasGiven(t *testing.T) {
	m, _ := Apply(Map{}, "sdk", "sdk-layers", "L")
	m2, _ := Apply(m, "sdk", "sdk-widgets", "S")
	if !reflect.DeepEqual(m, Map{"sdk": {"sdk-layers": "L"}}) {
		t.Fatalf("the map given was changed: %v", m)
	}
	back, _ := Apply(m2, "sdk", "sdk-layers", Default)
	if !reflect.DeepEqual(back, Map{"sdk": {"sdk-widgets": "S"}}) {
		t.Fatalf("default did not take the choice back: %v", back)
	}
	empty, _ := Apply(back, "sdk", "sdk-widgets", Default)
	if len(empty) != 0 {
		t.Fatalf("a page with no choice left stays: %v", empty)
	}
}

func TestApplyKeepsTheMapBounded(t *testing.T) {
	m := Map{}
	for i := 0; i < MaxBlocks; i++ {
		m["sdk"] = map[string]string{}
	}
	for i := 0; i < MaxBlocks; i++ {
		m["sdk"][string(rune('a'+i%26))+string(rune('a'+i/26))] = "S"
	}
	if _, err := Apply(m, "sdk", "new-block", "L"); err == nil {
		t.Fatal("a page past its block limit took another block")
	}
	if _, err := Apply(m, "sdk", "aa", "L"); err != nil {
		t.Fatalf("changing a kept block refused at the limit: %v", err)
	}
}

func TestMapOfDropsWhatIsNoBand(t *testing.T) {
	got := mapOf(map[string]any{"sizes": map[string]any{"sdk": map[string]any{"a": "L", "b": "huge", "c": 3}}})
	if !reflect.DeepEqual(got, Map{"sdk": {"a": "L"}}) {
		t.Fatalf("mapOf = %v", got)
	}
}
