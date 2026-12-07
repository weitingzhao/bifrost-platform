package ledger

import (
	"slices"
	"testing"
	"time"
)

// Origin: 2026-12-06, 10-cockpit/R5 and I100 (UI chief of staff,
// m_01M976FVCXYD09HYG1H276R7NY): R5's planned_start passed with no started
// written, so it read scheduled and the page put work under way in Next;
// I100 named bifrost-ui@ for bifrost-platform commits, and those counted for
// nothing without a word. Negative controls: a started round, a round not
// yet due and an ended one are not listed; a named commit the lineage holds
// is not; with no lineage read, nothing is.
func TestARoundDueButNotStartedAndACommitNamedButNotFoundAreSaid(t *testing.T) {
	now := time.Now().UTC()
	past, later := now.Add(-time.Hour), now.Add(time.Hour)
	latest, all := map[string]Version{}, map[string][]Version{}
	for _, e := range []Entry{
		{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "g"},
		{ID: "l/R1", Line: "l", Kind: KindRound, Title: "due", Parent: "l/G1", PlannedStart: &past},
		{ID: "l/R2", Line: "l", Kind: KindRound, Title: "started", Parent: "l/G1", PlannedStart: &past, Started: &past},
		{ID: "l/R3", Line: "l", Kind: KindRound, Title: "not yet", Parent: "l/G1", PlannedStart: &later},
		{ID: "l/R4", Line: "l", Kind: KindRound, Title: "ended", Parent: "l/G1", PlannedStart: &past, Ended: &past},
	} {
		ver := Version{Entry: e, At: past}
		latest[e.ID], all[e.ID] = ver, []Version{ver}
	}
	if got := structure(latest, all, now).RoundsDueNotStarted; got.Count != 1 || !slices.Equal(got.IDs, []string{"l/R1"}) {
		t.Fatalf("rounds_due_not_started = %+v", got)
	}
	if got := structure(latest, all, past.Add(-time.Minute)).RoundsDueNotStarted; got.Count != 0 {
		t.Fatalf("before planned_start: %+v", got)
	}

	e := Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Parent: "l/G1",
		Commits: []string{"bifrost-ui@6dd278e35", "bifrost-platform@8d9d715c7"}}
	commits := []Commit{{Repo: "bifrost-platform", SHA: "8d9d715c7aaaa", At: past, Landed: true, ProdAt: past}}
	var notFound []string
	for _, r := range stateOf(e, commits, Verdict{}, false, now).Evidence {
		if r.Note == noteNamedNotFound {
			notFound = append(notFound, r.Ref)
		}
	}
	if !slices.Equal(notFound, []string{"bifrost-ui@6dd278e35"}) {
		t.Fatalf("named, not found: %v", notFound)
	}
	for _, r := range stateOf(e, nil, Verdict{}, false, now).Evidence {
		if r.Note == noteNamedNotFound {
			t.Fatalf("with no lineage read: %+v", r)
		}
	}
}
