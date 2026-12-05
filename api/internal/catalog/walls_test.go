package catalog

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

// 2026-11-26, the legislation line: walls were found by agents sent to look
// and drifted after; the scan finds the enforcement points by structure and
// the declaration beside each. One point of each kind: anchored, orphan,
// stale (its law not in force), dup and broken; a policy counted from its
// declaration. The controls: a file outside the index's roots is not read,
// and an unchanged commit is not read again.
func TestWallsAreFoundByStructureAndJudgedByTheirDeclaration(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{
		{Class: "wall", Sources: []string{"infra:scripts/", "infra:k8s/cicd/", "plat:api/"}, Check: CheckScanned},
		{Class: "policy", Sources: []string{"plat:api/"}, Check: CheckRegistry},
	}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra", "plat"})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"scripts/agent-guard/preflight.js": "// wall: preflight.shared law: LAW-5 二 guards: x revoke: y\n" +
			"if (sw) return { deny: true, kind: 'shared-worktree', reason: sw }\n" +
			"if (pm) return { deny: true, kind: 'push-main', reason: pm }\n",
		"scripts/agent-guard/other.js":     "// wall: preflight.push-main dup-of: preflight.nowhere\n",
		"k8s/cicd/task.yaml":               "spec:\n  steps:\n    # wall: tekton.freeze law: LAW-99 一\n    - name: freeze-check\n      image: x\n    - name: build\n",
		"api/internal/codeguard/x_test.go": "// wall: codeguard.walls dup-of: preflight.shared\nfunc TestWalls(t *testing.T) {}\n// wall: codeguard.more dup-of: preflight.nowhere\nfunc TestMore(t *testing.T) {}\n",
		"api/internal/actions/catalog.go":  "\t{\n\t\tID: \"scale_deployment\", Tier: TierC,\n\t},\n\t{\n\t\tID: \"read_thing\", Tier: TierB,\n",
		"api/internal/lights/light.go":     "// policy: lights.bad-at-half law: LAW-8 二\nconst bad = 0.5\n",
		"docs/preflight.js":                "if (x) return { deny: true, kind: 'outside', reason: x }\n",
	}
	tree := func(repo string) Tree {
		var list []string
		for f := range files {
			if strings.HasPrefix(f, "api/") == (repo == "plat") {
				list = append(list, f)
			}
		}
		return Tree{Commit: "c-" + repo, Files: list, Read: func(p string) ([]byte, bool, error) { return []byte(files[p]), true, nil }}
	}
	now := time.Date(2026, 11, 26, 0, 0, 0, 0, time.UTC)
	s.keepWalls("infra", tree("infra"), now)
	s.keepWalls("plat", tree("plat"), now)
	w, p := s.walls(map[string]bool{"LAW-5": true, "LAW-8": true})
	if !w.Measured || !w.LawsRead {
		t.Fatalf("%+v", w)
	}
	// preflight: shared (anchored), push-main (orphan: the dup elsewhere is not beside it);
	// tekton freeze-check (stale: LAW-99); codeguard TestWalls (dup), TestMore (broken);
	// action scale_deployment (orphan); other.js's declaration no point took
	// is a declared wall of its own (rule 16), broken: its dup-of names nothing.
	want := WallCounts{Total: 7, Anchored: 1, Orphan: 2, Stale: 1, Dup: 1, Broken: 2}
	if w.WallCounts != want {
		t.Errorf("walls %+v, want %+v; orphans %v", w.WallCounts, want, w.Orphans)
	}
	if len(w.ByKind) != 5 || w.ByKind["declared"].Broken != 1 || w.ByKind["preflight"].Total != 2 || w.ByKind["action"].Orphan != 1 {
		t.Errorf("by kind %+v", w.ByKind)
	}
	if p.Total != 1 || p.Anchored != 1 {
		t.Errorf("policies %+v", p.WallCounts)
	}
	{
		w2, _ := s.walls(nil)
		if w2.LawsRead || w2.Stale != 0 || w2.Anchored != 2 || len(w2.BrokenList) != 2 {
			t.Errorf("laws unread: no stale by law %+v", w2.WallCounts)
		}
	}
	files["scripts/agent-guard/preflight.js"] = "if (pm) return { deny: true, kind: 'push-main', reason: pm }\n"
	s.keepWalls("infra", tree("infra"), now)
	if w3, _ := s.walls(map[string]bool{"LAW-5": true}); w3.Total != 7 {
		t.Errorf("an unchanged commit is not read again: %+v", w3.WallCounts)
	}
	old, _ := json.Marshal(keptWalls{Rule: WallsRule - 1, Repo: "infra", Commit: "c-infra", Points: []WallPoint{}, Decls: []WallDecl{}})
	_ = s.kept().Write(keptWallsPrefix+"infra", old)
	s.keepWalls("infra", tree("infra"), now)
	if w4, _ := s.walls(map[string]bool{"LAW-5": true}); w4.Total != 6 {
		t.Errorf("a reading of another rule is read again on the same commit: %+v", w4.WallCounts)
	}
}

// STG 11-26 02:16Z: before any line declared itself the scan counted 38
// policies and dozens of walls from prose and old references. A declaration
// opens a comment line and its id has a dot. The control: the real form on
// a comment line is read.
func TestProseIsNotADeclaration(t *testing.T) {
	lines := []string{
		`// policy: delivery runs only on the platform's own images`,
		`// round-3 list, wall: 106 (scale_deployment)`,
		`msg := "policy: allowRepos must name a repository"`,
		`x := 1 // see wall: preflight.shared for why`,
		`  # wall: tekton.freeze law: LAW-9 三 guards: a run during a freeze revoke: never`,
	}
	got := declsIn("f", lines)
	if len(got) != 1 || got[0].ID != "tekton.freeze" || got[0].Law != "LAW-9" || got[0].Line != 5 {
		t.Fatalf("%+v", got)
	}
}

