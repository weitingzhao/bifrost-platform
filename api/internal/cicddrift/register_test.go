package cicddrift

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry"
)

// A pass's body is checked against the register at Append; a field the
// register does not declare would refuse every record.
func TestBodyIsWhatTheRegisterDeclares(t *testing.T) {
	r := Result{InfraCommit: strings.Repeat("b", 40), ReadAt: time.Now(), Compared: 2, Unread: map[string]int{"Role": 1},
		Differ:  []Differ{{Object: Object{Kind: "Task", Name: "t", File: "k8s/cicd/t.yaml"}, Paths: []string{"spec.steps[0].script"}}},
		NotLive: []Object{{Kind: "Pipeline", Name: "p", File: "k8s/cicd/p.yaml"}},
		Policy:  ComparePolicy([]byte("a"), []byte("b"), nil)}
	if err := eventlog.CheckBody(Type, Body(r)); err != nil {
		t.Fatal(err)
	}
}
