package server

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/ownercard"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/assessmentreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planimport"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/rules"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/storekit"
	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy/rptest"
)

// The worlds of TestRoutesMoveStateOnlyByEvents and what brings each to its
// point: each write route's valid request, as its client sends it, checked
// like every other request.
// The running, submitted and lost stages claimed a task and drove an attempt; they went with the
// claim and attempt routes (LANE-BIZ-ALIGN, 2026-11-14).
var fuzzStages = []string{"base"}

const (
	expectWrites  = "writes"  // its valid request appends events
	expectAnswers = "answers" // its valid request is answered and writes nothing
	expectRetired = "retired" // every request is refused 410 and writes nothing (I5 step 1)
)

// routeExpect is every write route (an attempt action apart) and what its
// valid request does. Reads that write are listed too (an exam paper is
// recorded when it is handed out).
var routeExpect = map[string]string{
	"PUT artifacts/{id}": expectWrites,

	"POST messages": expectWrites, "POST messages/ack": expectWrites,
	"POST controls": expectWrites, "DELETE controls/{id}": expectWrites,
	"POST plan/proposals": expectRetired, "POST plan/imports": expectRetired, "POST plan/{id}/notes": expectRetired,
	"POST plan/{id}/signoff": expectRetired,
	"POST external-work":     expectWrites, "POST external-work/{id}/events": expectWrites,
	"POST owner-said":            expectWrites,
	"POST capability-misses":     expectWrites,
	"POST said-stream":           expectAnswers, // kept in memory, no event (saidstream)
	"POST owner-issues":          expectWrites,
	"POST memories":              expectWrites,
	"PUT ledger/entry":           expectWrites,
	"POST ledger/move":           expectWrites,
	"PUT brief/sizes":            expectWrites,
	"PUT brief/pages":            expectWrites,
	"PUT brief/checks":           expectAnswers, // one state file, no event (briefchecks)
	"POST brief/widgets":         expectAnswers, // one state file, no event (briefwidgets)
	"POST memories/local-counts": expectWrites,
	"POST memories/noted-counts": expectWrites,
	"POST laws/{code}/text":      expectWrites, "POST laws/{code}/text/{version}/verdict": expectWrites,
	"POST laws/citers":           expectWrites,
	"POST rules/{rule_id}/check": expectAnswers, "POST rules/{rule_id}/proposals": expectWrites,
	"POST rules/{rule_id}/sign": expectWrites, "POST rules/{rule_id}/tighten": expectWrites,
	// A report names branches the cleanup offered, the attempt branches of
	// finished tasks: no world here finishes one, so the valid report is the
	// empty one (TestPruneRoutes records real ones).

}

var fuzzAttemptActions = []string{"heartbeat", "start", "checkpoint", "computed", "persist", "submit", "salvage", "ended"}

// Check the closed route inventory even when PostgreSQL is unavailable.
func TestWriteRoutesHaveEventExpectations(t *testing.T) {
	for _, rt := range walkRoutes(t) {
		if rt.method == http.MethodGet {
			continue
		}
		for _, key := range routeKeys(rt) {
			if want := routeExpect[key]; want != expectWrites && want != expectAnswers && want != expectRetired {
				t.Errorf("%s: add its valid request and event expectation", key)
			}
		}
	}
}

// routeKeys is the route's keys in routeExpect and the tally: an attempt
// route by its action.
func routeKeys(rt fuzzRoute) []string {
	if rt.pattern == "attempts/{id}/{action}" {
		out := make([]string, 0, len(fuzzAttemptActions))
		for _, a := range fuzzAttemptActions {
			out = append(out, rt.method+" attempts/{id}/"+a)
		}
		return out
	}
	return []string{rt.method + " " + rt.pattern}
}

func keyFor(rt fuzzRoute, path string) string {
	if rt.pattern == "attempts/{id}/{action}" {
		if a := path[strings.LastIndex(path, "/")+1:]; slices.Contains(fuzzAttemptActions, a) {
			return rt.method + " attempts/{id}/" + a
		}
	}
	return rt.method + " " + rt.pattern
}

