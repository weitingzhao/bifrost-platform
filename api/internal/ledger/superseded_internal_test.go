package ledger

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-05, 10-cockpit/I4 read 22 of 23 because fb31edf7 was
// replaced by cbd1fbcba with a different Change-Id and its only branch deleted.
// Positive control: without superseded, the same commits stay 2 of 3 pending.
func TestSupersededCommitLeavesProgressButKeepsEvidence(t *testing.T) {
	now := time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)
	old, replacement := "bifrost-platform@fb31edf7", "bifrost-platform@cbd1fbcba"
	commits := []Commit{
		{Repo: "bifrost-platform", SHA: "fb31edf70000", Work: []string{"LANE-UILEDGER"}, At: now},
		{Repo: "bifrost-platform", SHA: "cbd1fbcba000", Work: []string{"LANE-UILEDGER"}, Landed: true, ProdAt: now},
		{Repo: "bifrost-platform", SHA: "abcdef123456", Work: []string{"LANE-UILEDGER"}, Landed: true, ProdAt: now},
	}
	for _, by := range []string{"work", "commits"} {
		t.Run(by, func(t *testing.T) {
			item := Entry{ID: "10-cockpit/I4", Line: "10-cockpit", Kind: KindItem, Title: "ledger"}
			if by == "work" {
				item.Work = []string{"LANE-UILEDGER"}
			} else {
				item.Commits = []string{old, replacement, "bifrost-platform@abcdef1"}
			}
			assert := func(wantStatus string, total int, note string) {
				t.Helper()
				st := (Routes{}).state(context.Background(), item, commits)
				if st.Status != wantStatus || st.Progress == nil || st.Progress.Done != 2 || st.Progress.Total != total {
					t.Fatalf("state = %+v, progress = %+v", st, st.Progress)
				}
				if len(st.Evidence) != 3 || st.Evidence[0].Note != note {
					t.Fatalf("evidence = %+v", st.Evidence)
				}
			}
			assert(StatePending, 3, "not on main")
			item.Superseded = []string{old + "=" + replacement}
			assert(StateOK, 2, "superseded by "+replacement)
			latest := map[string]Version{item.ID: {Entry: item}}
			d := (Routes{}).detail(context.Background(), item.Line, latest, nil, commits)
			if d.Done.Count != 1 || d.Rollup.CommitsTotal != 2 || !reflect.DeepEqual(d.Done.Recent[0].Superseded, item.Superseded) {
				t.Fatalf("line detail = %+v", d)
			}
			item.HandedTo = &Handed{Line: "other", At: now}
			latest[item.ID] = Version{Entry: item}
			d = (Routes{}).detail(context.Background(), "other", latest, nil, commits)
			if len(d.HandedIn) != 1 || d.HandedIn[0].Progress.Total != 2 {
				t.Fatalf("handed in = %+v", d.HandedIn)
			}
			item.Superseded, item.HandedTo, item.Text = []string{old + "="}, nil, "The patch is no longer needed."
			assert(StateOK, 2, "abandoned")
			// A marker alone must not introduce another item's commit as evidence.
			item.Work, item.Commits = nil, nil
			if st := stateOf(item, commits, Verdict{}, false, now); len(st.Evidence) != 0 || st.Status != StateUnknown {
				t.Fatalf("unnamed commit counted: %+v", st)
			}
		})
	}
}