// 2026-11-30, Foundation: of codeguard's 36 "walls", 4 were "func Test" text
// inside backquoted strings and 17 positive controls or a report-only check.
// Text in a raw string is not a test; a codeguard test whose comment calls it
// the positive control, or one marked "control-of:" or "not-a-wall:", is
// listed apart and not counted. The control: a real wall beside them stays.
func TestControlsAndStringTextAreNotWalls(t *testing.T) {
	src := strings.Join([]string{
		"// wall: codeguard.real law: LAW-10 三 guards: x revoke: y",
		"func TestReal(t *testing.T) {",
		"	files := `",
		"func TestInAString(t *testing.T) {}",
		"`",
		"}",
		"",
		"// TestRealSees is the positive control of the wall above.",
		"func TestRealSees(t *testing.T) {}",
		"",
		"// control-of: codeguard.real",
		"func TestOther(t *testing.T) {}",
		"",
		"// not-a-wall: reports only (ruling 2026-11-25)",
		"func TestReportOnly(t *testing.T) {}",
	}, "\n")
	pts := pointsIn("api/internal/codeguard/x_test.go", []byte(src), strings.Split(src, "\n"))
	got := map[string]string{}
	for _, p := range pts {
		got[p.Name] = p.Decl + "|" + p.Excluded
	}
	want := map[string]string{"TestReal": "codeguard.real|", "TestRealSees": "|control", "TestOther": "|control", "TestReportOnly": "|not-a-wall"}
	if len(got) != len(want) {
		t.Fatalf("%v", got)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s: %q, want %q", k, got[k], v)
		}
	}
}

// 2026-11-30, ruling #804 five 2 (approvals; the unit set by the legislation
// line): one tier of one action is one wall: the namespaces of a policy
// section at a tier are one, the returns of a classify function at a tier
// are one. Each wall carries
// its owner: the file's domain unless the declaration says owner:. The
// control: a B namespace and a tierOf helper's returns are not walls.
func TestScopedActionTiersAreWallsEach(t *testing.T) {
	policy := strings.Join([]string{
		"apply:",
		"  namespaces:",
		"    bifrost-stg: B",
		"    # wall: action.apply.monitoring law: LAW-6 二 owner: approvals",
		"    monitoring: C",
		"    data: C",
		"jobs:",
		"  namespaces:",
		"    data: X",
	}, "\n")
	pts := pointsIn("config/actuation-policy.yaml", []byte(policy), strings.Split(policy, "\n"))
	var names []string
	for _, p := range pts {
		names = append(names, p.Name+"="+p.Decl)
	}
	if strings.Join(names, "|") != "apply (C: monitoring, data)=action.apply.monitoring|jobs (X: data)=" {
		t.Errorf("%v", names)
	}
	code := strings.Join([]string{
		"func tierOf(s string) Tier {",
		"	return TierC",
		"}",
		"func classifyJob(_ context.Context, p map[string]any) Tier {",
		"	if prod {",
		"		return TierC",
		"	}",
		"	return TierB",
		"}",
	}, "\n")
	cp := pointsIn("api/internal/actions/actuation.go", []byte(code), strings.Split(code, "\n"))
	if len(cp) != 1 || cp[0].Name != "classifyJob (C)" {
		t.Errorf("%+v", cp)
	}
	if c := pointsIn("k8s/cicd/tekton/apply-manifest/actuation-policy.yaml", []byte(policy), strings.Split(policy, "\n")); len(c) != 0 {
		t.Errorf("a mirror of the policy is not read: %+v", c)
	}
	cat := "\t\tID: LawAmendAction, Tier: TierD,\n\t\tID: \"drain_node\", Tier: TierD,\n"
	if c := pointsIn("api/internal/actions/catalog.go", []byte(cat), strings.Split(cat, "\n")); len(c) != 2 || c[0].Name != "LawAmendAction (D)" {
		t.Errorf("an action named by a constant: %+v", c)
	}
	if d := declsIn("f", []string{"# wall: action.apply.monitoring law: LAW-6 二 owner: approvals"}); len(d) != 1 || d[0].Owner != "approvals" {
		t.Errorf("owner %+v", d)
	}
}

// 2026-11-30, ruling #806 (LAW-17 three): each wall's guards, revoke and last
// review are read; a wall is complete with law, guards, revoke and owner; its
// review is overdue past 92 days, or when a wall seen 30 days ago has none.
// The control: a wall reviewed last month and a wall first seen today are
// not overdue.
func TestWallsCarryTheirReviewAndCompleteness(t *testing.T) {
	now := time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"plat:api/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"plat"})
	_ = s.kept().Write(keptRepos, repos)
	src := strings.Join([]string{
		"// wall: codeguard.full law: LAW-10 三 guards: a domain importing another's internals revoke: when each domain is a module reviewed: 2026-11-01 owner: foundation",
		"func TestFull(t *testing.T) {}",
		"// wall: codeguard.old law: LAW-10 三 guards: x revoke: y reviewed: 2026-08-01 owner: foundation",
		"func TestOld(t *testing.T) {}",
		"// wall: codeguard.bare law: LAW-10 三",
		"func TestBare(t *testing.T) {}",
	}, "\n")
	files := map[string]string{"api/internal/codeguard/x_test.go": src}
	s.keepWalls("plat", Tree{Commit: "c", Files: []string{"api/internal/codeguard/x_test.go"}, Read: func(p string) ([]byte, bool, error) { return []byte(files[p]), true, nil }}, now)
	w, _ := s.walls(map[string]bool{"LAW-10": true})
	if w.Primary != 3 || w.Complete != 2 || w.Overdue != 1 {
		t.Fatalf("primary %d complete %d overdue %d %v", w.Primary, w.Complete, w.Overdue, w.OverdueList)
	}
	by := map[string]WallRow{}
	for _, r := range w.List {
		by[r.ID] = r
	}
	if f := by["codeguard.full"]; f.Guards != "a domain importing another's internals" || f.Revoke != "when each domain is a module" || f.Reviewed != "2026-11-01" || !f.Complete || f.Overdue {
		t.Errorf("full %+v", f)
	}
	if by["codeguard.bare"].Overdue || by["codeguard.bare"].FirstSeen != "2026-11-30" {
		t.Errorf("a wall first seen today is not overdue: %+v", by["codeguard.bare"])
	}
	now = now.Add(31 * 24 * time.Hour)
	if w2, _ := s.walls(map[string]bool{"LAW-10": true}); w2.Overdue != 2 {
		t.Errorf("a wall seen 31 days ago with no review is overdue: %v", w2.OverdueList)
	}
}

