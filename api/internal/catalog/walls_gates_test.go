package catalog

import (
	"strings"
	"testing"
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
			"// not-a-wall: answers the request's own conflict\nfunc put(w http.ResponseWriter) {\n\tw.WriteHeader(409)\n}\n" +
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
		"refusal put (409) not-a-wall":           "",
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
