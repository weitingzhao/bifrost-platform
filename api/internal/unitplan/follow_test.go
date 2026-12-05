package unitplan

import (
	"errors"
	"strings"
	"testing"
)

// TD-588 (2026-11-23): the console's ui pin lagged ui main on 11-21 and 11-23,
// and each daily unit run until someone moved it reported a regression that
// was not there. A pin with advance stg is planned at the commit the follower
// gives, the STG release's; with no follower, or none it can give, at the
// line's commit, and the plan says which.
func TestAPinWithAdvanceSTGIsPlannedAtTheFollowersCommit(t *testing.T) {
	line, released := strings.Repeat("1", 40), strings.Repeat("2", 40)
	files, ui := planFiles()
	files[ManifestPath] = strings.Replace(manifestDoc, "advance: manual", "advance: stg", 1)
	var asked []string
	src := Source{Pinned: func(repo, at string) (*Tree, error) { asked = append(asked, at); return testTree(t, ui), nil }}
	build := func() *Plan {
		t.Helper()
		asked = nil
		plan, err := Build("r", strings.Repeat("c", 40), testTree(t, files), src)
		if err != nil {
			t.Fatal(err)
		}
		return plan
	}
	t.Cleanup(func() { SetFollower(nil) })

	SetFollower(func(repo string) (string, string) {
		if repo != "ui" {
			t.Errorf("asked for %q", repo)
		}
		return released, "stg release bifrost-deliver-platform-1"
	})
	p := build()
	if p.Pins[0].Commit != released || asked[0] != released || !strings.Contains(p.Pins[0].Note, "bifrost-deliver-platform-1") {
		t.Fatalf("followed pin: %+v, trees read at %v", p.Pins[0], asked)
	}

	// 3-4-verify-release-ci/I30 (12-05 15:28Z, 31260fa9 red at ui 74b5c4e): a release that cannot be read
	// keeps the commit last followed, not the line's older one.
	follow.Lock()
	follow.f = func(string) (string, string) { return "", "" }
	follow.Unlock()
	if p := build(); p.Pins[0].Commit != released || !strings.Contains(p.Pins[0].Note, "the last commit followed") {
		t.Fatalf("an unreadable release after one was read: %+v", p.Pins[0])
	}
	// Control: with nothing followed yet in this process, the line's commit.
	SetFollower(func(string) (string, string) { return "", "" })
	if p := build(); p.Pins[0].Commit != line || !strings.Contains(p.Pins[0].Note, "could not be read") {
		t.Fatalf("a follower that cannot say: %+v", p.Pins[0])
	}
	SetFollower(nil)
	if p := build(); p.Pins[0].Commit != line || !strings.Contains(p.Pins[0].Note, "no follower") {
		t.Fatalf("no follower: %+v", p.Pins[0])
	}

	// Control: a manual pin never asks the follower.
	files[ManifestPath] = manifestDoc
	SetFollower(func(string) (string, string) { t.Error("a manual pin asked the follower"); return released, "" })
	if p := build(); p.Pins[0].Commit != line || p.Pins[0].Note != "" {
		t.Fatalf("manual pin: %+v", p.Pins[0])
	}
}

func TestAnAdvanceThatIsNeitherManualNorSTGIsRefused(t *testing.T) {
	if _, err := ParseManifest([]byte(strings.Replace(manifestDoc, "advance: manual", "advance: nightly", 1))); err == nil {
		t.Fatal("advance nightly was taken")
	}
}

// 2026-12-01: platform f5171d4b and 95be463f needed ui 0a4195c7 and named it on
// their pin line; the plan took the STG release's older ui, judged them red, so
// head-release never shipped them to STG and the release never moved on. A
// line that names a newer commit than the release is planned at the line's;
// diverged or unreadable histories also take the line's, and the note says
// why. Positive control: a line older than the release still follows it.
func TestAPinWithAdvanceSTGTakesTheLinesCommitWhenItIsNewer(t *testing.T) {
	line, released := strings.Repeat("1", 40), strings.Repeat("2", 40)
	files, ui := planFiles()
	files[ManifestPath] = strings.Replace(manifestDoc, "advance: manual", "advance: stg", 1)
	src := Source{Pinned: func(repo, at string) (*Tree, error) { return testTree(t, ui), nil }}
	build := func() *Plan {
		t.Helper()
		plan, err := Build("r", strings.Repeat("c", 40), testTree(t, files), src)
		if err != nil {
			t.Fatal(err)
		}
		return plan
	}
	t.Cleanup(func() { SetFollower(nil); SetAncestry(nil) })
	SetFollower(func(string) (string, string) { return released, "stg release bifrost-deliver-platform-1" })

	cases := []struct {
		name     string
		ancestry Ancestry
		want     string
		note     string
	}{
		{"line older than the release (control)", func(_, older, newer string) (bool, error) { return older == line && newer == released, nil }, released, "bifrost-deliver-platform-1"},
		{"line newer than the release", func(_, older, newer string) (bool, error) { return older == released && newer == line, nil }, line, "is newer than"},
		{"diverged", func(string, string, string) (bool, error) { return false, nil }, line, "diverged"},
		{"unreadable", func(string, string, string) (bool, error) { return false, errors.New("gitea away") }, line, "could not be read"},
	}
	for _, c := range cases {
		SetAncestry(c.ancestry)
		if p := build(); p.Pins[0].Commit != c.want || !strings.Contains(p.Pins[0].Note, c.note) {
			t.Errorf("%s: %+v", c.name, p.Pins[0])
		}
	}

	// An answer is kept: a second plan asks nothing more.
	asked := 0
	SetAncestry(func(_, older, newer string) (bool, error) { asked++; return older == released && newer == line, nil })
	build()
	build()
	if asked != 2 {
		t.Fatalf("ancestry asked %d times for two plans, want 2 (both directions once)", asked)
	}
}
