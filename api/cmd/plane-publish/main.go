// Command plane-publish signs a darwin operator-plane build and pushes it to
// the registry as the artifact the Mac minis pull (internal/hostupdate). The
// build pipeline (bifrost-build-operator-plane) runs it; it prints the
// version and digest a deploy_host_binary card names, and the public key the
// hosts pin.
//
//	plane-publish -binary bin/operator-plane -version <sha12> -registry http://registry:5000 -key /signing/ed25519 [-results /tekton/results]
package main

import (
	"context"
	"encoding/json"
	"flag"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/hostupdate"
)

func main() {
	binary := flag.String("binary", "", "the darwin build to publish")
	version := flag.String("version", "", "the build's 12-character commit")
	registry := flag.String("registry", "", "registry base URL")
	repo := flag.String("repo", "bifrost-operator-plane", "registry repository")
	keyFile := flag.String("key", "", "file holding the base64 ed25519 signing key")
	results := flag.String("results", "", "directory to write the version and digest results into")
	flag.Parse()

	bin, err := os.ReadFile(*binary)
	if err != nil {
		log.Fatalf("binary: %v", err)
	}
	raw, err := os.ReadFile(*keyFile)
	if err != nil {
		log.Fatalf("signing key: %v", err)
	}
	key, err := hostupdate.SigningKey(raw)
	if err != nil {
		log.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	pub, err := hostupdate.Publish(ctx, &http.Client{Timeout: 4 * time.Minute}, *registry, *repo, *version, bin, key)
	if err != nil {
		log.Fatalf("publish: %v", err)
	}
	if *results != "" {
		for name, v := range map[string]string{"version": pub.Version, "digest": pub.Digest, "public_key": pub.PublicKey} {
			if err := os.WriteFile(filepath.Join(*results, name), []byte(v), 0o644); err != nil {
				log.Fatalf("result %s: %v", name, err)
			}
		}
	}
	_ = json.NewEncoder(os.Stdout).Encode(pub)
}
