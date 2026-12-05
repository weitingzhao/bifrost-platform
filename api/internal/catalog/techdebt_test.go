package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

// 2026-12-05, the approvals line (10-cockpit/I16): the ledger's debt per
// line reads the tech-debt list the map keeps. The scan keeps the text whole
// with the commit it read and when. The controls: before a scan, and on a
// repository the index does not name, nothing is kept; a file gone from the
// tree is kept as empty, not as the last text.
func TestTechDebtTextIsKeptWithItsCommit(t *testing.T) {
	now := time.Date(2026, 12, 5, 4, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	if _, _, _, ok := s.TechDebt(); ok {
		t.Fatal("kept before any scan")
	}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "tech-debt", Sources: []string{"infra:agent-config/TECH_DEBT.md"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	body := "# TECH_DEBT\n\n## TD-1 x\n- 领域：foundation\n"
	read := func(found bool) Tree {
		return Tree{Commit: "c1", Read: func(p string) ([]byte, bool, error) {
			if p != "agent-config/TECH_DEBT.md" || !found {
				return nil, false, nil
			}
			return []byte(body), true, nil
		}}
	}
	s.keepTechDebt(context.Background(), "plat", read(true))
	if _, _, _, ok := s.TechDebt(); ok {
		t.Fatal("kept from a repository the index does not name")
	}
	s.keepTechDebt(context.Background(), "infra", read(true))
	raw, commit, at, ok := s.TechDebt()
	if !ok || string(raw) != body || commit != "c1" || !at.Equal(now) {
		t.Fatalf("%q %q %v %v", raw, commit, at, ok)
	}
	s.keepTechDebt(context.Background(), "infra", read(false))
	if raw, _, _, ok := s.TechDebt(); !ok || len(raw) != 0 {
		t.Fatalf("gone file kept as %q", raw)
	}
}

// 2026-12-05, 5-approvals/I10: the plan page's Debt part read the oldest debt
// as not measured, no entry carried a date. The map walks the debt file's
// history one diff at a time, then follows new commits. What first appeared
// means: the commit from which the file has held the entry since, so a debt
// paid (deleted) and added back is dated by its return (control: TD-2), an
// edited or moved head keeps its date (TD-1), another file's section of a
// diff is not read (TD-9). Before the walk is complete nothing is answered;
// a diff that fails stops the round and the next one goes on from there.
func TestTechDebtAgesWalkTheFileHistory(t *testing.T) {
	const file = "agent-config/TECH_DEBT.md"
	t0 := time.Date(2026, 10, 6, 5, 0, 0, 0, time.UTC)
	at := func(h int) time.Time { return t0.Add(time.Duration(h) * time.Hour) }
	diff := func(lines ...string) []byte {
		return []byte("diff --git a/" + file + " b/" + file + "\n--- a/" + file + "\n+++ b/" + file + "\n@@ -1 +1 @@\n" + strings.Join(lines, "\n") + "\n")
	}
	history := []DebtCommit{{SHA: "c1", At: at(1)}, {SHA: "c2", At: at(2)}, {SHA: "c3", At: at(3)}, {SHA: "c4", At: at(4)}, {SHA: "c5", At: at(5)}} // oldest first
	diffs := map[string][]byte{
		"c1": diff("+### TD-1", "+### TD-2"),
		"c2": append(diff("+### TD-3"), []byte("diff --git a/x/RATCHETS.md b/x/RATCHETS.md\n+### TD-9\n")...),
		"c3": diff("-### TD-2", "-### TD-1", "+### TD-1 · edited"),
		"c4": diff("+### TD-2"),
		"c5": diff("-### TD-3"),
	}
	reads, failOn, logs := 0, "", 0
	clock := t0
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return clock }, DebtHistory: &DebtHistory{
		Log: func(_ context.Context, repo, path, head, stop string) ([]DebtCommit, error) {
			logs++
			if repo != "infra" || path != file {
				return nil, errors.New("wrong file")
			}
			var out []DebtCommit
			for i := len(history) - 1; i >= 0 && history[i].SHA != stop; i-- {
				if history[i].SHA <= head {
					out = append(out, history[i])
				}
			}
			return out, nil
		},
		Diff: func(_ context.Context, _, sha string) ([]byte, error) {
			if sha == failOn {
				return nil, errors.New("gitea down")
			}
			reads++
			return diffs[sha], nil
		},
	}}
	tree := func(head string) Tree { return Tree{Commit: head} }

	// The first walk reaches c3 and fails on c4: no answer yet.
	failOn = "c4"
	s.keepTechDebtAges(context.Background(), "infra", file, tree("c5"))
	if _, _, ok := s.TechDebtAges(); ok || reads != 3 {
		t.Fatalf("partial walk answered, or read %d diffs", reads)
	}
	failOn = ""
	s.keepTechDebtAges(context.Background(), "infra", file, tree("c5"))
	ages, head, ok := s.TechDebtAges()
	if !ok || head != "c5" || reads != 5 {
		t.Fatalf("walk: ok=%v head=%s reads=%d", ok, head, reads)
	}
	want := map[string]FirstSeen{"TD-1": {"c1", at(1)}, "TD-2": {"c4", at(4)}}
	if fmt.Sprint(ages) != fmt.Sprint(want) {
		t.Fatalf("ages %v, want %v", ages, want)
	}
	// Nothing new on the file: no read. A new commit: only its diff is read.
	s.keepTechDebtAges(context.Background(), "infra", file, tree("c5"))
	history = append(history, DebtCommit{SHA: "c6", At: at(6)})
	diffs["c6"] = diff("+### TD-4")
	// TD-619 (2026-12-05, Gitea read load): a head that moves within
	// techDebtLogEvery of the last list is not listed again yet.
	s.keepTechDebtAges(context.Background(), "infra", file, tree("c6"))
	if logs != 1 || reads != 5 {
		t.Fatalf("listed again within the interval: logs=%d reads=%d", logs, reads)
	}
	clock = clock.Add(techDebtLogEvery + time.Minute)
	s.keepTechDebtAges(context.Background(), "infra", file, tree("c6"))
	ages, _, _ = s.TechDebtAges()
	if reads != 6 || ages["TD-4"] != (FirstSeen{"c6", at(6)}) || ages["TD-1"] != (FirstSeen{"c1", at(1)}) {
		t.Fatalf("follow-up: reads=%d ages=%v", reads, ages)
	}
}