// 2026-11-30, the legislation line on LAW-1 five 1 (every check that refuses
// an action, a merge or a release is a wall): ratchets, baselines, git hooks,
// Claude hooks, workflows and admission policies are read from git; a hook,
// workflow or Claude hook declares itself in its first lines. The controls:
// a hook helper and a test of a Claude hook are not walls; a NetworkPolicy is
// not an admission policy (from rule 16 it is a wall of its own kind).
func TestTheOtherKindsOfWallAreReadFromGit(t *testing.T) {
	cases := map[string]string{
		"agent-config/RATCHETS.md":                       "# x\n## 现有防线\n\n| 防线 | 位置 |\n|---|---|\n| 平台动作不建成执行卡 wall: ratchet.covered law: LAW-6 二 | x |\n| 写死的事实只许减 | y |\n## 其他\n| not | a ratchet |\n",
		"agent-config/scripts/code-health/baselines.env": "# rule\nDUP_BASELINE=12\n\n# wall: baseline.facts law: LAW-8 二\nFACTS_BASELINE=3\n",
		"agent-config/scripts/git-hooks/pre-commit":      "#!/bin/sh\n# wall: hook.pre-commit law: LAW-10 三\nexit 0\n",
		"agent-config/scripts/git-hooks/install.sh":      "#!/bin/sh\n",
		".husky/_/husky.sh":                              "x\n",
		"agent-config/claude/hooks/on-session-stop.js":   "// stop hook\n",
		"agent-config/claude/hooks/test_seat_card.py":    "x\n",
		".gitea/workflows/ci.yml":                        "on: push\n",
		"k8s/release-freeze/admission.yaml":              "apiVersion: admissionregistration.k8s.io/v1\nkind: ValidatingAdmissionPolicy\nmetadata:\n  name: release-freeze\n---\nkind: NetworkPolicy\nmetadata:\n  name: deny\n",
	}
	got := map[string]string{}
	for f, src := range cases {
		lines := strings.Split(src, "\n")
		if !wallFile(f) {
			continue
		}
		for _, p := range pointsIn(f, []byte(src), lines) {
			got[p.Kind+" "+p.Name] = p.Decl
		}
	}
	want := map[string]string{
		"ratchet 平台动作不建成执行卡 wall: ratchet.covered law: LAW-6 二": "ratchet.covered",
		"ratchet 写死的事实只许减":                                      "",
		"baseline DUP_BASELINE":                                 "",
		"baseline FACTS_BASELINE":                               "baseline.facts",
		"git-hook agent-config/scripts/git-hooks/pre-commit":    "hook.pre-commit",
		"claude-hook on-session-stop.js":                        "",
		"workflow .gitea/workflows/ci.yml":                      "",
		"admission ValidatingAdmissionPolicy/release-freeze":    "",
		"network-policy NetworkPolicy/deny":                     "",
	}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for k, v := range want {
		if d, ok := got[k]; !ok || d != v {
			t.Errorf("%s: %q (present %v), want %q", k, d, ok, v)
		}
	}
}

// 2026-11-30, the legislation line's RULE: a RATCHETS.md row is a
// registration of a defence, not a wall; linked by dup-of to the wall that
// implements it. A row with no link, or a link to nothing, is a debt listed
// apart. The control: a linked row is not in that list, and no row counts
// as a wall.
func TestRatchetRowsAreRegistrationsLinkedToTheirWall(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:agent-config/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"agent-config/RATCHETS.md":                  "## 现有防线\n| 防线 | 位置 |\n|---|---|\n| linked wall: ratchet.a dup-of: hook.pre-commit | x |\n| dangling wall: ratchet.b dup-of: nothing.here | y |\n| bare | z |\n",
		"agent-config/scripts/git-hooks/pre-commit": "#!/bin/sh\n# wall: hook.pre-commit law: LAW-10 三\n",
	}
	var list []string
	for f := range files {
		list = append(list, f)
	}
	s.keepWalls("infra", Tree{Commit: "c", Files: list, Read: func(p string) ([]byte, bool, error) { return []byte(files[p]), true, nil }}, time.Time{})
	w, _ := s.walls(map[string]bool{"LAW-10": true})
	if w.Total != 1 || w.Anchored != 1 || w.Registered != 3 || len(w.RegisteredUnlinked) != 2 {
		t.Fatalf("total %d anchored %d registered %d unlinked %v", w.Total, w.Anchored, w.Registered, w.RegisteredUnlinked)
	}
	for _, u := range w.RegisteredUnlinked {
		if strings.Contains(u, "linked wall") && !strings.Contains(u, "dangling") {
			t.Errorf("a linked row is listed: %s", u)
		}
	}
}

