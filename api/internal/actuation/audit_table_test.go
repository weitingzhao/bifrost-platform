package actuation

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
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
	l.HandleList(rec, httptest.NewRequest(http.MethodGet, "/api/v1/audit?source=configmap", nil))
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

// 2026-12-02, TD-602: without source the table answers first; when it holds
// fewer than a page, the document's records from before the table began
// follow, and a record both hold appears once. A failing table falls back to
// the document (PROD compared 205 overlapping records, all equal, before
// this became the default).
func TestAuditListDefaultsToTableThenOlderDocument(t *testing.T) {
	t0 := time.Date(2026, 12, 2, 18, 0, 0, 0, time.UTC)
	l := &AuditLog{records: []AuditRecord{
		{ID: "3", Action: "c", At: t0.Add(2 * time.Hour)},
		{ID: "2", Action: "b", At: t0.Add(time.Hour)},
		{ID: "1", Action: "a", At: t0},
	}}
	read := func(rows []AuditRecord, err error) {
		l.UseTable(func(context.Context, int64, int) ([]AuditRecord, bool, error) { return rows, false, err })
	}
	list := func() []string {
		rec := httptest.NewRecorder()
		l.HandleList(rec, httptest.NewRequest(http.MethodGet, "/api/v1/audit", nil))
		var body struct {
			Records []AuditRecord `json:"records"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		var ids []string
		for _, r := range body.Records {
			ids = append(ids, r.ID)
		}
		return ids
	}
	read([]AuditRecord{{ID: "4", Action: "d", At: t0.Add(3 * time.Hour)}, {ID: "3", Action: "c", At: t0.Add(2 * time.Hour)}}, nil)
	if got := list(); len(got) != 4 || got[0] != "4" || got[1] != "3" || got[2] != "2" || got[3] != "1" {
		t.Fatalf("table then older document: %v", got)
	}
	read(nil, context.DeadlineExceeded)
	if got := list(); len(got) != 3 || got[0] != "3" {
		t.Fatalf("failed table falls back to the document: %v", got)
	}
}
