package gitread

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Origin: 2026-11-16 23:05 CST on STG. A delivery had just restarted
// platform-api; Work > CI's "who depends on whom" still said "Reading the
// domains of main" after two minutes, because the 1,424 Go files of main were
// read from Gitea one after another. A tree whose Go files are mostly not in
// the cache has them read several at a time, each once; a tree that misses
// only a few (main moved by a commit) is read as before, a file when it is
// asked for.
func TestAColdTreeReadsItsGoFilesSideBySide(t *testing.T) {
	t.Parallel()
	commit := func(n int) string { return strings.Repeat(fmt.Sprint(n), 40) }
	blobs := map[string]string{}
	file := func(i int) (TreeEntry, string) {
		content := fmt.Sprintf("package p%d\n", i)
		return TreeEntry{Path: fmt.Sprintf("f%d.go", i), Mode: "100644", Type: "blob", SHA: blobID(content)}, content
	}
	trees := map[string][]TreeEntry{}
	add := func(c string, from, to int, extra ...TreeEntry) {
		for i := from; i < to; i++ {
			e, content := file(i)
			blobs[e.SHA] = content
			trees[c] = append(trees[c], e)
		}
		trees[c] = append(trees[c], extra...)
	}
	readme := "# not Go\n"
	blobs[blobID(readme)] = readme
	add(commit(1), 0, 150, TreeEntry{Path: "README.md", Mode: "100644", Type: "blob", SHA: blobID(readme)})
	add(commit(2), 0, 190) // main moved: forty files the cache does not hold
	var reads, now, most atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		const prefix = "/api/v1/repos/bifrost/r/git/"
		switch {
		case strings.HasPrefix(r.URL.Path, prefix+"trees/"):
			entries := trees[strings.TrimPrefix(r.URL.Path, prefix+"trees/")]
			_ = json.NewEncoder(w).Encode(map[string]any{"sha": strings.TrimPrefix(r.URL.Path, prefix+"trees/"), "page": 1, "total_count": len(entries), "truncated": false, "tree": entries})
		case strings.HasPrefix(r.URL.Path, prefix+"blobs/"):
			id := strings.TrimPrefix(r.URL.Path, prefix+"blobs/")
			reads.Add(1)
			if n := now.Add(1); n > most.Load() {
				most.Store(n)
			}
			time.Sleep(5 * time.Millisecond)
			now.Add(-1)
			_ = json.NewEncoder(w).Encode(map[string]any{"sha": id, "encoding": "base64", "content": base64.StdEncoding.EncodeToString([]byte(blobs[id]))})
		default:
			http.Error(w, "no", http.StatusNotFound)
		}
	}))
	defer srv.Close()
	g := &Trees{Access: func(context.Context) (Access, error) {
		return Access{Base: srv.URL, Org: "bifrost"}, nil
	}, Client: srv.Client()}
	ctx := context.Background()
	// A tree as its readers take it: listed, prefetched, then read by path.
	read := func(c string) (func(string) ([]byte, error), error) {
		listing, err := g.Listing(ctx, "r", c)
		if err != nil {
			return nil, err
		}
		g.Prefetch(ctx, "r", listing)
		return func(p string) ([]byte, error) { return g.Blob(ctx, "r", listing[p].SHA) }, nil
	}

	tree, err := read(commit(1))
	if err != nil {
		t.Fatal(err)
	}
	// Every Go file was read, once, more than one at a time; what is not Go was left.
	if reads.Load() != 150 || most.Load() < 2 || most.Load() > prefetchers {
		t.Fatalf("a cold tree: %d reads, %d at once at most (want 150, 2..%d)", reads.Load(), most.Load(), prefetchers)
	}
	if b, err := tree("f7.go"); err != nil || string(b) != "package p7\n" || reads.Load() != 150 {
		t.Fatalf("a prefetched file was read again: %q %v, %d reads", b, err, reads.Load())
	}
	if b, err := tree("README.md"); err != nil || string(b) != readme || reads.Load() != 151 {
		t.Fatalf("a file that is not Go: %q %v, %d reads", b, err, reads.Load())
	}
	// The control: a tree that misses forty files reads none of them until asked.
	moved, err := read(commit(2))
	if err != nil || reads.Load() != 151 {
		t.Fatalf("main moved by forty files: %d reads before any was asked for (%v)", reads.Load(), err)
	}
	if b, err := moved("f180.go"); err != nil || string(b) != "package p180\n" || reads.Load() != 152 {
		t.Fatalf("a new file: %q %v, %d reads", b, err, reads.Load())
	}
}

