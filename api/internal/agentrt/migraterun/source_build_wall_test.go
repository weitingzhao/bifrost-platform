package migraterun

import (
	"errors"
	"testing"
)

// 2026-12-03 (LAW-17 四): the source-build wall's refusals answered the same
// 409 as any other failure, so none was recorded under the wall. They carry
// sourceBuildError, which the route marks; the control is a failure of the
// Job manifest, which is not the wall's.
func TestSourceBuildRefusalsAreTheWalls(t *testing.T) {
	_, err := sourceDigest(nil, "bifrost-deliver-platform", "bifrost-platform", "0123456789abcdef0123456789abcdef01234567")
	if !errors.As(err, new(sourceBuildError)) {
		t.Fatalf("no delivery on record: %v is not the wall's", err)
	}
	_, err = migrationJob("kind: Deployment", "agentrt", "stg", "sha256:x", "c", nil)
	if err == nil || errors.As(err, new(sourceBuildError)) {
		t.Fatalf("a bad manifest: %v must fail, and not as the wall", err)
	}
}
