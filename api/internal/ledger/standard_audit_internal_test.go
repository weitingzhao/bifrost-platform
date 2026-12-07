package ledger

import (
	"context"
	"testing"
	"time"
)

// 10-cockpit/R2 12-05: S9 and S10 were accepted once and have no reading to
// bind; the round read them unmeasured for ever. A standard with no reading
// reads the audit's conclusion on it; the line does not mark its own met.
func TestStandardWithoutReadingReadsTheAudit(t *testing.T) {
	at := time.Date(2026, 12, 5, 20, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		v        Verdict
		audited  bool
		want     string
		withDate bool
	}{
		{Verdict{Verdict: auditReached, At: at}, true, StateOK, true},
		{Verdict{Verdict: auditPartly, At: at}, true, StateWarn, true},
		{Verdict{Verdict: auditMissed, At: at}, true, StateWarn, true},
		{Verdict{}, false, StateUnknown, false},
	} {
		st, why := standardByAudit(c.v, c.audited)
		if st != c.want || c.withDate && why == "" {
			t.Fatalf("%+v: %s %q", c.v, st, why)
		}
	}
}

// Origin: 5-approvals/I41 (task m_01M977A6Q2, 2026-12-06): a standard is a row
// of its line's scorecard. A standard bound to a reading scores its value,
// with the day before as previous; one with no reading scores the audit's
// newest conclusion, on the standard itself or on a verification checked by
// the audit that cites it; one with neither is self with no score. Another
// line's standard is not on the card (control).
func TestScorecardRowPerStandard(t *testing.T) {
	now := time.Date(2026, 12, 6, 20, 0, 0, 0, time.UTC)
	dayEnd := time.Date(2026, 12, 6, 6, 0, 0, 0, time.UTC)
	older := time.Date(2026, 12, 4, 20, 0, 0, 0, time.UTC)
	newer := time.Date(2026, 12, 5, 20, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "read", Reading: &ReadingRef{Source: "evaluation", Name: "x", Target: 2, Unit: "count"}}},
		"l/S2": {Entry: Entry{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "audited itself"}},
		"l/S3": {Entry: Entry{ID: "l/S3", Line: "l", Kind: KindStandard, Title: "audited by a verification"}},
		"l/S4": {Entry: Entry{ID: "l/S4", Line: "l", Kind: KindStandard, Title: "words only", Measure: "we look"}},
		"m/S1": {Entry: Entry{ID: "m/S1", Line: "m", Kind: KindStandard, Title: "theirs"}},
		"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i"}},
		"l/V1": {Entry: Entry{ID: "l/V1", Line: "l", Kind: KindVerification, Title: "v", Verifies: []string{"l/I1"}, How: HowAudit, Standards: []string{"l/S3"}}},
		"l/V2": {Entry: Entry{ID: "l/V2", Line: "l", Kind: KindVerification, Title: "older", Verifies: []string{"l/I1"}, How: HowAudit, Standards: []string{"l/S3"}}},
	}
	audits := map[string]Verdict{"l/S2": {Verdict: auditReached, At: older}, "l/V1": {Verdict: auditPartly, At: newer}, "l/V2": {Verdict: auditReached, At: older}}
	rt := Routes{Evidence: Evidence{Now: func() time.Time { return now },
		Reading: func(context.Context, ReadingRef) (float64, bool, error) { return 3, true, nil },
		ReadingBefore: func(context.Context, ReadingRef) (time.Time, *ReadingPoint, error) {
			return dayEnd, &ReadingPoint{Value: 1, At: dayEnd.Add(-24 * time.Hour)}, nil
		},
		Audit: func(_ context.Context, id string) (Verdict, bool, error) { v, ok := audits[id]; return v, ok, nil },
	}}
	d := rt.detail(context.Background(), "l", latest, nil, nil)
	if len(d.Scorecard) != 4 {
		t.Fatalf("scorecard: %+v", d.Scorecard)
	}
	got := map[string]ScoreRow{}
	for _, r := range d.Scorecard {
		got[r.ID] = r
	}
	if r := got["l/S1"]; r.Source != ScoreReading || r.Score != 3.0 || r.Target == nil || *r.Target != 2 || r.Better != "lower" || r.Unit != "count" ||
		r.At == nil || !r.At.Equal(dayEnd) || r.Previous == nil || r.Previous.Value != 1 {
		t.Fatalf("reading row: %+v", r)
	}
	if r := got["l/S2"]; r.Source != ScoreAudit || r.Score != auditReached || r.At == nil || !r.At.Equal(older) || r.Previous != nil {
		t.Fatalf("audited standard: %+v", r)
	}
	if r := got["l/S3"]; r.Source != ScoreAudit || r.Score != auditPartly || r.At == nil || !r.At.Equal(newer) {
		t.Fatalf("audited by the newest verification: %+v", r)
	}
	if r := got["l/S4"]; r.Source != ScoreSelf || r.Score != nil || r.At != nil || r.Target != nil {
		t.Fatalf("self: %+v", r)
	}
}

// Origin: 5-approvals/I45 (8-4-cadence m_01M97E6G9J, m_01M97AFM0T, task m_01M97CJ6RG; 2026-12-07):
// a scorecard row says whether its standard is met: a reading against its
// target by better (higher: at or over; lower: at or under), the audit's
// 达到 true and 部分 or 没达到 false; null with no score or no direction.
func TestScoreRowSaysMet(t *testing.T) {
	is := func(b *bool, want *bool) bool {
		return b == nil && want == nil || b != nil && want != nil && *b == *want
	}
	yes, no := true, false
	for _, c := range []struct {
		got, want *bool
		name      string
	}{
		{metReading(5, 4, "higher"), &yes, "higher over"},
		{metReading(4, 4, "higher"), &yes, "higher at"},
		{metReading(3, 4, "higher"), &no, "higher under"},
		{metReading(3, 4, "lower"), &yes, "lower under"},
		{metReading(5, 4, "lower"), &no, "lower over"},
		{metReading(5, 4, ""), nil, "no direction"},
		{metAudit(auditReached), &yes, "reached"},
		{metAudit(auditPartly), &no, "partly"},
		{metAudit(auditMissed), &no, "missed"},
		{metAudit(""), nil, "no verdict"},
	} {
		if !is(c.got, c.want) {
			t.Fatalf("%s: %v", c.name, c.got)
		}
	}
	now := time.Date(2026, 12, 7, 20, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "higher", Reading: &ReadingRef{Source: "evaluation", Name: "x", Target: 2, Better: "higher"}}},
		"l/S2": {Entry: Entry{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "audited"}},
		"l/S3": {Entry: Entry{ID: "l/S3", Line: "l", Kind: KindStandard, Title: "self"}},
		"l/S4": {Entry: Entry{ID: "l/S4", Line: "l", Kind: KindStandard, Title: "dropped", Dropped: "moot"}},
	}
	rt := Routes{Evidence: Evidence{Now: func() time.Time { return now },
		Reading: func(context.Context, ReadingRef) (float64, bool, error) { return 3, true, nil },
		Audit: func(_ context.Context, id string) (Verdict, bool, error) {
			return Verdict{Verdict: auditPartly, At: now}, id == "l/S2", nil
		},
	}}
	d := rt.detail(context.Background(), "l", latest, nil, nil)
	got := map[string]ScoreRow{}
	for _, r := range d.Scorecard {
		got[r.ID] = r
	}
	if len(got) != 3 || !is(got["l/S1"].Met, &yes) || !is(got["l/S2"].Met, &no) || !is(got["l/S3"].Met, nil) {
		t.Fatalf("scorecard: %+v", d.Scorecard)
	}
}
