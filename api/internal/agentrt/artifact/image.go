package artifact

import (
	"mime"
	"net/http"
	"strings"
)

// Image reports whether body is an image: the upload declares an image/*
// media type and its bytes sniff as one (http.DetectContentType). The text
// scans (LocalPath, WorkspaceRef) skip an image: its compressed bytes are not
// words, so a "~/" or "c:/" in them is chance, not a path, and refused
// screenshots at random (12-06, put_artifact file=). Both must agree, so a
// text body labelled image/png is still scanned.
func Image(media string, body []byte) bool {
	declared, _, err := mime.ParseMediaType(media)
	if err != nil || !strings.HasPrefix(declared, "image/") {
		return false
	}
	return strings.HasPrefix(http.DetectContentType(body), "image/")
}
