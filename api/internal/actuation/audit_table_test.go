package actuation

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// 2026-12-02, TD-602: GET /audit?source=table reads the bound store (every
// record, in pages); without a store it answers 503, and without source it
// still answers from the document (the control). OnRecord tells every
// observer, not only the last one bound.
func TestAuditListReadsTheBoundTable(t *testing.T) {
	l := &AuditLog{}
	rec := httptest.NewRecorder()
	l.HandleList(rec, httptest.NewRequest(http.MethodGet, "/api/v1/audit?source=table", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unbound table: %d", rec.Code)
	}
	var asked [2]int64
	l.UseTable(func(_ context.Context, before int64, limit int) ([]AuditRecord, bool, error) {
		asked = [2]int64{before, int64(limit)}
		return []AuditRecord{{ID: "7", Action: "a"}}, true, nil
	})
	rec = httptest.NewRecorder()
	l.HandleList(rec, httptest.NewRequest(http.MethodGet, "/api/v1/audit?source=table&before=9&limit=20", nil))
	var body struct {
		Records []AuditRecord `json:"records"`
		More    bool          `json:"more"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || len(body.Records) != 1 || !body.More || asked != [2]int64{9, 20} {
		t.Fatalf("table read: %s asked=%v err=%v", rec.Body.String(), asked, err)
	}
	rec = httptest.NewRecorder()
	l.HandleList(rec, httptest.NewRequest(http.MethodGet, "/api/v1/audit", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("document read: %d", rec.Code)
	}
	n := 0
	l.OnRecord(func(AuditRecord) { n++ })
	l.OnRecord(func(AuditRecord) { n++ })
	l.tell(AuditRecord{})
	if n != 2 {
		t.Fatalf("observers told: %d", n)
	}
}
