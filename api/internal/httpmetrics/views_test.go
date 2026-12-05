package httpmetrics

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

func viewRequest(view, harness string) *http.Request {
	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	if view != "" {
		req.Header.Set(viewHeader, view)
	}
	if harness != "" {
		req.Header.Set(harnessHeader, harness)
	}
	return req
}

func metricsText(m *Metrics) string {
	var b strings.Builder
	m.Write(&b)
	return b.String()
}

// Origin: 2026-12-05, ledger 8-3-metrics/I18 — get_brief fans out into many requests, so the reader names the read once.
func TestViewsCountBlocksAndPages(t *testing.T) {
	m := New()
	m.recordView(viewRequest("page=brief; format=text; blocks=ci-runs,ci-runs,line-plan", "claude"))
	m.recordView(viewRequest("page=brief;format=page;blocks=ci-runs", ""))
	m.recordView(viewRequest("", "claude"))
	out := metricsText(m)
	for _, want := range []string{
		`brief_block_reads_total{block="ci-runs",harness="claude"} 1`,
		`brief_block_reads_total{block="line-plan",harness="claude"} 1`,
		`brief_block_reads_total{block="ci-runs",harness="console"} 1`,
		`console_page_views_total{page="brief",format="text"} 1`,
		`console_page_views_total{page="brief",format="page"} 1`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %s in\n%s", want, out)
		}
	}
}

// Origin: same — labels stay bounded without a list: malformed names and names past the cap are "other".
func TestViewsLabelsStayBounded(t *testing.T) {
	m := New()
	m.recordView(viewRequest("page=Brief_Page; format=page", "gpt"))
	for i := 0; i < viewLabelCap+5; i++ {
		m.recordView(viewRequest(fmt.Sprintf("page=p%d; format=page", i), "codex"))
	}
	out := metricsText(m)
	if !strings.Contains(out, `console_page_views_total{page="other",format="page"} 6`) {
		t.Errorf("malformed and over-cap pages should fold into other:\n%s", out)
	}
	if strings.Contains(out, `page="p70"`) {
		t.Error("a page past the cap was kept by name")
	}
}

// Origin: same — a header that is not one read counts nothing, and neither does a refused request.
func TestViewsIgnoreBadHeadersAndRefusals(t *testing.T) {
	m := New()
	for _, h := range []string{"format=page", "page=brief; format=pdf", "page=brief; format=page; extra=1", "garbage"} {
		m.recordView(viewRequest(h, ""))
	}
	r := chi.NewRouter()
	r.Use(m.Middleware(r))
	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusUnauthorized) })
	r.ServeHTTP(httptest.NewRecorder(), viewRequest("page=brief; format=page", ""))
	if strings.Contains(metricsText(m), "console_page_views_total{") {
		t.Error("a bad header or a refused request was counted")
	}
}