// 2026-11-30, ruling #809: a registration carries the domain of the path its
// row names, however the row writes the repository; a repository the map
// claims for payload is out of the review (#809), not counted as unread. The control: a bare path stays in the
// row's own repository.
func TestRegistrationsNameTheirRepositoryAndPayloadIsOutOfScope(t *testing.T) {
	repos := []string{"bifrost-platform", "bifrost-trade-infra", "bifrost-research"}
	cases := map[string]string{
		" platform `api/internal/actions/covered.go`（`CoveredBy`）":  "bifrost-platform:api/internal/actions/covered.go",
		" infra `scripts/landing/test_x.py::test_y`":                "bifrost-trade-infra:scripts/landing/test_x.py",
		" `bifrost-trade-infra/k8s/monitoring/rules.yaml`":          "bifrost-trade-infra:k8s/monitoring/rules.yaml",
		" Research `tests/orchestration/test_daemon_manifest.py` x": "bifrost-research:tests/orchestration/test_daemon_manifest.py",
		" `agent-config/scripts/agent-guard/preflight.js` 第 3 节":    "bifrost-trade-infra:agent-config/scripts/agent-guard/preflight.js",
		" no path here": ":",
	}
	for cell, want := range cases {
		r, p := rowTarget(cell, "bifrost-trade-infra", repos)
		if r+":"+p != want {
			t.Errorf("%q: %s:%s, want %s", cell, r, p, want)
		}
	}
	s := &Scanner{Kept: memKept{}}
	rb, _ := json.Marshal(repos)
	_ = s.kept().Write(keptRepos, rb)
	_ = s.kept().Write(keptOthers, []byte(`{"bifrost-research":{".":{"verdict":"claim","domain":"payload","reason":"r"}}}`))
	for _, r := range repos {
		k, _ := json.Marshal(keptWalls{Repo: r, Points: []WallPoint{{Kind: "codeguard", Name: "T", File: "x"}}, Decls: []WallDecl{}})
		_ = s.kept().Write(keptWallsPrefix+r, k)
	}
	w, _ := s.walls(nil)
	if w.Coverage.ReposListed != 2 || w.Coverage.ReposRead != 2 || len(w.Coverage.OutOfScope) != 1 || w.Total != 2 {
		t.Errorf("coverage %+v total %d", w.Coverage, w.Total)
	}
}

// 2026-11-30, the legislation line: about 17 auto-mode rules stayed orphans
// because a JSON file cannot hold a comment. A rule is declared by the
// sidecar <name>.walls.yaml beside its file, matched by the start of its
// text, optionally narrowed by "[<list>] "; release-permissions.json's asks
// are read as kind permission. The controls: a rule the sidecar does not
// name stays an orphan, an entry matching no rule is listed as unmatched,
// and "[ask] " does not match a soft_deny rule with the same start.
func TestJSONRulesAreDeclaredByTheirSidecar(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:agent-config/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	dir := "agent-config/claude/auto-mode/"
	files := map[string]string{
		dir + "project.autoMode.json": `{"hard_deny": ["$defaults", "D10 Trade-Execution Freeze: never"], "soft_deny": ["Node Lifecycle: taking a node out", "Network Controller Changes: x"]}`,
		dir + "project.autoMode.walls.yaml": "- match: \"[hard_deny] D10 Trade-Execution Freeze\"\n  wall: automode.d10\n  law: CORE-1 一\n  guards: live orders\n  revoke: never\n  reviewed: 2026-11-30\n  owner: legislation\n" +
			"- match: \"[ask] Node Lifecycle\"\n  wall: automode.node-wrong-list\n  law: LAW-6 二\n" +
			"- match: Gone Rule\n  wall: automode.gone\n  law: LAW-6 二\n",
		dir + "release-permissions.json":       `{"allow": ["Bash(x)"], "ask": ["mcp__bifrost-approve__approve_request", "Bash(*psql*DROP *)"]}`,
		dir + "release-permissions.walls.yaml": "- match: \"Bash(*psql*DROP\"\n  wall: permission.psql-drop\n  law: CORE-1 三\n",
		"agent-config/walls/automode.walls.yaml": "- file: " + dir + "project.autoMode.json\n  match: \"[soft_deny] Network Controller\"\n  wall: automode.network\n  law: LAW-6 二\n" +
			"- file: " + dir + "missing.json\n  match: X\n  wall: automode.missing\n  law: LAW-6 二\n",
	}
	var list []string
	for f := range files {
		list = append(list, f)
	}
	tree := Tree{Commit: "c1", Files: list, Read: func(p string) ([]byte, bool, error) {
		v, ok := files[p]
		return []byte(v), ok, nil
	}}
	s.keepWalls("infra", tree, time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC))
	w, _ := s.walls(map[string]bool{"CORE-1": true, "LAW-6": true})
	got := map[string]string{}
	for _, r := range w.List {
		got[r.Kind+" "+r.Name] = r.State + " " + r.ID
	}
	want := map[string]string{
		"auto-mode hard_deny[1]": "anchored automode.d10",
		"auto-mode soft_deny[0]": "orphan ",
		"auto-mode soft_deny[1]": "anchored automode.network",
		"permission ask[0]":      "orphan ",
		"permission ask[1]":      "anchored permission.psql-drop",
	}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s: %q, want %q", k, got[k], v)
		}
	}
	if len(w.Unmatched) != 3 {
		t.Errorf("unmatched %v", w.Unmatched)
	}
	for _, r := range w.List {
		if r.ID == "automode.d10" && (r.Guards != "live orders" || r.Reviewed != "2026-11-30" || !r.Complete) {
			t.Errorf("sidecar fields %+v", r)
		}
	}
}