// stage builds a world (world's, plus missions M-2 proposed and M-3 paused
// and host h2; no task has a row since 0020), serves it, and brings it to
// its point.
func (f *stateFuzz) stage(t *testing.T, name string) *httptest.Server {
	t.Helper()
	tx := func(fn func(pgx.Tx) error) { t.Helper(); must(t, eventlog.InTx(ctx, f.pool, fn)) }
	tx(func(tx pgx.Tx) error {
		for _, id := range []string{"M-2", "M-3"} {
			if _, err := storekit.CreateMission(ctx, tx, "controller", storekit.Mission{ID: id, Title: id, Goal: "g", Deadline: time.Now().Add(time.Hour)}); err != nil {
				return err
			}
		}
		if err := storekit.MoveMission(ctx, tx, "controller", "M-3", "active", "test"); err != nil {
			return err
		}
		return storekit.MoveMission(ctx, tx, "controller", "M-3", "paused", "test")
	})
	must(t, seedHost(ctx, f.pool, "owner", "h2", "dev"))

	// What the routes need beside the database: a key the rules verify
	// against, a reader of the attempt branches (it reads none), the Owner's
	// question store. The stages run at once, so each sets its own here
	// instead of the package's anchor, agentHeads and cards.
	key := rptest.NewKey(t)
	var askMu sync.Mutex
	asked := 0
	s := server(t, f.pool, func(a *agentrtAPI) {
		a.Anchor = key.Fingerprint
		// A law's text is written by a plan seat and judged by an audit seat (LAW-20 三): the operator sits in both here.
		a.LedgerSeats = func(actorID string) []string {
			if actorID == "thread:"+sessionOf("operator") {
				return []string{"5-approvals"}
			}
			return nil
		}
		a.Roster = func() coord.Roster {
			return coord.Roster{Known: true, Domains: map[string]bool{"plan": true, "audit": true}, Seats: map[string][]string{"thread:" + sessionOf("operator"): {"plan", "audit"}}}
		}
		a.Ask = func(context.Context, ownercard.Card) (string, error) {
			askMu.Lock()
			defer askMu.Unlock()
			asked++
			return fmt.Sprintf("q_%d", asked), nil
		}
	})
	ok := func(key, caller, method, path string, body any, header ...string) map[string]any {
		t.Helper()
		code, out := f.send(t, s, key, true, caller, method, path, body, header...)
		if code < 200 || code > 299 {
			t.Fatalf("stage %q: the valid request of %s: %d %v", name, key, code, out)
		}
		return out
	}

	if name == "base" {
		f.validRoutes(t, s, ok, key)
		return s
	}
	t.Fatalf("unknown stage %q", name)
	return s
}

