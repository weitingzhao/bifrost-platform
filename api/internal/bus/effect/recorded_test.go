package effect

import (
	"context"
	"testing"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// 2026-12-03: main_to_stg never had a before on STG or PROD: the cluster
// prunes runs after about a day, so the run cache's previous 24 hours were
// always empty (engine line re-check of 37ed4211d).
func TestMainToSTGBeforeComesFromRecordedRuns(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	landed := now.Add(-30 * time.Hour)
	body := func(pipeline, repo, result string, created, completed time.Time) map[string]any {
		return map[string]any{"pipeline": pipeline, "repo": repo, "result": result,
			"created_at": created.Format(time.RFC3339), "completed_at": completed.Format(time.RFC3339)}
	}
	rec := []RecordedRun{
		recordedRun(body("bifrost-land", "bifrost-platform", "Succeeded", landed.Add(-5*time.Minute), landed)),
		recordedRun(body("bifrost-deliver-platform", "", "Succeeded", landed.Add(40*time.Second), landed.Add(10*time.Minute))),
		// A refused landing and another repository's landing do not count.
		recordedRun(body("bifrost-land", "bifrost-platform", "Failed", landed.Add(-time.Hour), landed.Add(-50*time.Minute))),
		recordedRun(body("bifrost-land", "bifrost-ui", "Succeeded", landed.Add(-time.Hour), landed.Add(-55*time.Minute))),
	}
	d := Deps{
		CachedRuns: func(string) ([]unstructured.Unstructured, bool) { return nil, true },
		RecordedRuns: func(_ context.Context, since time.Time) ([]RecordedRun, error) {
			if want := now.Add(-49 * time.Hour); !since.Equal(want) {
				t.Errorf("since = %v, want %v", since, want)
			}
			return rec, nil
		},
	}
	row := d.effectMainToSTG(context.Background(), now)
	if row.BeforeKind != "previous" || row.BeforeFacts["landings"] != 1 || row.BeforeFacts["median_s"] != 40 {
		t.Fatalf("before = %q %v", row.BeforeKind, row.BeforeFacts)
	}
}

// Control for TestMainToSTGBeforeComesFromRecordedRuns: without the ledger
// the row still has no before.
func TestMainToSTGNoBeforeWithoutRecords(t *testing.T) {
	d := Deps{CachedRuns: func(string) ([]unstructured.Unstructured, bool) { return nil, true }}
	row := d.effectMainToSTG(context.Background(), time.Now())
	if row.BeforeKind != "" || row.BeforeFacts != nil {
		t.Fatalf("before = %q %v", row.BeforeKind, row.BeforeFacts)
	}
}
