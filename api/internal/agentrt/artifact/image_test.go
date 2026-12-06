package artifact_test

import (
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
)

// 12-06: a PNG whose compressed bytes held "~/" was refused as a local path;
// an image passes the text scans, a text body labelled as an image does not
// (the positive control for the text half).
func TestImageSkipsOnlyRealImages(t *testing.T) {
	t.Parallel()
	png := append([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"), []byte("..~/x..c:/y../Users/z")...)
	if !artifact.Image("image/png", png) {
		t.Error("a PNG declared image/png was not taken as an image")
	}
	text := []byte("see /Users/someone/x")
	for _, media := range []string{"image/png", "text/markdown", ""} {
		if artifact.Image(media, text) {
			t.Errorf("text declared %q was taken as an image", media)
		}
	}
	if artifact.Image("application/octet-stream", png) {
		t.Error("a PNG not declared as an image was taken as one")
	}
}
