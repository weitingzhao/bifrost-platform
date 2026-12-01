package gitread

import (
	"reflect"
	"testing"
)

// Origin: 2026-11-30, five audit rounds each missed files a check never read
// (engine on Gitea only); the platform counts a repository's files itself
// for checkup coverage, with the catalog's definition: blobs, not
// directories or submodules.
func TestFilePathsAreTheBlobs(t *testing.T) {
	got := FilePaths(map[string]TreeEntry{
		"b.go":     {Type: "blob", Mode: "100644"},
		"a":        {Type: "tree", Mode: "040000"},
		"a/run.sh": {Type: "blob", Mode: "100755"},
		"a/link":   {Type: "blob", Mode: "120000"},
		"vendor/x": {Type: "commit", Mode: "160000"},
	})
	if want := []string{"a/link", "a/run.sh", "b.go"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("FilePaths = %q, want %q", got, want)
	}
}

// Origin: 2026-11-30, checkers and the platform must compute the same
// digest of a file list: sha256 of the sorted paths joined by "\n", no
// trailing newline, whatever order the paths come in.
func TestFilesSHA256(t *testing.T) {
	// printf 'a\nb/c' | shasum -a 256
	const want = "f4ceb9a7297c1a43299a82bac54f1382635fbf8087d95072bd85ad6ef4429fcd"
	got := FilesSHA256([]string{"b/c", "a"})
	if got != want || got != FilesSHA256([]string{"a", "b/c"}) {
		t.Fatalf("FilesSHA256 = %s, want %s in any order", got, want)
	}
}
