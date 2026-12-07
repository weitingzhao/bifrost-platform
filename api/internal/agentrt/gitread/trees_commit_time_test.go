package gitread

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// CommitTime feeds the CI page's pin ages (TD-620): the committer date of
// the commit asked for, and an error for an answer about another commit.
func TestCommitTimeReadsTheCommitterDate(t *testing.T) {
	t.Parallel()
	const sha = "0123456789abcdef0123456789abcdef01234567"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/git/commits/"+sha) {
			_, _ = w.Write([]byte(`{"sha":"ffffffffffffffffffffffffffffffffffffffff","commit":{"committer":{"date":"2026-11-20T12:00:00Z"}}}`))
			return
		}
		_, _ = w.Write([]byte(`{"sha":"` + sha + `","commit":{"committer":{"date":"2026-11-20T06:00:00-06:00"}}}`))
	}))
	defer srv.Close()
	g := &Trees{Access: func(context.Context) (Access, error) { return Access{Base: srv.URL, Org: "bifrost"}, nil }, Client: srv.Client()}
	at, err := g.CommitTime(context.Background(), "r", sha)
	if err != nil || !at.Equal(time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC)) {
		t.Fatalf("CommitTime = %v, %v", at, err)
	}
	if _, err := g.CommitTime(context.Background(), "r", strings.Repeat("1", 40)); err == nil {
		t.Fatal("an answer about another commit must be an error")
	}
}
