package releases

import (
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func runWith(params ...string) *unstructured.Unstructured {
	var ps []any
	for i := 0; i+1 < len(params); i += 2 {
		ps = append(ps, map[string]any{"name": params[i], "value": params[i+1]})
	}
	return &unstructured.Unstructured{Object: map[string]any{"spec": map[string]any{"params": ps}}}
}

// bifrost-build-market-data takes the whole image reference and no tag param;
// its records had no tag and PROD's market-data-api 0.87.3 matched none of
// them (3-4/I33, 12-05). The tag param still wins where a run has one.
func TestRunTagFallsBackToTheImageParam(t *testing.T) {
	for _, c := range []struct {
		run  *unstructured.Unstructured
		want string
	}{
		{runWith("tag", "0.206.0", "image", "r:30500/x:9"), "0.206.0"},
		{runWith("image", "192.168.10.73:30500/bifrost-market-data:0.87.3"), "0.87.3"},
		{runWith("image", "192.168.10.73:30500/bifrost-market-data"), ""},
		{runWith("image", "r/app@sha256:abc"), ""},
		{runWith("revision", "main"), ""},
	} {
		if got := runTag(c.run); got != c.want {
			t.Errorf("%v: %q, want %q", c.run.Object, got, c.want)
		}
	}
}

// A record kept from before runTag has no Tag: the tag of an image it pushed
// stands in. Negative control: a record with a Tag is judged by it alone.
func TestRecordBuiltReadsAnOldRecordsImages(t *testing.T) {
	old := Record{Images: map[string]string{"192.168.10.73:30500/bifrost-market-data:0.87.3": "sha256:1"}}
	if !old.Built("0.87.3") || old.Built("0.87.4") || old.Built("") {
		t.Errorf("old record: %v %v", old.Built("0.87.3"), old.Built("0.87.4"))
	}
	tagged := Record{Tag: "0.206.0", Images: map[string]string{"r/x:0.87.3": "sha256:1"}}
	if tagged.Built("0.87.3") || !tagged.Built("0.206.0") {
		t.Errorf("tagged record judged by its images")
	}
}