// The round's budget: a long history is walked techDebtDiffsPerRound diffs a
// round, and only the last round answers.
func TestTechDebtAgesWalkIsBounded(t *testing.T) {
	var history []DebtCommit
	for i := 0; i < techDebtDiffsPerRound+5; i++ {
		history = append(history, DebtCommit{SHA: fmt.Sprintf("c%03d", i)})
	}
	reads := 0
	s := &Scanner{Kept: memKept{}, DebtHistory: &DebtHistory{
		Log: func(_ context.Context, _, _, _, stop string) ([]DebtCommit, error) {
			var out []DebtCommit
			for i := len(history) - 1; i >= 0 && history[i].SHA != stop; i-- {
				out = append(out, history[i])
			}
			return out, nil
		},
		Diff: func(context.Context, string, string) ([]byte, error) { reads++; return nil, nil },
	}}
	s.keepTechDebtAges(context.Background(), "infra", "f", Tree{Commit: "h"})
	if _, _, ok := s.TechDebtAges(); ok || reads != techDebtDiffsPerRound {
		t.Fatalf("first round: ok=%v reads=%d", ok, reads)
	}
	s.keepTechDebtAges(context.Background(), "infra", "f", Tree{Commit: "h"})
	if _, _, ok := s.TechDebtAges(); !ok || reads != techDebtDiffsPerRound+5 {
		t.Fatalf("second round: ok=%v reads=%d", ok, reads)
	}
}

