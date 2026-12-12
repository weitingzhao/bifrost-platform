package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Ask m_01M9K759CVYBJRSX9Z4M8NF944 (3-4, 2026-12-11): the Lobby's ci-rhythm counted STG and PROD releases per
// repository on the page. A deploy counts for a repository when it brings it a commit the lane's deploy before did
// not run; a platform deploy always carries bifrost-ui and does not count it again. Two lanes carrying one
// repository at different commits do not count each other. A deploy that names no repos says nothing: no value.
func TestRepoDeployReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 13, 12, 0, 0, 0, Zone), 1)
	at := func(h int) time.Time { return w.From.Add(time.Duration(h) * time.Hour) }
	dep := func(h int, env, lane string, repos ...string) eventlog.Row {
		b := map[string]any{"env": env, "lane": lane, "change": "succeeded"}
		if repos != nil {
			l := []any{}
			for _, r := range repos {
				l = append(l, r)
			}
			b["repos"] = l
		}
		return eventlog.Row{Type: "release.deploy.finished", At: at(h), Body: b}
	}
	earlier := []eventlog.Row{
		dep(-30, "stg", "platform"),
		dep(-20, "stg", "platform", "bifrost-platform@a", "bifrost-ui@u1"),
		dep(-10, "stg", "trade", "bifrost-trade-api@t1", "bifrost-ui@u0"),
	}
	rows := []eventlog.Row{
		dep(1, "stg", "platform", "bifrost-platform@b", "bifrost-ui@u1"),
		dep(2, "stg", "trade", "bifrost-trade-api@t1", "bifrost-ui@u0"),
		dep(3, "stg", "platform", "bifrost-platform@c", "bifrost-ui@u2", "bifrost-trade-infra@i1"),
		dep(4, "prod", "platform", "bifrost-platform@c"),
		{Type: "release.deploy.finished", At: at(5), Body: map[string]any{"env": "stg", "lane": "platform", "change": "failed", "repos": []any{"bifrost-platform@d"}}},
	}
	got := map[string]float64{}
	for _, r := range repoDeployReadings("stg", earlier, rows, w) {
		if r.Value == nil || r.Status != StatusOK {
			t.Fatalf("%+v", r)
		}
		got[r.Labels["repo"]] = *r.Value
	}
	want := map[string]float64{"bifrost-platform": 2, "bifrost-ui": 1, "bifrost-trade-infra": 1}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
	// PROD's only deploy follows none that named repos in its lane: counted, first seen.
	if rs := repoDeployReadings("prod", nil, rows, w); len(rs) != 1 || rs[0].Value == nil || *rs[0].Value != 1 {
		t.Fatalf("prod: %+v", rs)
	}
	// A window holding a deploy without repos, or a repository whose deploy before named none, has no value.
	for _, c := range [][]eventlog.Row{{dep(1, "stg", "platform")}, {dep(-1, "stg", "platform"), dep(1, "stg", "platform", "bifrost-platform@x")}} {
		rs := repoDeployReadings("stg", nil, c, w)
		if len(rs) != 1 || rs[0].Value != nil || rs[0].Status != StatusTooFew {
			t.Fatalf("not named: %+v", rs)
		}
	}
	// No deploy in the window: a measured zero.
	if rs := repoDeployReadings("stg", earlier, nil, w); len(rs) != 1 || rs[0].Value == nil || *rs[0].Value != 0 {
		t.Fatalf("none: %+v", rs)
	}
}