// Origin: the same 2026-12-05 I4 incident; rebase preserves Change-Id, but
// only the main commit this item also names can replace its branch copy.
func TestSupersededChangeIDRequiresANamedMainCommitInTheSameRepo(t *testing.T) {
	now := time.Now()
	item := Entry{Kind: KindItem, Work: []string{"LANE-UILEDGER"}}
	branch := Commit{Repo: "r", SHA: "abcdef1", ChangeID: "I123", Work: item.Work}
	main := Commit{Repo: "r", SHA: "abcdef2", ChangeID: "I123", Work: item.Work, Landed: true, ProdAt: now}
	for _, name := range []string{"same change", "inferred landed branch", "other repo", "unnamed main", "both on main", "different change", "no change id", "neither on main"} {
		t.Run(name, func(t *testing.T) {
			b, m, total, evidence := branch, main, 2, 2
			switch name {
			case "same change":
				total = 1
			case "inferred landed branch":
				b.Landed, b.LandedSHA, b.ProdAt, total = true, main.SHA, now, 1
			case "other repo":
				m.Repo = "other"
			case "unnamed main":
				m.Work, total, evidence = nil, 1, 1
			case "both on main":
				b.Landed = true
			case "different change":
				m.ChangeID = "I456"
			case "no change id":
				b.ChangeID, m.ChangeID = "", ""
			case "neither on main":
				m.Landed, m.ProdAt = false, time.Time{}
			}
			st := stateOf(item, []Commit{b, m}, Verdict{}, false, now)
			if st.Progress == nil || st.Progress.Total != total || len(st.Evidence) != evidence {
				t.Fatalf("state = %+v, progress = %+v", st, st.Progress)
			}
			if total == 1 && evidence == 2 && (st.Status != StateOK || st.Progress.Done != 1 || st.Evidence[0].Note != "superseded by r@abcdef2") {
				t.Fatalf("deduplicated state = %+v", st)
			}
		})
	}
}

// Origin: 2026-12-05 I4 incident. The field survives write/read and partial
// put; an omitted merge field keeps it, null or [] clears it.
func TestSupersededRoundTripAndMerge(t *testing.T) {
	item := Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "ledger", Superseded: []string{"r@abcdef1=r@abcdef2"}}
	if err := item.check(); err != nil {
		t.Fatal(err)
	}
	got := fromRow(eventlog.Row{Body: item.body()}).Entry
	if !sameEntry(item, got) {
		t.Fatalf("round trip = %+v", got)
	}
	latest := map[string]Version{item.ID: {Entry: item}}
	for _, tc := range []struct {
		body string
		keep bool
	}{
		{`{"id":"l/I1","merge":true,"title":"new"}`, true},
		{`{"id":"l/I1","merge":true,"superseded":null}`, false},
		{`{"id":"l/I1","merge":true,"superseded":[]}`, false},
		{`{"id":"l/I1","line":"l","kind":"item","title":"ledger"}`, false},
	} {
		e, err := putEntry(json.RawMessage(tc.body), latest)
		if err != nil {
			t.Fatal(err)
		}
		if (len(e.Superseded) != 0) != tc.keep {
			t.Fatalf("put %s = %+v", tc.body, e)
		}
	}
	got.Superseded = nil
	if sameEntry(item, got) {
		t.Fatal("superseded change ignored by equality")
	}
}

// Origin: 2026-12-05 I4 incident; a malformed replacement cannot silently
// remove evidence from progress, and an abandonment needs a written reason.
func TestSupersededInvalidPutIsRefused(t *testing.T) {
	for _, tc := range []struct {
		name             string
		refs             []string
		text, kind, want string
	}{
		{"missing separator", []string{"r@abcdef1"}, "", KindItem, "repo@sha="},
		{"bad left", []string{"oops=r@abcdef2"}, "", KindItem, "repo@sha="},
		{"short sha", []string{"r@abc=r@abcdef2"}, "", KindItem, "repo@sha="},
		{"bad right", []string{"r@abcdef1=oops"}, "", KindItem, "repo@sha="},
		{"extra equals", []string{"r@abcdef1=r@abcdef2="}, "", KindItem, "repo@sha="},
		{"no abandonment reason", []string{"r@abcdef1="}, "  ", KindItem, "text must explain why"},
		{"too many", strings.Split(strings.Repeat("r@abcdef1=r@abcdef2,", 20)+"r@abcdef1=r@abcdef2", ","), "", KindItem, "at most 20"},
		{"goal", []string{"r@abcdef1=r@abcdef2"}, "", KindGoal, "superseded does not belong to a goal"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := "l/I1"
			if tc.kind == KindGoal {
				id = "l/G1"
			}
			raw, err := json.Marshal(Entry{ID: id, Line: "l", Kind: tc.kind, Title: "ledger", Text: tc.text, Superseded: tc.refs})
			if err != nil {
				t.Fatal(err)
			}
			e, err := putEntry(raw, nil)
			if err != nil {
				t.Fatal(err)
			}
			// Write validates before it reads or writes the database.
			_, err = Write(context.Background(), nil, nil, actor.Writer{}, e)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want %q", err, tc.want)
			}
		})
	}
}
