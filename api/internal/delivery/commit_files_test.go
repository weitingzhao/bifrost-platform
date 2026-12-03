//bifrost:owner delivery

package delivery

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	k8sfake "k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// Origin: 2026-12-03, the evaluation readout's line_out_of_domain reads which
// domains a commit touched, and delivery read a commit's message only. A
// rename names both paths (the landing reads previous_filename for the same
// reason: a moved file is seen at its old place too); a long list is said to
// be possibly cut short, so a reader does not take it for the whole change.
// The controls: a commit Gitea does not hold is ok=false, not an error; a
// short list is not truncated.
func TestCommitFiles(t *testing.T) {
	many := make([]string, 0, commitFilesMaybeCut)
	for i := 0; i < commitFilesMaybeCut; i++ {
		many = append(many, fmt.Sprintf(`{"filename":"f%d.go"}`, i))
	}
	gitea := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Query().Get("files") != "true" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		switch r.URL.Path {
		case "/api/v1/repos/bifrost/repo-app/git/commits/" + factSHA1:
			_, _ = w.Write([]byte(`{"sha":"` + factSHA1 + `","files":[{"filename":"a/new.go","previous_filename":"b/old.go","status":"renamed"},{"filename":"c.md","status":"modified"},{"filename":"c.md"}]}`))
		case "/api/v1/repos/bifrost/repo-app/git/commits/" + factSHA2:
			_, _ = w.Write([]byte(`{"sha":"` + factSHA2 + `","files":[` + strings.Join(many, ",") + `]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(gitea.Close)
	t.Setenv("GITEA_BASE", gitea.URL)
	s := NewService(&config.ClusterEntry{ID: "test"})
	s.SetClientsetForTest(k8sfake.NewSimpleClientset())
	f := s.PolicyFacts()
	ctx := context.Background()

	paths, cut, ok, err := f.CommitFiles(ctx, "repo-app", factSHA1)
	if err != nil || !ok || cut || strings.Join(paths, ",") != "a/new.go,b/old.go,c.md" {
		t.Fatalf("rename: %v cut=%v ok=%v err=%v", paths, cut, ok, err)
	}
	paths, cut, ok, err = f.CommitFiles(ctx, "repo-app", factSHA2)
	if err != nil || !ok || !cut || len(paths) != commitFilesMaybeCut {
		t.Fatalf("long list: %d cut=%v ok=%v err=%v", len(paths), cut, ok, err)
	}
	if _, _, ok, err := f.CommitFiles(ctx, "repo-app", factSHA3); err != nil || ok {
		t.Fatalf("missing commit: ok=%v err=%v", ok, err)
	}
}