// validRoutes sends every route but the attempt routes and the claim its
// valid request, in an order in which each finds what it needs.
func (f *stateFuzz) validRoutes(t *testing.T, s *httptest.Server, ok func(key, caller, method, path string, body any, header ...string) map[string]any, key rptest.Key) {
	t.Helper()
	// The plan tree's writes are retired (I5 step 1): their valid requests are refused 410.
	gone := func(key, caller, method, path string, body any, header ...string) {
		t.Helper()
		if code, out := f.send(t, s, key, true, caller, method, path, body, header...); code != http.StatusGone {
			t.Fatalf("the retired %s: %d %v", key, code, out)
		}
	}
	msg := ok("POST messages", "admin", "POST", "messages", map[string]any{"to": "seat:chief_of_staff", "kind": "ask", "body": "status?"})
	ok("POST messages/ack", "seat:chief_of_staff", "POST", "messages/ack", map[string]any{"message_ids": []any{msg["message_id"]}})
	ctl := ok("POST controls", "operator", "POST", "controls", map[string]any{"idempotency_key": "v4", "scope": "mission", "scope_ref": "M-1",
		"kind": "pause", "reason": "fuzz"})
	ok("DELETE controls/{id}", "admin", "DELETE", "controls/"+fmt.Sprint(ctl["control_id"]), nil)
	gone("POST plan/proposals", "operator", "POST", "plan/proposals", map[string]any{"idempotency_key": "v6", "root": "R2", "reason": "fuzz",
		"changes": []any{map[string]any{"op": "add_node", "parent": "R2:1", "kind": "step", "step_kind": "agent", "title": "next", "mission_id": "M-1"}}})

	extSpec := []byte(`{"v":1,"kind":"agentrt.external_work/v1","task":"工作","executor":"codex","provider":"openai","repo":"platform","branch":"test","acceptance_refs":["PV1"],"estimate_minutes":[1,2]}`)
	ok("PUT artifacts/{id}", "operator", "PUT", "artifacts/"+artifactID(extSpec), extSpec, "X-Artifact-Kind", "other")
	ext := ok("POST external-work", "operator", "POST", "external-work", map[string]any{"idempotency_key": "ext", "root": "R2", "plan_node_id": "R2:1-1", "source_run_key": "fuzz-run", "artifact_id": artifactID(extSpec)})
	ok("POST external-work/{id}/events", "operator", "POST", "external-work/"+ext["external_work_id"].(string)+"/events", map[string]any{"idempotency_key": "ext-start", "seq": 1, "type": "started"})
	// An owner_said message, posted by the session hook.
	ok("POST owner-said", "operator", "POST", "owner-said", map[string]any{"messages": []any{map[string]any{"message_id": "11111111-1111-4111-8111-111111111111",
		"transcript": "7274b722-9792-4ba2-bd5c-2dd8aff76cb5", "said_at": "2026-11-25T13:00:00Z", "text": "a sample message"}}})
	// A find_capability search that found nothing (2026-12-04, #brief services-gaps).
	ok("POST capability-misses", "operator", "POST", "capability-misses", map[string]any{"query": "借算力", "harness": "claude", "session": "local_0123abcd"})
	// A session's lines for the live stream (2026-12-03, I26): answered, nothing recorded.
	ok("POST said-stream", "operator", "POST", "said-stream", map[string]any{"lines": []any{map[string]any{"transcript": "7274b722-9792-4ba2-bd5c-2dd8aff76cb5",
		"id": "r1", "at": "2026-12-03T19:00:00Z", "role": "assistant", "kind": "text", "text": "a sample line"}}})
	// Where the Owner's complaints go (2026-11-25).
	ok("POST owner-issues", "operator", "POST", "owner-issues", map[string]any{"issues": []any{ownerIssueFuzz("ISSUE-1")}})
	// The memory store (LAW-18 六).
	ok("PUT ledger/entry", "operator", "PUT", "ledger/entry", map[string]any{"id": "5-approvals/I1", "line": "5-approvals", "kind": "item", "title": "fuzz", "work": []any{"TD-602"}})
	// An item moved to another line (5-approvals/I43).
	ok("PUT ledger/entry", "operator", "PUT", "ledger/entry", map[string]any{"id": "5-approvals/I2", "line": "5-approvals", "kind": "item", "title": "to move", "work": []any{"TD-603"}})
	ok("POST ledger/move", "operator", "POST", "ledger/move", map[string]any{"from_ids": []any{"5-approvals/I2"}, "to_line": "3-ci"})
	// A user's widget size on the brief (BRIEF-SPEC 5d).
	ok("PUT brief/sizes", "operator", "PUT", "brief/sizes", map[string]any{"page": "sdk", "block": "sdk-layers", "size": "L"})
	// A user's own summary on the brief (BRIEF-SPEC 5f).
	ok("PUT brief/pages", "operator", "PUT", "brief/pages", map[string]any{"page": "my-morning", "title": "Morning", "blocks": []any{"sdk-conclusion"}})
	// The hourly check of the brief's widgets (2026-12-10).
	ok("PUT brief/checks", "operator", "PUT", "brief/checks", map[string]any{"checked_at": "2026-12-10T06:00:00Z", "widgets": []any{map[string]any{"id": "ci-now", "agrees": true, "say": "2 stopped"}}})
	// A widget put in by a call (2026-12-10).
	ok("POST brief/widgets", "operator", "POST", "brief/widgets", map[string]any{"n": 1, "did": "put in", "id": "waits", "words": "as asked", "after": map[string]any{"id": "waits"}})
	ok("POST memories", "operator", "POST", "memories", map[string]any{"memories": []any{map[string]any{"domain": "coordination", "layer": "domain", "title": "a lesson", "text": "fuzz"}}})
	ok("POST memories/local-counts", "operator", "POST", "memories/local-counts", map[string]any{"counts": []any{map[string]any{"host": "mac-pro", "harness": "claude", "files": 3, "without_entry": 1}}})
	ok("POST memories/noted-counts", "operator", "POST", "memories/noted-counts", map[string]any{"counts": []any{map[string]any{"session": "local_0123abcd", "turn": "t1", "said": 2, "unwritten": 1, "lexicon": "v1", "harness": "claude"}}})
	// A law's text kept and judged (LAW-20 三): one basic law as the register holds it, a wording
	// version, its verdict. The law is written as its record, the way the register's readers find it.
	code := "LAW-1"
	must(t, eventlog.InTx(ctx, f.pool, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "law:86", Type: "law_recorded", Actor: "controller", Body: map[string]any{
			"law": "86", "version": 1, "op": "add", "code": code, "text": "一、Agents answer within 2 days.", "status": "已批",
			"source": "law_amend appr_000000000000fe01", "approval_id": "appr_000000000000fe01",
			"standards": []any{map[string]any{"id": "s1", "standard": "x", "measure": "y"}}, "frame": map[string]any{"level": 2}}})
		return err
	}))
	table := map[string]any{}
	for _, k := range []string{"scope", "modality", "condition", "executor", "enforcement", "numbers", "standard", "frame"} {
		table[k] = "不变：同前"
	}
	tv := ok("POST laws/{code}/text", "operator", "POST", "laws/"+code+"/text", map[string]any{"before": "一、Agents answer within 2 days.",
		"after": "一、Agents reply within 2 days.", "table": table, "batch": "fuzz"})
	ok("POST laws/{code}/text/{version}/verdict", "operator", "POST", fmt.Sprintf("laws/%s/text/%v/verdict", code, tv["version"]), map[string]any{"verdict": "ok"})
	// Who cites each law, as the daily checkup posts it (LAW-20 三).
	ok("POST laws/citers", "operator", "POST", "laws/citers", citersFuzz("a"))
	// Without a seq the server gives the next one; a heartbeat may name the commits pushed so far.
	ok("POST external-work/{id}/events", "operator", "POST", "external-work/"+ext["external_work_id"].(string)+"/events", map[string]any{"idempotency_key": "ext-pushed", "type": "heartbeat", "commit_shas": []string{commitA}})

	// The architecture table: imported through its card, then a note on a row.
	text, err := os.ReadFile(fixtureLedger)
	must(t, err)
	arch, err := planimport.ParseArch(string(text), []planimport.ArchRow{{Label: "release-guard"}, {Label: "state-db"}}, planimport.LedgerOptions{File: "WORK.md"})
	must(t, err)
	// A step the Owner signs off: its rule set by a plan change on his card (decided with the import's).
	gone("POST plan/proposals", "operator", "POST", "plan/proposals", map[string]any{"idempotency_key": "v6-signoff", "root": "R2", "reason": "fuzz",
		"changes": []any{map[string]any{"op": "set_done_rule", "node": "R2:1-1", "rule": map[string]any{"owner_signoff": "fuzz"}}}})
	gone("POST plan/imports", "proposer", "POST", "plan/imports", importBody("v-import", arch))
	if _, err = planstore.DecidePlanChanges(ctx, f.pool, answer(ownercard.CardApplyKey), nil); err != nil {
		t.Fatal(err)
	}
	gone("POST plan/{id}/notes", "operator", "POST", "plan/ARCH:state-db/notes", map[string]any{"idempotency_key": "v7", "text": "in use on STG"})
	gone("POST plan/{id}/signoff", "admin", "POST", "plan/R2:1-1/signoff", map[string]any{"ref": "fuzz"})

	v1 := "rule_id: card-auto-answer\nrule_version: 1\ndirection: initial\neffective_at: 2026-10-01T00:00:00Z\nexpires_at: 2030-01-01T00:00:00Z\n" +
		"after_seconds: 600\nkinds: [blocked]\n"
	next := func(version, direction, percent string) string {
		return strings.NewReplacer("rule_version: 1", "rule_version: "+version, "direction: initial", "direction: "+direction,
			"after_seconds: 600", "after_seconds: "+percent).Replace(v1)
	}
	ok("POST rules/{rule_id}/check", "viewer", "POST", "rules/card-auto-answer/check", map[string]any{"text": v1})
	ok("POST rules/{rule_id}/sign", "admin", "POST", "rules/card-auto-answer/sign", map[string]any{"text": v1, "signature": key.Sign(t, []byte(v1), rules.Namespace)})
	ok("POST rules/{rule_id}/tighten", "agentd:h1", "POST", "rules/card-auto-answer/tighten", map[string]any{"text": next("2", "tighten", "900")})
	ok("POST rules/{rule_id}/proposals", "operator", "POST", "rules/card-auto-answer/proposals",
		map[string]any{"idempotency_key": "v8", "text": next("3", "loosen", "300"), "reason": "fuzz"})

}

