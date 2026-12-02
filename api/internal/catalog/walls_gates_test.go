package catalog

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// Origin: 2026-12-02, the legislation line's sixth sweep counted 627 gates in
// scope and the map 122: refusals written in ordinary code, the cluster's
// RBAC and NetworkPolicies, Argo projects and the release and landing
// scripts' refusals were no kind the map read, and a wall: declaration no
// structure found counted nowhere. Rule 16 reads them.
func TestRule16ReadsTheGatesInCodeClusterAndScripts(t *testing.T) {
	cases := map[string]string{
		"api/internal/q/handler.go": "package q\n\n" +
			"// wall: q.writer law: LAW-5 二\n// Only the asker writes.\nfunc writerFrom(w http.ResponseWriter) {\n\twriteJSON(w, http.StatusForbidden, nil)\n}\n\n" +
			"func readBody(r *http.Request) {\n\tr.Body = http.MaxBytesReader(nil, r.Body, 1<<20)\n\treturn decided{Status: 429}\n}\n\n" +
			"func list(w http.ResponseWriter) {\n\twriteJSON(w, http.StatusOK, nil)\n\tlog(\"refused (403) elsewhere\") // 409 in a comment\n}\n\n" +
			"// not-a-wall: answers the request's own author\nfunc put(w http.ResponseWriter) {\n\tw.WriteHeader(403)\n}\n" +
			"\t// wall: q.free law: LAW-6 二\n",
		"k8s/agent-access/role.yaml":              "apiVersion: rbac.authorization.k8s.io/v1\nkind: ClusterRole\nmetadata:\n  name: agent-read\n---\nkind: RoleBinding\nmetadata:\n  name: b\n---\nkind: NetworkPolicy\nmetadata:\n  name: deny-all\n---\nkind: AppProject\nmetadata:\n  name: trade\n",
		"scripts/release/release.sh":              "#!/bin/bash\n# exit 1 in a comment\nif held; then\n  # wall: release.window law: LAW-6 二\n  echo held >&2; exit 1\nfi\nexit 0\n",
		"scripts/release/release_test.sh":         "exit 1\n",
		"scripts/tools/cleanup.sh":                "exit 2\n",
		"k8s/cicd/tekton/x/actuation-policy.yaml": "# wall: action.apply.monitoring law: LAW-6 二\n",
	}
	got := map[string]string{}
	for f, src := range cases {
		for _, p := range pointsIn(f, []byte(src), strings.Split(src, "\n")) {
			got[p.Kind+" "+p.Name+" "+p.Excluded] = p.Decl
		}
	}
	want := map[string]string{
		"refusal writerFrom (403) ":              "q.writer",
		"refusal readBody (429, body cap) ":      "",
		"refusal put (403) not-a-wall":           "",
		"declared q.free ":                       "q.free",
		"rbac ClusterRole/agent-read ":           "",
		"network-policy NetworkPolicy/deny-all ": "",
		"argo-project AppProject/trade ":         "",
		"script release.sh:5 ":                   "release.window",
	}
	if len(got) != len(want) {
		t.Errorf("got %v", got)
	}
	for k, v := range want {
		if d, ok := got[k]; !ok || d != v {
			t.Errorf("%s: %q (present %v), want %q", k, d, ok, v)
		}
	}
	// Controls: a status in a string or a comment, a binding, a script's test,
	// a script outside release and landing, a mirror of the policy, and a
	// script's exit 0 are none.
	for k := range got {
		if strings.Contains(k, "list") || strings.Contains(k, "RoleBinding") || strings.Contains(k, "release_test") ||
			strings.Contains(k, "cleanup") || strings.Contains(k, "action.apply") || strings.Contains(k, "release.sh:7") {
			t.Errorf("not a wall: %s", k)
		}
	}
}

// Origin: 2026-12-02, the legislation line on rule 16: most 409s are a state
// machine's consistency checks (a lease, a duplicate, a record's own author),
// not walls by LAW-1.5, and the payload's Roles and NetworkPolicies stand in
// Trade's manifests, where a comment is not worth a change beside D10; rule 17
// drops 409 and 423 and lets a sidecar under walls/ declare a manifest object.
func TestRule17DropsStateConflictsAndDeclaresManifestObjectsBySidecar(t *testing.T) {
	src := "func claimOnce(w http.ResponseWriter) {\n\twriteJSON(w, http.StatusConflict, nil)\n}\n\n" +
		"func claim(w http.ResponseWriter) {\n\twriteJSON(w, http.StatusForbidden, nil)\n\tw.WriteHeader(423)\n\twriteJSON(w, 409, nil)\n}\n"
	got := map[string]bool{}
	for _, p := range pointsIn("api/internal/a/a.go", []byte(src), strings.Split(src, "\n")) {
		got[p.Name] = true
	}
	if len(got) != 1 || !got["claim (403)"] {
		t.Fatalf("a 409 or 423 alone is no wall; beside a 403 the 403 is: %v", got)
	}

	s := &Scanner{Kept: memKept{}}
	files := map[string]string{
		"k8s/overlays/prod/rbac.yaml": "kind: Role\nmetadata:\n  name: api-ops-actuator\n  namespace: bifrost-prod\n---\n" +
			"kind: Role\nmetadata:\n  name: api-ops-actuator\n  namespace: bifrost-stg\n---\n" +
			"# wall: rbac.lease law: LAW-6 二\nkind: Role\nmetadata:\n  name: daemon-lease\n",
		"agent-config/walls/payload.walls.yaml": "- file: k8s/overlays/prod/rbac.yaml\n  match: Role/api-ops-actuator\n  namespace: bifrost-prod\n  wall: rbac.actuator\n  law: LAW-6 二\n" +
			"- file: k8s/overlays/prod/rbac.yaml\n  match: Role/daemon-lease\n  wall: rbac.lease-sidecar\n  law: LAW-6 二\n" +
			"- file: k8s/overlays/prod/rbac.yaml\n  match: Role/api-ops\n  wall: rbac.prefix\n  law: LAW-6 二\n",
	}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:k8s/", "infra:agent-config/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	var list []string
	for f := range files {
		list = append(list, f)
	}
	s.keepWalls("infra", Tree{Commit: "c", Files: list, Read: func(p string) ([]byte, bool, error) { return []byte(files[p]), true, nil }}, time.Now())
	raw, _ := s.kept().Read(keptWallsPrefix + "infra")
	var k keptWalls
	_ = json.Unmarshal(raw, &k)
	decl := map[string]string{}
	for _, p := range k.Points {
		decl[p.Name+"@"+p.Namespace] = p.Decl
	}
	want := map[string]string{
		"Role/api-ops-actuator@bifrost-prod": "rbac.actuator", // matched by name and namespace
		"Role/api-ops-actuator@bifrost-stg":  "",              // control: the namespace narrows the match
		"Role/daemon-lease@":                 "rbac.lease",    // the manifest's own declaration wins
	}
	for n, d := range want {
		if decl[n] != d {
			t.Errorf("%s declared %q, want %q (all %v)", n, decl[n], d, decl)
		}
	}
	// A match is the whole Kind/name, not a prefix: that entry matched nothing.
	if len(k.Unmatched) != 1 || !strings.Contains(k.Unmatched[0], "Role/api-ops") {
		t.Errorf("unmatched %v", k.Unmatched)
	}
}