// 2026-11-30, the workshop: a hook's point is its whole file (line 1), and
// the not-a-wall above-the-line search read nothing there, so seven hooks
// that only add trailers or report stayed orphans. The file's first lines
// say not-a-wall or control-of. The control: a hook declaring a wall in its
// head is still a wall.
func TestFileLevelPointsAreExcludedByTheirHead(t *testing.T) {
	cases := map[string]string{
		"scripts/git-hooks/commit-msg":           "#!/bin/sh\n# not-a-wall: adds trailers, refuses nothing\nexit 0\n",
		"agent-config/claude/hooks/seat-card.py": "# control-of: preflight.x\nprint(1)\n",
		"scripts/git-hooks/pre-push":             "#!/bin/sh\n# wall: hook.pre-push law: LAW-10 三\nexit 1\n",
	}
	for f, src := range cases {
		pts := pointsIn(f, []byte(src), strings.Split(src, "\n"))
		if len(pts) != 1 {
			t.Fatalf("%s: %+v", f, pts)
		}
		p := pts[0]
		switch f {
		case "scripts/git-hooks/commit-msg":
			if p.Excluded != "not-a-wall" {
				t.Errorf("%s: %+v", f, p)
			}
		case "agent-config/claude/hooks/seat-card.py":
			if p.Excluded != "control" {
				t.Errorf("%s: %+v", f, p)
			}
		default:
			if p.Excluded != "" || p.Decl != "hook.pre-push" {
				t.Errorf("%s: %+v", f, p)
			}
		}
	}
}

// 2026-11-30, the audit's sample of rule 11 (PROD 22:09Z): a dup-of
// declaration sharing its main wall's id was judged by the first
// declaration of that id, the main one, so 16 dup points read as anchored.
// Each point is judged by the declaration beside it. The control: the main
// point of the same id is still anchored.
func TestADupSharingItsMainIDIsStillADup(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:scripts/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"scripts/code-health/baselines.env": "# wall: baseline.dup-funcs law: LAW-9 四\nDUP_FUNCS_BASELINE=3\n\n# wall: baseline.dup-funcs dup-of: baseline.dup-funcs\nDUP_FUNCS_PLUGIN_BASELINE=4\n",
	}
	tree := Tree{Commit: "c1", Files: []string{"scripts/code-health/baselines.env"}, Read: func(p string) ([]byte, bool, error) {
		v, ok := files[p]
		return []byte(v), ok, nil
	}}
	s.keepWalls("infra", tree, time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC))
	w, _ := s.walls(map[string]bool{"LAW-9": true})
	if w.Total != 2 || w.Anchored != 1 || w.Dup != 1 {
		t.Errorf("%+v %+v", w.WallCounts, w.List)
	}
}

// 2026-11-30, the legislation line: apply's C tier holds namespaces under
// different laws (PROD and data under CORE-1, the others under LAW-6), and
// rule 5 merged them into one wall declared once. A declaration right above
// a namespace starts a wall of its own up to the next one. The control: the
// namespaces before any declaration still merge into one wall.
func TestADeclarationSplitsATier(t *testing.T) {
	policy := strings.Join([]string{
		"apply:",
		"  namespaces:",
		"    bifrost-stg: B",
		"    # wall: action.apply.core law: CORE-1 四",
		"    bifrost-prod: C",
		"    data: C",
		"    # wall: action.apply.regret law: LAW-6 一",
		"    cicd: C",
		"    research: C",
	}, "\n")
	pts := pointsIn("config/actuation-policy.yaml", []byte(policy), strings.Split(policy, "\n"))
	var names []string
	for _, p := range pts {
		names = append(names, p.Name+"="+p.Decl)
	}
	if strings.Join(names, "|") != "apply (C: bifrost-prod, data)=action.apply.core|apply (C: cicd, research)=action.apply.regret" {
		t.Errorf("%v", names)
	}
	plain := "apply:\n  namespaces:\n    a: C\n    b: C\n"
	if p := pointsIn("config/actuation-policy.yaml", []byte(plain), strings.Split(plain, "\n")); len(p) != 1 || p[0].Name != "apply (C: a, b)" {
		t.Errorf("no declaration: one wall %+v", p)
	}
}

// 2026-12-02, the legislation line (LAW-17 四): three of the four kinds of
// block records carry a label no wall declares (a release condition, a CI
// task, a refusal id), so the blocks summed by law fall to unknown. A
// declaration's blocks_as: names its labels and the reading maps each label
// to its wall; a dup's labels go to its main wall. The controls: a label two
// walls claim maps to neither and is a clash; a malformed label is listed as
// invalid; a sidecar entry's blocks_as list is read.
func TestBlocksAsMapsBlockLabelsToWalls(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:scripts/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"scripts/code-health/baselines.env": "# wall: baseline.a law: LAW-9 四 blocks_as: ci_red:test-api, prod_refused:soaked\nA_BASELINE=1\n\n" +
			"# wall: baseline.a2 dup-of: baseline.a blocks_as: land_refused:no-change-id\nA2_BASELINE=1\n\n" +
			"# wall: baseline.b law: LAW-9 四 blocks_as: ci_red:test-api bogus:x\nB_BASELINE=2\n",
	}
	tree := Tree{Commit: "c1", Files: []string{"scripts/code-health/baselines.env"}, Read: func(p string) ([]byte, bool, error) {
		v, ok := files[p]
		return []byte(v), ok, nil
	}}
	s.keepWalls("infra", tree, time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC))
	w, _ := s.walls(map[string]bool{"LAW-9": true})
	want := map[string]string{"prod_refused:soaked": "baseline.a", "land_refused:no-change-id": "baseline.a"}
	if len(w.BlocksAs) != len(want) {
		t.Errorf("blocks_as %v", w.BlocksAs)
	}
	for l, id := range want {
		if w.BlocksAs[l] != id {
			t.Errorf("%s -> %q, want %q (%v)", l, w.BlocksAs[l], id, w.BlocksAs)
		}
	}
	if len(w.BlocksAsClash) != 1 || w.BlocksAsClash[0] != "ci_red:test-api baseline.a, baseline.b" {
		t.Errorf("clash %v", w.BlocksAsClash)
	}
	if len(w.BlocksAsInvalid) != 1 || !strings.HasPrefix(w.BlocksAsInvalid[0], "bogus:x infra:scripts/code-health/baselines.env:") {
		t.Errorf("invalid %v", w.BlocksAsInvalid)
	}
	var e sidecarEntry
	items := sidecarItems([]byte("- match: x\n  wall: automode.x\n  blocks_as: [action:apply_manifest, ci_red:check]\n"))
	if len(items) != 1 || items[0].Decode(&e) != nil || strings.Join(e.BlocksAs, "|") != "action:apply_manifest|ci_red:check" {
		t.Errorf("sidecar %+v", e)
	}
}