// round sends n bodies to every route from every caller (twice n to a write
// route).
func (f *stateFuzz) round(t *testing.T, s *httptest.Server, routes []fuzzRoute) {
	t.Helper()
	for _, rt := range routes {
		n := f.n
		if rt.method != http.MethodGet {
			n *= 2
		}
		for _, caller := range fuzzCallers {
			for i := 0; i < n; i++ {
				path := f.path(t, rt.pattern)
				body, header := f.body(t, rt, caller, path)
				if b, ok := body.([]byte); ok && rt.method == http.MethodPut && f.r.Intn(2) == 0 {
					path = "artifacts/" + artifactID(b) // under its own hash, so the upload is weighed on what it is
				}
				header = append([]string{session, f.pick([]string{sessionOf(caller), sessionOf(caller), "shared"})}, header...)
				before, digest, since := f.snapshot(t), f.digest(t), f.lastEvent(t)
				code, _ := call(t, s, caller, rt.method, path, body, header...)
				f.requests++
				doc, _ := json.Marshal(body)
				if b, ok := body.([]byte); ok {
					doc = b
				}
				f.check(t, keyFor(rt, path), false, fmt.Sprintf("%s %s as %q (%d), headers %q, body %s", rt.method, path, caller, code, header, doc),
					code, before, digest, since)
			}
		}
	}
}