// TD-619 (2026-12-05): Gitea's path filter listed 2132 commits of which 474
// change the debt file. A listed commit whose files leave the file out is not
// read; a walk kept before the filter is listed again from its last applied
// commit.
func TestTechDebtAgesSkipCommitsThatDoNotChangeTheFile(t *testing.T) {
	const file = "agent-config/TECH_DEBT.md"
	diff := []byte("diff --git a/" + file + " b/" + file + "\n+### TD-1\n")
	var read []string
	kept := memKept{}
	stale, _ := json.Marshal(techDebtAgesKept{Head: "c0", Listed: "c3", Seen: map[string]FirstSeen{}, Walk: techDebtWalk,
		Pending: []DebtCommit{{SHA: "x1"}, {SHA: "c1"}, {SHA: "x2"}}})
	_ = kept.Write(keptTechDebtAges, stale)
	var stops []string
	s := &Scanner{Kept: kept, DebtHistory: &DebtHistory{
		Log: func(_ context.Context, _, _, _, stop string) ([]DebtCommit, error) {
			stops = append(stops, stop)
			return []DebtCommit{ // newest first
				{SHA: "x2", Files: []string{"other.md"}},
				{SHA: "c1", Files: []string{"other.md", file}},
				{SHA: "x1", Files: []string{}},
			}, nil
		},
		Diff: func(_ context.Context, _, sha string) ([]byte, error) { read = append(read, sha); return diff, nil },
	}}
	s.keepTechDebtAges(context.Background(), "infra", file, Tree{Commit: "c3"})
	if fmt.Sprint(stops) != "[c0]" || fmt.Sprint(read) != "[c1]" {
		t.Fatalf("listed from %v, read %v; want from [c0], read [c1]", stops, read)
	}
	ages, _, ok := s.TechDebtAges()
	if !ok || ages["TD-1"].Commit != "c1" {
		t.Fatalf("ages %v ok=%v", ages, ok)
	}
}

// TD-619 (2026-12-05): PROD's list held 1357 commits, 607 of them distinct:
// Gitea's pages repeated commits, and a repeated diff applied out of order
// brings a removed entry back. A commit listed twice is walked once, in
// commit-time order; a walk kept by an older walk starts over.
func TestTechDebtAgesWalkEachCommitOnceInTimeOrder(t *testing.T) {
	const file = "agent-config/TECH_DEBT.md"
	t0 := time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)
	diff := func(l string) []byte { return []byte("diff --git a/" + file + " b/" + file + "\n" + l + "\n") }
	diffs := map[string][]byte{"c1": diff("+### TD-1"), "c2": diff("-### TD-1")}
	kept := memKept{}
	old, _ := json.Marshal(techDebtAgesKept{Head: "x", Filtered: true, Complete: true,
		Seen: map[string]FirstSeen{"TD-9": {"x", t0}}})
	_ = kept.Write(keptTechDebtAges, old)
	var stops, read []string
	s := &Scanner{Kept: kept, DebtHistory: &DebtHistory{
		Log: func(_ context.Context, _, _, _, stop string) ([]DebtCommit, error) {
			stops = append(stops, stop)
			// newest first, with a page that repeats the one before
			return []DebtCommit{{SHA: "c2", At: t0.Add(2 * time.Hour)}, {SHA: "c1", At: t0.Add(time.Hour)},
				{SHA: "c2", At: t0.Add(2 * time.Hour)}, {SHA: "c1", At: t0.Add(time.Hour)}}, nil
		},
		Diff: func(_ context.Context, _, sha string) ([]byte, error) {
			read = append(read, sha)
			return diffs[sha], nil
		},
	}}
	s.keepTechDebtAges(context.Background(), "infra", file, Tree{Commit: "c2"})
	ages, head, ok := s.TechDebtAges()
	if fmt.Sprint(stops) != "[]" || fmt.Sprint(read) != "[c1 c2]" || !ok || head != "c2" || len(ages) != 0 {
		t.Fatalf("stops=%q read=%v ok=%v head=%s ages=%v", stops, read, ok, head, ages)
	}
}