// 2026-12-02, the legislation line (LAW-17 三, its standard s9: every gate
// set on data): a declaration's basis: names the data a wall is set on (a
// record, a six-class clause, irreversible); each wall carries it and the
// reading counts the walls with one and without. The controls: a wall with
// no basis counts as no_basis; a malformed entry is listed and its wall is
// neither based nor no_basis; a dup is not counted; a sidecar's basis is read.
func TestBasisIsReadAndCounted(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:scripts/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"scripts/code-health/baselines.env": "# wall: baseline.a law: LAW-9 四 owner: compute basis: incident:2026-09-22, six-class:CORE-1 三\nA_BASELINE=1\n\n" +
			"# wall: baseline.a2 dup-of: baseline.a\nA2_BASELINE=1\n\n" +
			"# wall: baseline.b law: LAW-9 四\nB_BASELINE=2\n\n" +
			"# wall: baseline.c law: LAW-9 四 basis: theory\nC_BASELINE=3\n",
	}
	tree := Tree{Commit: "c1", Files: []string{"scripts/code-health/baselines.env"}, Read: func(p string) ([]byte, bool, error) {
		v, ok := files[p]
		return []byte(v), ok, nil
	}}
	s.keepWalls("infra", tree, time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC))
	w, _ := s.walls(map[string]bool{"LAW-9": true})
	if w.Primary != 3 || w.Based != 1 || w.NoBasis != 1 {
		t.Errorf("primary %d based %d no_basis %d", w.Primary, w.Based, w.NoBasis)
	}
	// 2026-12-05, the compute line could not read its own domain's no_basis
	// (6-compute/I22): the counts split by the wall's owner and add up.
	sum := BasisCounts{}
	for _, c := range w.BasisByDomain {
		sum.Based += c.Based
		sum.NoBasis += c.NoBasis
	}
	if sum.Based != w.Based || sum.NoBasis != w.NoBasis || w.BasisByDomain["compute"] != (BasisCounts{Based: 1}) || w.BasisByDomain["unclaimed"] != (BasisCounts{NoBasis: 1}) {
		t.Errorf("basis_by_domain %v", w.BasisByDomain)
	}
	if len(w.BasisInvalid) != 1 || !strings.HasPrefix(w.BasisInvalid[0], "theory baseline ") {
		t.Errorf("invalid %v", w.BasisInvalid)
	}
	for _, r := range w.List {
		if r.ID == "baseline.a" && strings.Join(r.Basis, "|") != "incident:2026-09-22|six-class:CORE-1 三" {
			t.Errorf("basis %v", r.Basis)
		}
	}
	var e sidecarEntry
	items := sidecarItems([]byte("- match: x\n  wall: automode.x\n  basis: irreversible, regression:r-12\n"))
	if len(items) != 1 || items[0].Decode(&e) != nil || strings.Join(splitBasis(e.Basis), "|") != "irreversible|regression:r-12" {
		t.Errorf("sidecar %+v", e)
	}
}

// 2026-12-03, LAW-17 六 (two tiers, measure and block; the declaration
// format from the legislation line): a declaration's tier: probe makes a
// probe, which the map lists apart and does not count as a wall. The
// controls: a probe on a point that fails the action (a baseline) and a
// probe naming blocks_as are listed in declared_mismatch and read as blocks;
// an unknown tier word is listed and read as a block; a not-a-wall hook is
// counted apart, neither probe nor wall.
func TestProbesAreListedApartFromWalls(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:scripts/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"scripts/readings.py": "# wall: probe.ok law: LAW-17 tier: probe guards: x\n" +
			"# wall: probe.ba law: LAW-17 tier: probe blocks_as: ci_red:x\n" +
			"# wall: probe.bad law: LAW-17 tier: maybe\nx = 1\n",
		"scripts/code-health/baselines.env": "# wall: baseline.p law: LAW-9 四 tier: probe\nA_BASELINE=1\n",
		"scripts/git-hooks/commit-msg":      "#!/bin/sh\n# not-a-wall: adds trailers, refuses nothing\nexit 0\n",
	}
	var list []string
	for f := range files {
		list = append(list, f)
	}
	tree := Tree{Commit: "c1", Files: list, Read: func(p string) ([]byte, bool, error) {
		v, ok := files[p]
		return []byte(v), ok, nil
	}}
	s.keepWalls("infra", tree, time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC))
	w, _ := s.walls(map[string]bool{"LAW-9": true, "LAW-17": true})
	tiers := map[string]string{}
	for _, r := range w.List {
		tiers[r.ID] = r.Tier + "/" + r.TierDeclared
	}
	want := map[string]string{"probe.ok": "probe/", "probe.ba": "block/probe", "probe.bad": "block/maybe", "baseline.p": "block/probe"}
	for id, v := range want {
		if tiers[id] != v {
			t.Errorf("%s tier %q, want %q (all %v)", id, tiers[id], v, tiers)
		}
	}
	if w.Probes != 1 || len(w.DeclaredMismatch) != 2 || len(w.TierInvalid) != 1 || w.NotAWall != 1 {
		t.Errorf("probes %d mismatch %v invalid %v not_a_wall %d", w.Probes, w.DeclaredMismatch, w.TierInvalid, w.NotAWall)
	}
	if w.Primary != 3 {
		t.Errorf("primary %d, want 3 (the probe is not a wall)", w.Primary)
	}
}

