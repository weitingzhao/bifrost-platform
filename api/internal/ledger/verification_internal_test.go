package ledger

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 10-cockpit's split of delivery and verification, step 2 (letter
// m_01M96RADP974864MYHB1JSEGS6): a verification is its own entry, judged
// after the items it verifies are delivered, and names the items that make
// up a short result.
func TestVerificationWritesHoldToTheirKind(t *testing.T) {
	ok := Entry{ID: "l/V1", Line: "l", Kind: KindVerification, Title: "p95 under 5s", Verifies: []string{"l/I2"}, How: HowAudit, After: "1d"}
	if err := ok.check(); err != nil {
		t.Fatalf("a verification: %v", err)
	}
	bad := map[string]Entry{
		"no items":          {ID: "l/V1", Line: "l", Kind: KindVerification, Title: "t", How: HowAudit},
		"not an item":       {ID: "l/V1", Line: "l", Kind: KindVerification, Title: "t", Verifies: []string{"l/S1"}, How: HowAudit},
		"no how":            {ID: "l/V1", Line: "l", Kind: KindVerification, Title: "t", Verifies: []string{"l/I1"}},
		"reading, no std":   {ID: "l/V1", Line: "l", Kind: KindVerification, Title: "t", Verifies: []string{"l/I1"}, How: HowReading},
		"bad after":         {ID: "l/V1", Line: "l", Kind: KindVerification, Title: "t", Verifies: []string{"l/I1"}, How: HowAudit, After: "2w"},
		"fixed by standard": {ID: "l/V1", Line: "l", Kind: KindVerification, Title: "t", Verifies: []string{"l/I1"}, How: HowAudit, FixedBy: []string{"l/S1"}},
		"makes commits":     {ID: "l/V1", Line: "l", Kind: KindVerification, Title: "t", Verifies: []string{"l/I1"}, How: HowAudit, Work: []string{"W"}},
		"on an item":        {ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", Verifies: []string{"l/I2"}},
		"letter":            {ID: "l/I1", Line: "l", Kind: KindVerification, Title: "t", Verifies: []string{"l/I2"}, How: HowAudit},
	}
	for name, e := range bad {
		if err := e.check(); err == nil {
			t.Errorf("%s: written", name)
		}
	}
	latest := map[string]Version{"l/I2": {Entry: Entry{ID: "l/I2", Kind: KindItem}}}
	if err := refsFit(ok, latest); err != nil {
		t.Fatalf("refs: %v", err)
	}
	missing := ok
	missing.FixedBy = []string{"l/I9"}
	if err := refsFit(missing, latest); err == nil {
		t.Fatal("fixed_by an item not in the ledger was let through")
	}
	// A body written and read back is the same entry.
	if back := fromRow(eventlog.Row{Body: ok.body()}); !sameEntry(back.Entry, ok) {
		t.Fatalf("round trip = %+v", back.Entry)
	}
}

func TestVerificationStates(t *testing.T) {
	t0 := time.Date(2026, 12, 6, 10, 0, 0, 0, time.UTC)
	h := func(n int) time.Time { return t0.Add(time.Duration(n) * time.Hour) }
	at := func(n int) *time.Time { x := h(n); return &x }
	e := Entry{ID: "l/V1", Line: "l", Kind: KindVerification, Verifies: []string{"l/I1", "l/I2"}, How: HowAudit, After: "12h"}
	both := map[string]*Delivery{"l/I1": {Delivered: true, DeliveredAt: at(1)}, "l/I2": {Delivered: true, DeliveredAt: at(3)}}
	one := map[string]*Delivery{"l/I1": {Delivered: true, DeliveredAt: at(1)}, "l/I2": {}}

	cases := []struct {
		name    string
		d       map[string]*Delivery
		verdict string
		sr      *standardsRead
		how     string
		now     int
		want    string
	}{
		{"one not delivered", one, "", nil, HowAudit, 40, CheckWaitingDelivery},
		{"before due", both, auditReached, nil, HowAudit, 14, CheckNotDue},
		{"due, no conclusion", both, "", nil, HowAudit, 16, CheckVerifying},
		{"past grace", both, "", nil, HowAudit, 40, CheckOverdue},
		{"reached", both, auditReached, nil, HowAudit, 16, CheckPassed},
		{"partly", both, auditPartly, nil, HowAudit, 16, CheckShort},
		{"readings met", both, "", &standardsRead{checked: 1}, HowReading, 16, CheckPassed},
		{"reading short", both, "", &standardsRead{checked: 1, short: []string{"l/S1 warn (p95 7s)"}}, HowReading, 16, CheckShort},
		{"reading unread", both, "", &standardsRead{checked: 1, short: []string{"l/S1 unknown (not read)"}}, HowReading, 16, CheckVerifying},
	}
	for _, c := range cases {
		e.How = c.how
		cv := checkOf(e, c.d, c.verdict, c.sr, h(c.now))
		if cv.State != c.want {
			t.Errorf("%s: %s, want %s", c.name, cv.State, c.want)
		}
	}
	cv := checkOf(e, both, auditMissed, nil, h(16))
	if !cv.DeliveredAt.Equal(h(3)) || !cv.Due.Equal(h(15)) || cv.FixPlanned || cv.Verifier != defaultVerifier {
		t.Fatalf("check = %+v", cv)
	}
	if st := statusOfCheck(cv); st.Status != StateWarn || !strings.HasSuffix(st.Reason, "fixed_by names no item") {
		t.Fatalf("short, no fix = %+v", st)
	}
	e.FixedBy, e.How = []string{"l/I4"}, HowSelf
	if cv := checkOf(e, both, auditMissed, nil, h(16)); !cv.FixPlanned || cv.Verifier != "l" {
		t.Fatalf("fixed, self = %+v", cv)
	}
}

// What a line wrote before the kind was there (an item citing a read or
// dated standard, or one the audit concluded on) reads as a verification,
// computed and not written, until a written one verifies the item.
func TestItemImpliesAVerification(t *testing.T) {
	due := time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/S1": {Entry: Entry{ID: "l/S1", Kind: KindStandard, Reading: &ReadingRef{Source: "evaluation", Name: "p95"}, VerifyAfter: "12h"}},
		"l/S2": {Entry: Entry{ID: "l/S2", Kind: KindStandard, ExpectedBy: &due, VerifyAfter: "2d"}},
		"l/S3": {Entry: Entry{ID: "l/S3", Kind: KindStandard}},
		"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", Standards: []string{"l/S1", "l/S2", "l/S3"}}},
		"l/I2": {Entry: Entry{ID: "l/I2", Line: "l", Kind: KindItem, Standards: []string{"l/S3"}}},
		"l/I3": {Entry: Entry{ID: "l/I3", Line: "l", Kind: KindItem, Dropped: "no", Standards: []string{"l/S1"}}},
	}
	v, ok := implicitOf(latest["l/I1"].Entry, latest, false)
	if !ok || v.ID != "l/I1/V" || v.How != HowReading || v.After != "2d" || len(v.Standards) != 2 || v.checkVerification() != nil {
		t.Fatalf("implied = %+v %v", v, ok)
	}
	if _, ok := implicitOf(latest["l/I2"].Entry, latest, false); ok {
		t.Fatal("an undated standard with no reading implied a verification")
	}
	if v, ok := implicitOf(latest["l/I2"].Entry, latest, true); !ok || v.How != HowAudit {
		t.Fatalf("audited = %+v %v", v, ok)
	}
	if _, ok := implicitOf(latest["l/I3"].Entry, latest, true); ok {
		t.Fatal("a dropped item implied a verification")
	}
	latest["l/V1"] = Version{Entry: Entry{ID: "l/V1", Kind: KindVerification, Verifies: []string{"l/I1"}}}
	if _, ok := implicitOf(latest["l/I1"].Entry, latest, true); ok {
		t.Fatal("implied one beside a written verification")
	}
}
