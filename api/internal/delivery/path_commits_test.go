//bifrost:owner delivery

package delivery

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	k8sfake "k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// Origin: 事故 2026-12-05, after a PROD restart the ledger read infra commits
// one Gitea read at a time, 20 a pass, and a commit two days old stayed "not
// on PROD" for hours. One list per synced revision and path settles them all.
// The list walks pages until it passes since or a page comes back short; the
// control is a walk with no old commit, which stops at the page cap and says
// it is not complete.
func TestPathCommits(t *testing.T) {
	since := time.Date(2026, 9, 5, 0, 0, 0, 0, time.UTC)
	var pages []string
	gitea := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if r.URL.Path != "/api/v1/repos/bifrost/repo-infra/commits" || q.Get("files") != "true" || q.Get("path") != "k8s/overlays/platform-prod" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		pages = append(pages, q.Get("sha")+"#"+q.Get("page"))
		w.Header().Set("Content-Type", "application/json")
		var items []string
		for i := 0; i < pathCommitsPage; i++ {
			at := "2026-12-01T00:00:00Z"
			if q.Get("sha") == "r1" && q.Get("page") == "2" && i == pathCommitsPage-1 {
				at = "2026-09-01T00:00:00-05:00" // older than since: the walk stops after this page
			}
			items = append(items, fmt.Sprintf(`{"sha":"c%s-%d","created":%q,"files":[{"filename":"k8s/overlays/platform-prod/f%d.yaml"}]}`, q.Get("page"), i, at, i))
		}
		_, _ = w.Write([]byte("[" + strings.Join(items, ",") + "]"))
	}))
	t.Cleanup(gitea.Close)
	t.Setenv("GITEA_BASE", gitea.URL)
	s := NewService(&config.ClusterEntry{ID: "test"})
	s.SetClientsetForTest(k8sfake.NewSimpleClientset())
	f := s.PolicyFacts()
	ctx := context.Background()

	got, complete, err := f.PathCommits(ctx, "repo-infra", "r1", "k8s/overlays/platform-prod", since)
	if err != nil || !complete || len(got) != 2*pathCommitsPage || strings.Join(pages, ",") != "r1#1,r1#2" {
		t.Fatalf("two pages, complete: %d complete=%v err=%v pages=%v", len(got), complete, err, pages)
	}
	if fs := got["c1-3"]; len(fs) != 1 || fs[0] != "k8s/overlays/platform-prod/f3.yaml" {
		t.Fatalf("a commit's files: %v", fs)
	}

	pages = nil
	got, complete, err = f.PathCommits(ctx, "repo-infra", "r2", "k8s/overlays/platform-prod", since)
	if err != nil || complete || len(pages) != pathCommitsMaxPages || len(got) != pathCommitsMaxPages*pathCommitsPage {
		t.Fatalf("no commit older than since: stops at the cap, not complete: %d complete=%v err=%v pages=%d", len(got), complete, err, len(pages))
	}

	if _, _, err := f.PathCommits(ctx, "repo-missing", "r1", "k8s/overlays/platform-prod", since); err == nil {
		t.Fatalf("a repository Gitea does not hold is an error")
	}
}
