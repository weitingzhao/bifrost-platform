package ledger

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
)

// Origin: 2026-12-06, 5-approvals/I38 (10-cockpit's task
// m_01M973X9MC6SENRM8H48MRD2VD): five changes to how delivery is computed
// each showed what was wrong only once on PROD. A snapshot of one
// computation's reads, replayed by the same build, gives every item as it
// was served (no change); a build whose reach reads a list differently is
// told which item changes and how; a cold replay reads the recorded
// delivery. Negative control: without the recorded row the cold item reads
// not read. The ledger holds a goal and parents as written before
// 5-approvals/I41, and replays the same.
func TestASnapshotReplaysToWhatWasServed(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.MigratedWith(t, "seeded", func(ctx context.Context, owner *pgx.Conn) error {
		_, err := actor.Seed(ctx, owner)
		return err
	})
	pool := db.Pool(t, db.Runtime)
	w := actor.Writer{Actor: "thread:local_a", Token: "test"}
	for _, e := range []Entry{
		{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "goal"},
		{ID: "l/I1", Line: "l", Kind: KindItem, Title: "released", Parent: "l/G1", Work: []string{"W-1"}},
		{ID: "l/I2", Line: "l", Kind: KindItem, Title: "a manifest", Parent: "l/G1", Work: []string{"W-2"}},
		{ID: "l/I3", Line: "l", Kind: KindItem, Title: "on main", Parent: "l/G1", Work: []string{"W-3"}},
	} {
		storeOld(t, ctx, pool, w, e)
	}
	now := time.Now().UTC().Truncate(time.Second)
	raw := []Commit{
		{Repo: "bifrost-platform", SHA: "a1", At: now.Add(-3 * time.Hour), Work: []string{"W-1"}, Landed: true, ProdAt: now.Add(-2 * time.Hour)},
		{Repo: reachInfraRepo, SHA: "b2", At: now.Add(-3 * time.Hour), Work: []string{"W-2"}, Landed: true, StgUnread: true},
		{Repo: reachInfraRepo, SHA: "c3", At: now.Add(-time.Hour), Work: []string{"W-3"}, Landed: true, StgUnread: true},
	}
	// The reach: the PROD app syncs k8s/overlays/prod at r9, whose list
	// names b2 under it.
	app := SyncedApp{Prod: true, AutomatedSync: true, SourceRepo: "https://git/x/" + reachInfraRepo + ".git", SourcePath: "k8s/overlays/prod", Revision: "r9"}
	reach := NewGitopsReach(func(context.Context) []SyncedApp { return []SyncedApp{app} }, nil, nil)
	reach.lists[reachInfraRepo+"@k8s/overlays/prod"] = pathList{rev: "r9", commits: map[string][]string{"b2": {"k8s/overlays/prod/x.yaml"}}}
	rt := Routes{Host: recHost{db: pool}, Evidence: Evidence{
		Raw: func(context.Context) ([]Commit, []ManifestApply, error) {
			return append([]Commit(nil), raw...), nil, nil
		},
		Reach: func() *GitopsReach { return reach },
		ReleaseStep: func(_ context.Context, repo, sha string) (string, error) {
			return StepRelease, nil
		},
	}}
	rt.Evidence.Commits = func(ctx context.Context) ([]Commit, error) {
		c, a, err := rt.Evidence.Raw(ctx)
		reach.ApplyWith(ctx, c, a)
		return c, err
	}
	s, err := rt.Snapshot(ctx)
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	if !s.Items["l/I1"].Delivered || s.Items["l/I3"].Delivered || len(s.Steps) == 0 || s.Reach == nil || len(s.Reach.Lists) != 1 {
		t.Fatalf("served: %+v steps %d reach %+v", s.Items, len(s.Steps), s.Reach)
	}
	b, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var back Snapshot
	if err := json.Unmarshal(b, &back); err != nil {
		t.Fatal(err)
	}
	got, err := Replay(ctx, back, ReplayOptions{})
	if err != nil {
		t.Fatalf("replay: %v", err)
	}
	if ch := Diff(back.Items, got); len(ch) != 0 {
		t.Fatalf("the same build changed: %+v", ch)
	}
	// Another build whose reach does not read b2 under the path (its list
	// as a different build keyed it): I2 is no longer delivered, and the
	// infra commits whose list is missing read not read; I1 is as served.
	other := back
	r := *back.Reach
	r.Lists = map[string]ReachList{}
	other.Reach = &r
	got, err = Replay(ctx, other, ReplayOptions{})
	if err != nil {
		t.Fatal(err)
	}
	ch := Diff(back.Items, got)
	if len(ch) != 2 || ch[0].ID != "l/I2" || ch[0].What[0] != "delivered" || ch[0].After.Delivered || ch[1].ID != "l/I3" || !ch[1].After.Unread {
		t.Fatalf("changes: %+v", ch)
	}
	// Cold, with a recorded row for I1 at its newest version: delivered;
	// I3 (no row) reads not read.
	vs := back.Items["l/I1"]
	_, all := fold(back.Rows)
	back.Recorded = map[string]RecordedDelivery{"l/I1": {Delivery: Delivery{Delivered: true, DeliveredAt: vs.DeliveredAt}, VersionAt: all["l/I1"][len(all["l/I1"])-1].At}}
	got, err = Replay(ctx, back, ReplayOptions{Cold: true})
	if err != nil {
		t.Fatal(err)
	}
	if !got["l/I1"].Delivered || got["l/I1"].Unread {
		t.Fatalf("cold with a row: %+v", got["l/I1"])
	}
	if !got["l/I3"].Unread {
		t.Fatalf("cold without a row: %+v", got["l/I3"])
	}
	// -serve answers a line's page from the snapshot with a host that has
	// no database (2026-12-06: the first PROD snapshot served panicked in
	// the delivery record's write); a replay writes nothing.
	served, err := ReplayRoutes(back, ReplayOptions{}, noDBHost{})
	if err != nil {
		t.Fatal(err)
	}
	mux := chi.NewRouter()
	mux.Get("/lines/{line}", served.HandleLine)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/lines/l", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "l/I1") {
		t.Fatalf("served line: %d %.300s", rec.Code, rec.Body.String())
	}
}

// noDBHost is ledgerdiff -serve's host: reads only, no database.
type noDBHost struct{}

func (noDBHost) DB() eventlog.DB { return nil }
func (noDBHost) Writer(*http.Request) (actor.Writer, error) {
	return actor.Writer{}, errors.New("reads only")
}
func (noDBHost) Decode(w http.ResponseWriter, _ *http.Request, _ any) bool { return false }
func (noDBHost) JSON(w http.ResponseWriter, status int, v any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func (h noDBHost) Fail(w http.ResponseWriter, err error) {
	h.JSON(w, http.StatusInternalServerError, err.Error())
}