// 2026-12-03, the legislation line (1-plan/I14): three walls sit in Go files
// of the trust anchor, where adding a basis: comment takes the Owner's
// signature; a sidecar under walls/ could only declare JSON rules and
// manifest objects. An entry with file: and wall: but no match: fills the
// basis and blocks_as of that declaration. The controls: a declaration that
// writes its basis beside keeps it and the amendment is listed; an id the
// file does not declare is listed; an entry giving neither field is listed.
func TestSidecarAmendsADeclarationInAnyFile(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:scripts/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	env := "scripts/code-health/baselines.env"
	files := map[string]string{
		env: "# wall: baseline.a law: LAW-9 四 basis: incident:2026-09-22\nA_BASELINE=1\n\n" +
			"# wall: baseline.b law: LAW-9 四\nB_BASELINE=2\n",
		"scripts/walls/anchor.walls.yaml": "- file: " + env + "\n  wall: baseline.b\n  basis: wall_blocks, six-class:CORE-1 三\n  blocks_as: [prod_refused:b_gate]\n" +
			"- file: " + env + "\n  wall: baseline.a\n  basis: irreversible\n" +
			"- file: " + env + "\n  wall: baseline.zz\n  basis: irreversible\n" +
			"- file: " + env + "\n  wall: baseline.b\n  law: LAW-9 四\n",
	}
	var list []string
	for f := range files {
		list = append(list, f)
	}
	tree := Tree{Commit: "c1", Files: list, Read: func(p string) ([]byte, bool, error) {
		v, ok := files[p]
		return []byte(v), ok, nil
	}}
	s.keepWalls("infra", tree, time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC))
	w, _ := s.walls(map[string]bool{"LAW-9": true})
	basis := map[string]string{}
	for _, r := range w.List {
		basis[r.ID] = strings.Join(r.Basis, "|")
	}
	if basis["baseline.b"] != "wall_blocks|six-class:CORE-1 三" || basis["baseline.a"] != "incident:2026-09-22" {
		t.Errorf("basis %v", basis)
	}
	if w.Based != 2 || w.NoBasis != 0 {
		t.Errorf("based %d no_basis %d", w.Based, w.NoBasis)
	}
	if w.BlocksAs["prod_refused:b_gate"] != "baseline.b" {
		t.Errorf("blocks_as %v", w.BlocksAs)
	}
	if len(w.Unmatched) != 3 {
		t.Errorf("unmatched %v", w.Unmatched)
	}
}

// 2026-12-02, the CI line (LAW-17 四, blocks recorded by wall): a failed CI
// run names its pipeline task (test-console), the tekton point only its step
// (typecheck-lint-test-build), so ci_red could not be counted by wall. Each
// tekton point carries the task its step runs in. The controls: a step in a
// Task file carries the Task's metadata.name; a params item named like a
// task inside a task item does not become the task.
func TestTektonPointsCarryTheirTask(t *testing.T) {
	pipeline := strings.Join([]string{
		"apiVersion: tekton.dev/v1",
		"kind: Pipeline",
		"metadata:",
		"  name: bifrost-ci-platform",
		"spec:",
		"  tasks:",
		"    - name: clone",
		"      taskRef:",
		"        name: git-clone",
		"    - name: test-console",
		"      params:",
		"        - name: reuse",
		"          value: x",
		"      taskSpec:",
		"        steps:",
		"          # wall: tekton.ci-platform.console law: LAW-17 二",
		"          - name: typecheck-lint-test-build",
		"            image: node",
		"  finally:",
		"    - name: report",
		"      taskSpec:",
		"        steps:",
		"          - name: verify-report",
		"            image: x",
	}, "\n")
	task := strings.Join([]string{
		"apiVersion: tekton.dev/v1",
		"kind: Task",
		"metadata:",
		"  name: bifrost-ci-platform-test-api",
		"spec:",
		"  params:",
		"    - name: reuse",
		"  steps:",
		"    - name: go-vet-check",
		"      image: golang",
	}, "\n")
	var got []string
	for _, p := range tektonSteps("k8s/cicd/tekton/pipeline-ci-platform.yaml", strings.Split(pipeline, "\n")) {
		got = append(got, p.Name+"@"+p.Task)
	}
	for _, p := range tektonSteps("k8s/cicd/tekton/task-test-api.yaml", strings.Split(task, "\n")) {
		got = append(got, p.Name+"@"+p.Task)
	}
	if strings.Join(got, "|") != "typecheck-lint-test-build@test-console|verify-report@report|go-vet-check@bifrost-ci-platform-test-api" {
		t.Errorf("%v", got)
	}
}