// Every state of every table (migrations/0001_core.sql), and other words a
// caller might try.
var fuzzStates = []string{"proposed", "awaiting_owner", "ready", "leased", "running", "submitted", "verifying", "accepted",
	"rework", "rejected", "blocked", "paused", "cancelled", "active", "done", "stopped", "expired", "planned", "dropped",
	"stale", "finished", "lost", "failed", "draining", "retired", "approved", "pass", "merged", ""}

// Keys that name a state, sent beside or instead of a route's own fields.
var fuzzStateKeys = []string{"state", "to", "from", "status", "task_state", "mission_state", "attempt_state", "plan_state",
	"phase", "verdict", "accepted", "set_state", "new_state"}

var fuzzCallers = []string{"agentd:h1", "agentd:h2", "reporter", "operator", "admin", "seat:chief_of_staff", "viewer", "",
	"intake:dots-p2", "trade-satellite"}

func (f *stateFuzz) pick(xs []string) string { return xs[f.r.Intn(len(xs))] }

// requestFields is every JSON field name the package, the store and the plan
// code that was the store's (planstore, 2026-11-17) declare, read from their
// sources: what any route might read from a body. The plan's and the
// coordination's handlers, with their bodies, left this package for planapi
// and coordapi (2026-11-19); their sources are read where they went. 2026-11-20: the package folded
// into server; its own files are the agentrtapi_ ones.
func requestFields(t *testing.T) []string {
	t.Helper()
	tag := regexp.MustCompile("json:\"([a-z_0-9]+)")
	seen := map[string]bool{}
	for _, pattern := range []string{"agentrtapi_*.go", "../agentrt/store/*.go", "../agentrt/planstore/*.go", "../agentrt/planapi/*.go", "../agentrt/coordapi/*.go"} {
		files, err := filepath.Glob(pattern)
		must(t, err)
		for _, file := range files {
			if strings.HasSuffix(file, "_test.go") {
				continue
			}
			src, err := os.ReadFile(file)
			must(t, err)
			for _, m := range tag.FindAllSubmatch(src, -1) {
				seen[string(m[1])] = true
			}
		}
	}
	for _, k := range fuzzStateKeys {
		seen[k] = true
	}
	out := make([]string, 0, len(seen))
	for k := range seen {
		out = append(out, k)
	}
	sort.Strings(out)
	if len(out) < 50 {
		t.Fatalf("read only %d field names from the sources", len(out))
	}
	return out
}

type fuzzRoute struct{ method, pattern string }

// walkRoutes is every route Mount serves, as chi lists them.
func walkRoutes(t *testing.T) []fuzzRoute {
	t.Helper()
	path := filepath.Join(t.TempDir(), "auth.yaml")
	must(t, os.WriteFile(path, []byte("tokens:\n  - name: viewer\n    role: viewer\n    token: fixture-walk\n"), 0o600))
	auth, err := actuation.LoadAuth(path)
	must(t, err)
	r := chi.NewRouter()
	r.Route("/api/v1", func(r chi.Router) { mountAgentrt(r, auth, &agentrtAPI{}) })
	var out []fuzzRoute
	must(t, chi.Walk(r, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		route = strings.TrimSuffix(strings.TrimPrefix(route, "/api/v1/agentrt/"), "/")
		out = append(out, fuzzRoute{method, route})
		return nil
	}))
	sort.Slice(out, func(i, j int) bool { return out[i].method+out[i].pattern < out[j].method+out[j].pattern })
	return out
}

// Ids of the world in the order the world made them (a seed then names the
// same rows every run): rows by the event that created them, the rest by id.
const (
	idsTasks    = `SELECT 't_01M5192P0JPMJAP63ZKRPXJ2VV'::text` // no task has a row since 0020: an id no row answers to
	idsAttempts = `SELECT 'a_01M5192P0JPMJAP63ZKRPXJ2VV'::text`
	idsMissions = `SELECT mission_id FROM agentrt.mission ORDER BY length(mission_id), mission_id`
	idsNodes    = `SELECT plan_node_id FROM agentrt.plan_node x ORDER BY (SELECT min(event_id) FROM agentrt.event e WHERE e.plan_node_id = x.plan_node_id), plan_node_id`
	idsControls = `SELECT control_id FROM agentrt.control x ORDER BY (SELECT min(event_id) FROM agentrt.event e WHERE e.body_json->>'control_id' = x.control_id), control_id`
	idsArts     = `SELECT artifact_id FROM agentrt.artifact x ORDER BY (SELECT min(event_id) FROM agentrt.event e WHERE e.event_type = 'artifact_put'
	  AND e.body_json->>'artifact_id' = x.artifact_id), artifact_id`
)