// 3-4-verify-release-ci/I29: 12-05 12:26 CT, a new STG api and workers read
// 3,566 platform blobs from Gitea one request each in nine minutes. A cold
// tree of a commit comes from one archive; a file the archive gives with other
// bytes than its blob id (git archive's export-subst) is read as a blob, and
// an archive Gitea will not give leaves every file to blob reads (the control).
func TestAColdCommitReadsOneArchive(t *testing.T) {
	t.Parallel()
	commit := strings.Repeat("a", 40)
	var entries []TreeEntry
	files := map[string]string{}
	// 12-05 20:28Z: the Go-only first version left 3,097 TypeScript, YAML and
	// Markdown blobs to single reads; the archive keeps every file.
	files["console/app.tsx"] = "export const app = 1\n"
	entries = append(entries, TreeEntry{Path: "console/app.tsx", Mode: "100644", Type: "blob", SHA: blobID(files["console/app.tsx"])})
	for i := 0; i < 150; i++ {
		p, content := fmt.Sprintf("api/f%d.go", i), fmt.Sprintf("package p%d\n", i)
		files[p] = content
		entries = append(entries, TreeEntry{Path: p, Mode: "100644", Type: "blob", SHA: blobID(content)})
	}
	archive := func() []byte {
		var buf bytes.Buffer
		zw := gzip.NewWriter(&buf)
		tw := tar.NewWriter(zw)
		for p, content := range files {
			if p == "api/f3.go" {
				content = "package rewritten\n" // export-subst: other bytes than its blob
			}
			_ = tw.WriteHeader(&tar.Header{Name: "r/" + p, Mode: 0o644, Size: int64(len(content)), Typeflag: tar.TypeReg})
			_, _ = tw.Write([]byte(content))
		}
		_ = tw.Close()
		_ = zw.Close()
		return buf.Bytes()
	}()
	serve := func(archiveOK bool) (*Trees, *atomic.Int32, *atomic.Int32, func()) {
		var blobs, archives atomic.Int32
		byID := map[string]string{}
		for _, c := range files {
			byID[blobID(c)] = c
		}
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			const prefix = "/api/v1/repos/bifrost/r/"
			switch {
			case r.URL.Path == prefix+"git/trees/"+commit:
				_ = json.NewEncoder(w).Encode(map[string]any{"sha": commit, "page": 1, "total_count": len(entries), "truncated": false, "tree": entries})
			case r.URL.Path == prefix+"archive/"+commit+".tar.gz":
				archives.Add(1)
				if !archiveOK {
					http.Error(w, "no", http.StatusInternalServerError)
					return
				}
				_, _ = w.Write(archive)
			case strings.HasPrefix(r.URL.Path, prefix+"git/blobs/"):
				blobs.Add(1)
				id := strings.TrimPrefix(r.URL.Path, prefix+"git/blobs/")
				_ = json.NewEncoder(w).Encode(map[string]any{"sha": id, "encoding": "base64", "content": base64.StdEncoding.EncodeToString([]byte(byID[id]))})
			default:
				http.Error(w, "no", http.StatusNotFound)
			}
		}))
		g := &Trees{Access: func(context.Context) (Access, error) { return Access{Base: srv.URL, Org: "bifrost"}, nil }, Client: srv.Client()}
		return g, &blobs, &archives, srv.Close
	}
	ctx := context.Background()
	g, blobs, archives, done := serve(true)
	defer done()
	listing, err := g.Listing(ctx, "r", commit)
	if err != nil {
		t.Fatal(err)
	}
	g.PrefetchCommit(ctx, "r", commit, listing)
	if archives.Load() != 1 || blobs.Load() != 0 {
		t.Fatalf("a cold commit: %d archives, %d blob reads (want 1 and 0: the rewritten file waits until asked)", archives.Load(), blobs.Load())
	}
	if b, err := g.Blob(ctx, "r", listing["api/f3.go"].SHA); err != nil || string(b) != "package p3\n" || blobs.Load() != 1 {
		t.Fatalf("the rewritten file is its blob's bytes: %q %v, %d reads", b, err, blobs.Load())
	}
	if b, err := g.Blob(ctx, "r", listing["console/app.tsx"].SHA); err != nil || string(b) != files["console/app.tsx"] || blobs.Load() != 1 {
		t.Fatalf("a file that is not Go came from the archive: %q %v, %d reads", b, err, blobs.Load())
	}
	g2, blobs2, archives2, done2 := serve(false)
	defer done2()
	listing2, err := g2.Listing(ctx, "r", commit)
	if err != nil {
		t.Fatal(err)
	}
	g2.PrefetchCommit(ctx, "r", commit, listing2)
	if archives2.Load() != 1 || blobs2.Load() != 150 {
		t.Fatalf("no archive: %d archives, %d blob reads (want 1 and 150)", archives2.Load(), blobs2.Load())
	}
}