// Origin: 2026-12-03, PROD's walls reading after the rule-20 deploy lacked 71
// of bifrost-trade-infra's walls: the round's reads failed from k8s/data on
// (alphabetical), the files were skipped and the partial reading was kept for
// the commit, which is not read again.
func TestWallsKeepNothingWhenAFileIsNotRead(t *testing.T) {
	now := time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"plat:api/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"plat"})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"api/internal/codeguard/a_test.go": "// wall: codeguard.a law: LAW-10 三\nfunc TestA(t *testing.T) {}",
		"api/internal/codeguard/b_test.go": "// wall: codeguard.b law: LAW-10 三\nfunc TestB(t *testing.T) {}",
	}
	list := []string{"api/internal/codeguard/a_test.go", "api/internal/codeguard/b_test.go"}
	broken := true
	read := func(p string) ([]byte, bool, error) {
		if broken && strings.HasSuffix(p, "b_test.go") {
			return nil, false, errors.New("gitea: timeout")
		}
		return []byte(files[p]), true, nil
	}
	s.keepWalls("plat", Tree{Commit: "c", Files: list, Read: read}, now)
	if w, _ := s.walls(map[string]bool{"LAW-10": true}); w.Measured {
		t.Fatalf("a commit with a file not read keeps no reading: %+v", w.WallCounts)
	}
	broken = false
	s.keepWalls("plat", Tree{Commit: "c", Files: list, Read: read}, now)
	if w, _ := s.walls(map[string]bool{"LAW-10": true}); w.Primary != 2 {
		t.Errorf("the same commit is read again in the next round: %+v", w.WallCounts)
	}
}

// Control of the case above: a path the tree does not have (ok false) is
// not a failed read and the reading is kept.
func TestWallsKeepWhenAFileIsAbsent(t *testing.T) {
	now := time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"plat:api/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"plat"})
	_ = s.kept().Write(keptRepos, repos)
	list := []string{"api/internal/codeguard/a_test.go", "api/gone.go"}
	s.keepWalls("plat", Tree{Commit: "c", Files: list, Read: func(p string) ([]byte, bool, error) {
		if p == "api/gone.go" {
			return nil, false, nil
		}
		return []byte("// wall: codeguard.a law: LAW-10 三\nfunc TestA(t *testing.T) {}"), true, nil
	}}, now)
	if w, _ := s.walls(map[string]bool{"LAW-10": true}); w.Primary != 1 {
		t.Errorf("%+v", w.WallCounts)
	}
}

// Origin: the same 2026-12-03 failure as TestWallsKeepNothingWhenAFileIsNotRead:
// the MCP tools kept each round skipped a file not read, and its tools read
// as unregistered until the next round.
func TestMCPToolsKeepNothingWhenAFileIsNotRead(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	list := []string{"mcp/platform/src/a.ts", "mcp/platform/src/b.ts"}
	s.keepMCPTools(Tree{Commit: "c", Files: list, Read: func(p string) ([]byte, bool, error) {
		if p == "mcp/platform/src/b.ts" {
			return nil, false, errors.New("gitea: timeout")
		}
		return []byte("server.tool('get_a', 'x')"), true, nil
	}})
	if raw, _ := s.kept().Read(keptMCPTools); raw != nil {
		t.Fatalf("a file not read keeps nothing: %s", raw)
	}
}

// 2026-12-04, the legislation line: a gate lowered to record-only (LAW-17
// 四) is a probe (LAW-17 六 1, 六 4), but rule 22 read every codeguard test as
// failing the action, so codeguard.assembly-reach and codeguard.domain-imports
// (platform 2bb90de8, 16daa828) could only be written not-a-wall and probes
// read 0. Rule 23: a test that reports no finding as a failure is a probe
// when declared so; its setup may still stop it (t.Fatal, a helper given t),
// as the two lowered tests do. The controls: a declared probe that calls
// t.Errorf on a finding, and one using require, stay declared_mismatch and
// read as blocks.
func TestRecordOnlyCodeguardTestIsAProbe(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"plat:api/internal/codeguard/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"plat"})
	_ = s.kept().Write(keptRepos, repos)
	src := "package codeguard\n\n" +
		"// wall: cg.log law: LAW-17 tier: probe guards: x revoke: y\n" +
		"func TestLogs(t *testing.T) {\n\tfor _, v := range found() {\n\t\tt.Logf(\"reach %s\", v) // t.Errorf would block\n\t}\n}\n\n" +
		"// wall: cg.err law: LAW-17 tier: probe guards: x\n" +
		"func TestErrs(t *testing.T) {\n\tif bad() {\n\t\tt.Errorf(\"bad\")\n\t}\n}\n\n" +
		"// wall: cg.help law: LAW-17 tier: probe guards: x\n" +
		"func TestHelps(t *testing.T) {\n\traw := load(t)\n\tif raw == nil {\n\t\tt.Fatal(\"no table\")\n\t}\n\tt.Log(raw)\n}\n\n" +
		"// wall: cg.req law: LAW-17 tier: probe guards: x\n" +
		"func TestRequires(t *testing.T) {\n\trequire.Empty(t, found())\n}\n"
	files := map[string]string{"api/internal/codeguard/reach_test.go": src}
	tree := Tree{Commit: "c1", Files: []string{"api/internal/codeguard/reach_test.go"}, Read: func(p string) ([]byte, bool, error) {
		v, ok := files[p]
		return []byte(v), ok, nil
	}}
	s.keepWalls("plat", tree, time.Date(2026, 12, 4, 0, 0, 0, 0, time.UTC))
	w, _ := s.walls(map[string]bool{"LAW-17": true})
	tiers := map[string]string{}
	for _, r := range w.List {
		tiers[r.ID] = r.Tier + "/" + r.TierDeclared
	}
	want := map[string]string{"cg.log": "probe/", "cg.err": "block/probe", "cg.help": "probe/", "cg.req": "block/probe"}
	for id, v := range want {
		if tiers[id] != v {
			t.Errorf("%s tier %q, want %q (all %v)", id, tiers[id], v, tiers)
		}
	}
	if w.Probes != 2 || len(w.DeclaredMismatch) != 2 {
		t.Errorf("probes %d mismatch %v", w.Probes, w.DeclaredMismatch)
	}
}