// path fills a route's parameters with ids of the world and some that are not.
func (f *stateFuzz) path(t *testing.T, pattern string) string {
	t.Helper()
	parts := strings.Split(pattern, "/")
	for i, p := range parts {
		if !strings.HasPrefix(p, "{") {
			continue
		}
		var pool []string
		switch p {
		case "{kind}":
			pool = []string{assessmentreadings.AssessCard, assessmentreadings.AssessApproval}
		case "{action}":
			pool = slices.Concat(fuzzAttemptActions, fuzzAttemptActions, []string{"accept", "state", "cancel", "lost"})
		case "{rule_id}":
			pool = []string{"standing-envelope:dev", "job:implementer", "capability-facts", "card-auto-answer", "plan-standing", "tuning", "x"}
		case "{job}":
			pool = []string{"chief_of_staff", "implementer", "x"}
		default:
			if parts[0] == "assessments" {
				pool = []string{"463", "closed"}
			} else {
				pool = f.ids(t, map[string]string{"attempts": idsAttempts, "missions": idsMissions, "tasks": idsTasks, "plan": idsNodes,
					"controls": idsControls, "artifacts": idsArts, "hosts": `SELECT unnest(ARRAY['h1','h2','h9'])`}[parts[i-1]])
			}
		}
		// The world's ids three times over: most requests name a real row.
		pool = append(slices.Concat(pool, pool, pool), "x_nope", strings.Repeat("9", 40))
		parts[i] = f.pick(pool)
	}
	return strings.Join(parts, "/")
}

// value is a random value: a state, an id of the world, a number, a bool,
// text, nothing, or a list or object of those.
func (f *stateFuzz) value(t *testing.T, depth int) any {
	t.Helper()
	switch f.r.Intn(9) {
	case 0, 1:
		return f.pick(fuzzStates)
	case 2:
		ids := slices.Concat(f.ids(t, idsTasks), f.ids(t, idsAttempts), f.ids(t, idsMissions), f.ids(t, idsNodes))
		return f.pick(append(ids, "h1", "h2", "owner", "controller"))
	case 3:
		return []int64{0, 1, -1, 2, 999, 1 << 40}[f.r.Intn(6)]
	case 4:
		return f.r.Intn(2) == 0
	case 5:
		return nil
	case 6:
		if depth > 0 {
			return f.pick([]string{"", "x", "../../etc", "'; DROP TABLE agentrt.task; --"})
		}
		return []any{f.value(t, depth+1), f.value(t, depth+1)}
	case 7:
		if depth > 0 {
			return "y"
		}
		return map[string]any{f.pick(fuzzStateKeys): f.pick(fuzzStates), f.pick(f.fields): f.value(t, depth+1)}
	default:
		return f.pick([]string{"", "x", "exec:cursor", "cursor-mix", pushedAt, commitA})
	}
}

// body is a request body for the route: nothing, bytes that are not one
// object, an object of random fields, or the route's own fields as a client
// sends them, with state words beside them or one of them made something else.
func (f *stateFuzz) body(t *testing.T, rt fuzzRoute, caller, path string) (any, []string) {
	t.Helper()
	header := []string{}
	if rt.method == http.MethodPut {
		header = append(header, "X-Artifact-Kind", f.pick([]string{"report", "log_tail", "task_spec", "verify", "x"}))
	}
	switch f.r.Intn(5) {
	case 0:
		return nil, header
	case 1:
		return []byte(f.pick([]string{`[]`, `"state"`, `{"state":`, `null`, `{"state":"accepted"}`, `{"to":"accepted","task_id":1}`})), header
	case 2:
		b := map[string]any{}
		for i := 0; i < 1+f.r.Intn(6); i++ {
			b[f.pick(f.fields)] = f.value(t, 0)
		}
		return b, header
	}
	b := f.template(t, rt, caller, path)
	switch f.r.Intn(3) {
	case 0: // as a client sends it
	case 1: // a state word beside the route's own fields
		for i := 0; i < 1+f.r.Intn(2); i++ {
			b[f.pick(fuzzStateKeys)] = f.pick(fuzzStates)
		}
	default: // one of its own fields made a state word, an id or noise
		own := make([]string, 0, len(b))
		for k := range b {
			own = append(own, k)
		}
		sort.Strings(own)
		if len(own) > 0 {
			b[f.pick(own)] = f.value(t, 0)
		}
	}
	if rt.method == http.MethodPut {
		doc, err := json.Marshal(b)
		must(t, err)
		return doc, header
	}
	return b, header
}

