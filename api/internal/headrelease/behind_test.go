package headrelease

import (
	"strings"
	"testing"
)

// Test source: task m_01M9EH4TBWWBWT801APV1H4WHW. The numbers are the ones
// the Console's reachBlock works out (reachBlock.ts, behindOf), which this
// read replaces.
func TestHowFarAPlaceIsBehindMain(t *testing.T) {
	list := []UnreleasedCommit{{Commit: "aaaaaaa1"}, {Commit: "bbbbbbb2"}, {Commit: "ccccccc3"}}
	g := mainGap{main: "aaaaaaa1", prod: "ddddddd4", commits: list, complete: true, oldest: &list[2]}
	for _, c := range []struct {
		commit, oldest string
		behind         int
	}{
		{"aaaaaaa1", "", 0},
		{"bbbbbbb2", "aaaaaaa1", 1},
		{"ccccccc", "bbbbbbb2", 2},
		{"ddddddd4", "ccccccc3", 3},
	} {
		b, ok := g.of(c.commit)
		if !ok || *b.Commits != c.behind || b.AtLeast || (b.Oldest == nil) != (c.oldest == "") || b.Oldest != nil && b.Oldest.Commit != c.oldest {
			t.Errorf("%s: %+v %v", c.commit, b, ok)
		}
	}
	places := g.places([]Running{
		{Deliverable: "platform-stg", Environment: "stg", Commits: map[string]string{"r": "bbbbbbb2"}},
		{Deliverable: "other", Environment: "stg", Commits: map[string]string{"x": "bbbbbbb2"}},
		{Deliverable: "unread", Environment: "prod", Reason: "not read", Commits: map[string]string{"r": "bbbbbbb2"}},
		{Deliverable: "gone", Environment: "stg", Commits: map[string]string{"r": "eeeeeee5"}},
	}, "r")
	if len(places) != 2 || places[0].Deliverable != "platform-stg" || *places[0].Commits != 1 || places[1].Commits != nil || places[1].Reason == "" {
		t.Errorf("places %+v", places)
	}
	// A checkout older than PROD lacks PROD's own commit too, at least.
	if at := g.at([]string{"eeeeeee5"})[0]; *at.Commits != 4 || !at.AtLeast || !at.BeforeProd || at.Oldest.Commit != "ccccccc3" {
		t.Errorf("at %+v", at)
	}
	g.complete = false
	if b, _ := g.of("ddddddd4"); !b.AtLeast {
		t.Error("a list cut short counts at least")
	}
}

// Test source: task m_01M9EH4TBWWBWT801APV1H4WHW. at= is a short list of hex
// commits; anything else is refused.
func TestAskedHeads(t *testing.T) {
	if h, err := askedHeads("0123abc," + strings.Repeat("a", 40)); err != nil || len(h) != 2 {
		t.Errorf("%v %v", h, err)
	}
	if h, err := askedHeads(""); err != nil || h != nil {
		t.Errorf("%v %v", h, err)
	}
	for _, bad := range []string{"main", "0123ab", ",0123abc", strings.Repeat("0123abc,", askedMax) + "0123abc"} {
		if _, err := askedHeads(bad); err == nil {
			t.Errorf("%q passed", bad)
		}
	}
}
