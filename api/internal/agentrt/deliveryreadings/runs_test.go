package deliveryreadings

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"reflect"
	"testing"
)

type fakeRows struct {
	pgx.Rows
	data            [][]byte
	index           int
	closed          bool
	scanErr, endErr error
}

func (r *fakeRows) Next() bool { return r.index < len(r.data) }
func (r *fakeRows) Scan(dst ...any) error {
	if r.scanErr != nil {
		return r.scanErr
	}
	*dst[0].(*[]byte) = r.data[r.index]
	r.index++
	return nil
}
func (r *fakeRows) Close()     { r.closed = true }
func (r *fakeRows) Err() error { return r.endErr }

type fakeTx struct {
	pgx.Tx
	rows *fakeRows
	err  error
	args []any
}

func (t *fakeTx) Query(_ context.Context, _ string, args ...any) (pgx.Rows, error) {
	t.args = args
	return t.rows, t.err
}
func TestRunsPreserveOrderTimesAndEmpty(t *testing.T) {
	rows := &fakeRows{data: [][]byte{[]byte(`{"run":"second","repo":"demo","result":"Failed","created_at":"2026-11-16T01:00:00-06:00"}`), []byte(`{"run":"first","pipeline":"ci","kind":"ci","revision":"abc","started_at":"2026-11-16T07:01:00Z","completed_at":"2026-11-16T07:02:00Z"}`)}}
	tx := &fakeTx{rows: rows}
	got, err := Runs(context.Background(), tx, "abc")
	if err != nil || len(got) != 2 || got[0].Run != "second" || got[0].Repo != "demo" || got[0].CreatedAt.UTC().Hour() != 7 || got[1].Revision != "abc" || got[1].CompletedAt.Minute() != 2 || !rows.closed || !reflect.DeepEqual(tx.args, []any{"abc"}) {
		t.Fatalf("%+v %v", got, err)
	}
	tx.rows = &fakeRows{}
	got, err = Runs(context.Background(), tx, "abc")
	if err != nil || got == nil || len(got) != 0 {
		t.Fatal(got, err)
	}
}

// A commit no work named is read with its landings (landed_commit) and the
// deliveries that brought it, named; a landing's outcome, landed commit and
// refusal id are kept.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestCommitRunsNamesTheBroughtRunsAndKeepsLandings(t *testing.T) {
	rows := &fakeRows{data: [][]byte{[]byte(`{"run":"bifrost-land-x","pipeline":"bifrost-land","outcome":"refused","refusal_id":"change-id-missing","revision":"abc"}`)}}
	tx := &fakeTx{rows: rows}
	got, err := CommitRuns(context.Background(), tx, "abc", nil)
	if err != nil || len(got) != 1 || got[0].Outcome != "refused" || got[0].RefusalID != "change-id-missing" || !reflect.DeepEqual(tx.args, []any{"abc", []string{}}) {
		t.Fatalf("%+v %v %v", got, err, tx.args)
	}
	tx.rows = &fakeRows{data: [][]byte{[]byte(`{"run":"bifrost-land-y","landed_commit":"abc","outcome":"landed"}`)}}
	got, err = CommitRuns(context.Background(), tx, "abc", []string{"bifrost-deliver-platform-9"})
	if err != nil || got[0].LandedCommit != "abc" || !reflect.DeepEqual(tx.args, []any{"abc", []string{"bifrost-deliver-platform-9"}}) {
		t.Fatalf("%+v %v %v", got, err, tx.args)
	}
}

// The ready queue and the unreleased list read the runs of many commits in
// one read, by revision or landed commit; a landing's refusal text is kept
// beside its id.
//
// 决定 2026-12-01：系统看得见合入和发布这条路
func TestCommitsRunsReadsManyCommitsOnce(t *testing.T) {
	rows := &fakeRows{data: [][]byte{[]byte(`{"run":"land-z","pipeline":"bifrost-land","outcome":"refused","refusal_id":"behind-main","refusal":"refused: the branch is behind main","revision":"b"}`)}}
	tx := &fakeTx{rows: rows}
	got, err := CommitsRuns(context.Background(), tx, []string{"a", "b"})
	if err != nil || len(got) != 1 || got[0].Refusal != "refused: the branch is behind main" || got[0].RefusalID != "behind-main" || !reflect.DeepEqual(tx.args, []any{[]string{"a", "b"}}) {
		t.Fatalf("%+v %v %v", got, err, tx.args)
	}
	tx.rows = &fakeRows{}
	if _, err = CommitsRuns(context.Background(), tx, nil); err != nil || !reflect.DeepEqual(tx.args, []any{[]string{}}) {
		t.Fatalf("nil commits: %v %v", err, tx.args)
	}
	if v := viewRuns(got); v[0].Refusal != got[0].Refusal {
		t.Errorf("the view lost the refusal: %+v", v)
	}
}

func TestRunReadErrorsAndPartialIteration(t *testing.T) {
	failure := errors.New("read failed")
	for _, stage := range []string{"query", "scan", "decode", "iteration"} {
		t.Run(stage, func(t *testing.T) {
			rows := &fakeRows{data: [][]byte{[]byte(`{"run":"one"}`)}}
			tx := &fakeTx{rows: rows}
			switch stage {
			case "query":
				tx.err = failure
			case "scan":
				rows.scanErr = failure
			case "decode":
				rows.data[0] = []byte(`{`)
				rows.endErr = failure
			case "iteration":
				rows.endErr = failure
			}
			got, err := Runs(context.Background(), tx, "abc")
			if err == nil || stage != "query" && !rows.closed {
				t.Fatal(got, err)
			}
			if stage == "decode" {
				if errors.Is(err, failure) || got != nil {
					t.Fatal("decode precedence")
				}
			} else if !errors.Is(err, failure) {
				t.Fatal(err)
			}
			if stage == "iteration" && len(got) != 1 {
				t.Fatal("partial iteration result changed")
			}
		})
	}
}