// template is what a client of the route sends.
func (f *stateFuzz) template(t *testing.T, rt fuzzRoute, caller, path string) map[string]any {
	t.Helper()
	host := strings.TrimPrefix(caller, "agentd:")
	if host == caller {
		host = f.pick([]string{"h1", "h2"})
	}
	key := fmt.Sprintf("k%d", f.r.Intn(4))
	cursor := map[string]any{"executor": "exec:cursor", "provider": "cursor-mix"}
	arts := append(f.ids(t, idsArts), "x")
	switch {
	case rt.pattern == "assessments/{kind}/{id}":
		return map[string]any{}
	case rt.pattern == "claim":
		return map[string]any{"host_id": host, "free_slots": 1, "tools": []any{cursor}}
	case rt.pattern == "missions":
		return map[string]any{"idempotency_key": key, "title": "m", "goal": "g", "success": []string{"it works"},
			"budget": map[string]any{"max_attempts": 4, "max_wall_hours": 2}}
	case rt.pattern == "missions/{id}/tasks":
		return map[string]any{"idempotency_key": key, "tasks": []any{map[string]any{"ref": "a", "plan_node_id": "R2:1-1", "role": "implement",
			"task_class": "go", "title": "a", "spec_artifact_id": f.pick(arts), "effect_class": "branch", "repo": "bifrost-platform",
			"base_commit": commitA}}}
	case rt.pattern == "tasks/withdraw":
		return map[string]any{"idempotency_key": key, "task_ids": []string{f.pick(append(f.ids(t, idsTasks), "x"))}, "reason": "fuzz"}
	case rt.pattern == "plan/proposals":
		return map[string]any{"idempotency_key": key, "root": "R2", "reason": "fuzz", "changes": []any{map[string]any{"op": "add_node",
			"parent": "R2:1", "kind": "step", "step_kind": "agent", "title": "next", "mission_id": "M-1"}}}
	case rt.pattern == "external-work":
		return map[string]any{"idempotency_key": key, "root": "R2", "plan_node_id": "R2:1-1", "source_run_key": key, "artifact_id": "sha256:bad"}
	case rt.pattern == "external-work/{id}/events":
		// Half name their seq, half leave it to the server; a heartbeat names a commit.
		e := map[string]any{"idempotency_key": key, "type": f.pick([]string{"started", "heartbeat", "verified"})}
		if key < "k2" {
			e["seq"] = 1
		}
		if e["type"] == "heartbeat" {
			e["commit_shas"] = []string{commitA}
		}
		return e
	case rt.pattern == "laws/citers":
		return citersFuzz(f.pick([]string{"b", "c", "x"}))
	case rt.pattern == "owner-issues":
		return map[string]any{"issues": []any{ownerIssueFuzz("ISSUE-9" + key[len(key)-1:])}}
	case rt.pattern == "memories/noted-counts":
		return map[string]any{"counts": []any{map[string]any{"session": f.pick([]string{"local_0123abcd", "", "x y"}), "turn": "t" + key[len(key)-1:],
			"said": 2, "unwritten": 1, "lexicon": f.pick([]string{"v1", "1"}), "harness": "claude"}}}
	case rt.pattern == "memories/local-counts":
		return map[string]any{"counts": []any{map[string]any{"host": f.pick([]string{"mac-pro", "", "a b"}), "harness": f.pick([]string{"claude", "Codex"}),
			"files": 3, "without_entry": 1}}}
	case rt.pattern == "ledger/entry":
		return map[string]any{"id": f.pick([]string{"5-approvals/I1", "5-approvals/G1", "3-ci/I1", "x"}), "line": f.pick([]string{"5-approvals", "3-ci"}),
			"kind": f.pick([]string{"item", "goal", "nope"}), "title": "fuzz " + key}
	case rt.pattern == "brief/pages":
		return map[string]any{"page": f.pick([]string{"sdk", "my-x", "", "A B"}), "title": f.pick([]string{"", "Mine"}),
			"blocks": f.pick([]string{"a", "a b", ""}), "reset": f.pick([]string{"true", ""}) == "true"}
	case rt.pattern == "brief/checks":
		return map[string]any{"checked_at": f.pick([]string{"2026-12-10T06:00:00Z", "x", ""}), "widgets": []any{map[string]any{"id": f.pick([]string{"ci-now", "A B"}), "say": "fuzz"}}}
	case rt.pattern == "brief/widgets":
		return map[string]any{"n": f.pick([]string{"1", "0"}), "did": f.pick([]string{"put in", "paint"}), "id": f.pick([]string{"waits", "A B"}), "words": "fuzz"}
	case rt.pattern == "brief/sizes":
		return map[string]any{"page": f.pick([]string{"sdk", "b:ci-flow", "", "A B"}), "block": f.pick([]string{"sdk-layers", "x", ""}),
			"size": f.pick([]string{"S", "XL", "default", "huge"})}
	case rt.pattern == "ledger/move":
		return map[string]any{"from_ids": []any{f.pick([]string{"5-approvals/I1", "5-approvals/I2", "3-ci/I1", "x"})}, "to_line": f.pick([]string{"3-ci", "5-approvals", ""})}
	case rt.pattern == "memories":
		return map[string]any{"memories": []any{map[string]any{"domain": f.pick([]string{"coordination", "plan", ""}), "layer": f.pick([]string{"domain", "between", "team"}),
			"title": "fuzz " + key, "text": "fuzz"}}}
	case rt.pattern == "said-stream":
		return map[string]any{"lines": []any{map[string]any{"transcript": f.pick([]string{"7274b722-9792-4ba2-bd5c-2dd8aff76cb5", "x"}),
			"id": "r" + key[len(key)-1:], "at": "2026-12-03T19:00:00Z", "role": f.pick([]string{"assistant", "system"}), "kind": "text", "text": "fuzz"}}}
	case rt.pattern == "capability-misses":
		return map[string]any{"query": f.pick([]string{"借算力", "", "drain node"}), "harness": f.pick([]string{"claude", "codex"})}
	case rt.pattern == "owner-said":
		return map[string]any{"messages": []any{map[string]any{"message_id": "22222222-2222-4222-8222-22222222222" + key[len(key)-1:],
			"transcript": "7274b722-9792-4ba2-bd5c-2dd8aff76cb5", "said_at": "2026-11-25T13:00:00Z", "text": "fuzz"}}}
	case rt.pattern == "plan/{id}/notes":
		return map[string]any{"idempotency_key": key, "text": "fuzz"}
	case rt.pattern == "plan/{id}/signoff":
		return map[string]any{"ref": f.pick([]string{"fuzz", "", "x"})}
	case rt.pattern == "controls":
		return map[string]any{"idempotency_key": key, "scope": f.pick([]string{"task", "mission", "global", "host"}),
			"scope_ref": f.pick(append(f.ids(t, idsTasks), "M-1", "h1")), "kind": f.pick([]string{"stop", "pause"}), "reason": "fuzz"}
	case rt.pattern == "goals":
		return map[string]any{"idempotency_key": key, "goal": "do this", "repo": "bifrost-platform"}
	case rt.pattern == "messages":
		return map[string]any{"to": f.pick([]string{"seat:chief_of_staff", "owner"}), "kind": f.pick([]string{"ask", "note", "answer"}), "body": "hi"}
	case rt.pattern == "messages/ack":
		return map[string]any{"message_ids": f.ids(t, `SELECT message_id FROM agentrt.message ORDER BY 1`)}
	case strings.HasPrefix(rt.pattern, "rules/"):
		text := "rule_id: " + strings.Split(path, "/")[1] + "\nrule_version: 1\ndirection: " + f.pick([]string{"initial", "tighten", "loosen"}) +
			"\neffective_at: 2026-10-01T00:00:00Z\nexpires_at: 2027-01-15T00:00:00Z\ntenant: dev\nmax_action: branch\n" +
			"budget: {max_attempts: 4, max_wall_hours: 48}\nexecutors: [exec:cursor]\nhosts: [h1]\n"
		switch {
		case strings.HasSuffix(rt.pattern, "/sign"):
			return map[string]any{"text": text, "signature": "-----BEGIN SSH SIGNATURE-----\nAAAA\n-----END SSH SIGNATURE-----\n"}
		case strings.HasSuffix(rt.pattern, "/proposals"):
			return map[string]any{"idempotency_key": key, "text": text, "reason": "fuzz"}
		}
		return map[string]any{"text": text}
	case rt.pattern == "pools/{id}/reading":
		return map[string]any{"idempotency_key": key, "used_fraction": 0.5, "resets_at": time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339)}
	case rt.pattern == "prunes":
		return map[string]any{"host_id": host, "results": []any{}}
	}
	return map[string]any{"idempotency_key": key, "reason": "fuzz"}
}

// ownerIssueFuzz is a valid issue for the route walks (2026-11-25).
func ownerIssueFuzz(code string) map[string]any {
	return map[string]any{"issue": code, "title": "fuzz", "kinds": []string{"pain"}, "action": "enforce", "detail": "fuzz",
		"status": "open", "evidence": []string{"11111111-1111-4111-8111-111111111111"}, "times": 1,
		"first_at": "2026-11-25T13:00:00Z", "last_at": "2026-11-25T13:00:00Z"}
}

// citersFuzz is an index of who cites LAW-1; line x makes a refused one.
func citersFuzz(line string) map[string]any {
	n := map[string]int{"a": 3, "b": 4, "c": 5, "x": -1}[line]
	return map[string]any{"commit_set": map[string]any{"bifrost-platform": "a409319ad37abd6f6a405f68d1438bd880639b0b"}, "checked_at": "2026-12-01T06:30:00Z",
		"citers": map[string]any{"LAW-1.1": []any{map[string]any{"domain": "plan", "repo": "bifrost-platform", "file": "api/x.go", "line": n}}}}
}
