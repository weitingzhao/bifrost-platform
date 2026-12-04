package lawstore

import (
	"context"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Audit finding sha256:819c8640 (2026-12-04): no current law had plan steps,
// so the register's view showed no grade at all; a law's own standards are
// now its steps, graded by law_standard conclusions read by name.
func TestStandardStepsGradeTheLawsOwnStandards(t *testing.T) {
	at := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	l := Law{Code: "LAW-6", Standards: []any{
		map[string]any{"id": "s1", "standard": "能撤就不批", "measure": "x"},
		map[string]any{"id": "s2", "standard": "清单封闭", "measure": "y"},
		map[string]any{"standard": "no id is skipped"},
	}}
	if got := standardKeys(l); !reflect.DeepEqual(got, []string{"LAW-6/s1", "LAW-6/s2"}) {
		t.Fatalf("keys = %v", got)
	}
	grades := map[string]StandardGrade{"LAW-6/s1": {Grade: "达到", By: "thread:local_a", At: at, Ref: "art_1", Attribution: &StepAttribution{Category: "法"}}}
	steps := standardSteps(l, grades, nil)
	if len(steps) != 2 {
		t.Fatalf("steps = %+v, want 2", steps)
	}
	if s := steps[0]; s.Standard != "s1" || s.Title != "s1：能撤就不批" || s.Measure != "x" || s.Grade != "达到" || s.GradeFrom != GradeSourceVerify || s.GradeRef != "art_1" || !s.GradeAt.Equal(at) || s.Node != "" || s.Attribution == nil {
		t.Fatalf("step 0 = %+v", s)
	}
	if s := steps[1]; s.Grade != "" || s.GradeFrom != "" {
		t.Fatalf("step 1 = %+v, want ungraded", s)
	}
}

// Control for the case above: a law with no code has no steps of its own
// and no names, and an unbound read answers no grades.
func TestStandardStepsNeedCode(t *testing.T) {
	l := Law{Standards: []any{map[string]any{"id": "s1"}}}
	if len(standardSteps(l, nil, nil)) != 0 || len(standardKeys(l)) != 0 {
		t.Fatal("a law with no code has no own steps")
	}
	if len(standardSteps(Law{Code: "LAW-1", Standards: "not a list"}, nil, nil)) != 0 {
		t.Fatal("a standards value that is not a list is none")
	}
	SetStandardGrades(nil)
	if g, err := readStandardGrades(context.Background(), nil, []string{"LAW-1/s1"}); err != nil || g != nil {
		t.Fatalf("unbound: %v %v", g, err)
	}
	SetStandardGrades(func(context.Context, eventlog.DB, []string) (map[string]StandardGrade, error) {
		t.Fatal("no names: the read is not called")
		return nil, nil
	})
	t.Cleanup(func() { SetStandardGrades(nil) })
	if _, err := readStandardGrades(context.Background(), nil, nil); err != nil {
		t.Fatal(err)
	}
}

// Audit pre-reads of bb18b36e and dfb07cb8 (2026-12-04): a standard keeps
// its id when the law is amended, so a conclusion older than the standard's
// current wording must not read as current; and a text-only record (op text)
// leaves the wording alone, so it must not turn the grade old (LAW-1/s-exit:
// judged 12-02, LAW-1 v15 recorded 12-03 by op text, standard unchanged).
func TestStandardStepsMarkAConclusionOlderThanTheWording(t *testing.T) {
	day := func(d int) time.Time { return time.Date(2026, 12, d, 0, 0, 0, 0, time.UTC) }
	std := func(text string) []any { return []any{map[string]any{"id": "s1", "standard": text, "measure": "m"}} }
	rec := func(d int, op string, text string) eventlog.Row {
		return eventlog.Row{Stream: LawStream("7"), At: day(d), Body: map[string]any{"op": op, "standards": std(text)}}
	}
	l := Law{Law: "7", Code: "LAW-1", Standards: std("b")}
	grades := map[string]StandardGrade{"LAW-1/s1": {Grade: "达到", At: day(2)}}
	// Wording changed on day 3, after the conclusion: legacy.
	since := standardsSince([]eventlog.Row{rec(1, "add", "a"), rec(3, "amend", "b")})
	if s := standardSteps(l, grades, since)[0]; s.GradeFrom != GradeSourceLegacy || s.Grade != "达到" {
		t.Fatalf("reworded after the conclusion: %+v", s)
	}
	// Control: wording from day 1, a text-only record on day 3: still verify.
	since = standardsSince([]eventlog.Row{rec(1, "add", "b"), rec(3, "text", "b")})
	if s := standardSteps(l, grades, since)[0]; s.GradeFrom != GradeSourceVerify {
		t.Fatalf("text-only record moved the grade: %+v", s)
	}
	// A standard dropped and named again starts over.
	since = standardsSince([]eventlog.Row{rec(1, "add", "b"), {Stream: LawStream("7"), At: day(2), Body: map[string]any{}}, rec(3, "amend", "b")})
	if got := since[[2]string{LawStream("7"), "s1"}]; !got.Equal(day(3)) {
		t.Fatalf("since after a drop = %v, want day 3", got)
	}
}

// Audit finding sha256:186e6e42 (2026-12-04): the steps carried only id and
// standard, so the audit page said "How it is measured: not written" for all
// 183 register standards that do have a measure; the audit's pre-read of the
// first fix found 23 measures over 200 characters, so it goes out whole in
// its own field. The no-measure standard is the control.
func TestStandardStepsCarryTheWholeMeasure(t *testing.T) {
	long := strings.Repeat("量", 376)
	l := Law{Code: "LAW-1", Standards: []any{
		map[string]any{"id": "s1", "standard": "法源唯一", "measure": long},
		map[string]any{"id": "s2", "standard": "没写量法"},
	}}
	steps := standardSteps(l, nil, nil)
	if len(steps) != 2 || steps[0].Measure != long || steps[0].Title != "s1：法源唯一" || steps[1].Measure != "" {
		t.Fatalf("steps = %+v", steps)
	}
}
