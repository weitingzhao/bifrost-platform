package hostupdate

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// The build side: the pipeline signs a darwin build and pushes it as a
// single-layer OCI artifact whose manifest carries the signature, the form
// install reads.

// Media types of the artifact.
const (
	ArtifactType   = "application/vnd.bifrost.operator-plane.v1"
	LayerMediaType = "application/vnd.bifrost.operator-plane.binary"
	emptyConfig    = "application/vnd.oci.empty.v1+json"
	manifestType   = "application/vnd.oci.image.manifest.v1+json"
)

var versionR = regexp.MustCompile(`^[0-9a-f]{12}$`)

// Published is what a push returns: the version and the layer's digest, the
// two values a deploy card names.
type Published struct {
	Version string `json:"version"`
	Digest  string `json:"digest"`
	// PublicKey is the base64 public half of the signing key: what each host
	// pins as build.pub.
	PublicKey string `json:"public_key"`
}

// SigningKey reads a base64 ed25519 seed (32 bytes) or private key (64 bytes).
func SigningKey(raw []byte) (ed25519.PrivateKey, error) {
	b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(raw)))
	if err != nil {
		return nil, errors.New("signing key is not base64")
	}
	switch len(b) {
	case ed25519.SeedSize:
		return ed25519.NewKeyFromSeed(b), nil
	case ed25519.PrivateKeySize:
		return ed25519.PrivateKey(b), nil
	}
	return nil, errors.New("signing key is not an ed25519 seed or private key")
}

// Publish signs binary as version and pushes it to registry/repo under the
// tag version.
func Publish(ctx context.Context, client *http.Client, registry, repo, version string, binary []byte, key ed25519.PrivateKey) (Published, error) {
	if !versionR.MatchString(version) {
		return Published{}, errors.New("version is the build's 12-character commit")
	}
	sum := sha256.Sum256(binary)
	digest := "sha256:" + hex.EncodeToString(sum[:])
	base := strings.TrimRight(registry, "/") + "/v2/" + repo
	cfg := []byte("{}")
	cs := sha256.Sum256(cfg)
	cfgDigest := "sha256:" + hex.EncodeToString(cs[:])
	for _, b := range []struct {
		digest string
		body   []byte
	}{{digest, binary}, {cfgDigest, cfg}} {
		if err := pushBlob(ctx, client, base, b.digest, b.body); err != nil {
			return Published{}, err
		}
	}
	m := map[string]any{
		"schemaVersion": 2,
		"mediaType":     manifestType,
		"artifactType":  ArtifactType,
		"config":        map[string]any{"mediaType": emptyConfig, "digest": cfgDigest, "size": len(cfg)},
		"layers":        []map[string]any{{"mediaType": LayerMediaType, "digest": digest, "size": len(binary)}},
		"annotations": map[string]string{
			SignatureAnnotation:                 base64.StdEncoding.EncodeToString(ed25519.Sign(key, SignedMessage(version, digest))),
			"org.opencontainers.image.revision": version,
		},
	}
	body, err := json.Marshal(m)
	if err != nil {
		return Published{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, base+"/manifests/"+version, bytes.NewReader(body))
	if err != nil {
		return Published{}, err
	}
	req.Header.Set("Content-Type", manifestType)
	if err := expect(client, req, http.StatusCreated); err != nil {
		return Published{}, fmt.Errorf("manifest: %w", err)
	}
	return Published{Version: version, Digest: digest, PublicKey: base64.StdEncoding.EncodeToString(key.Public().(ed25519.PublicKey))}, nil
}

func pushBlob(ctx context.Context, client *http.Client, base, digest string, body []byte) error {
	head, err := http.NewRequestWithContext(ctx, http.MethodHead, base+"/blobs/"+digest, nil)
	if err != nil {
		return err
	}
	if resp, err := client.Do(head); err == nil {
		resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			return nil
		}
	}
	start, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/blobs/uploads/", nil)
	if err != nil {
		return err
	}
	resp, err := client.Do(start)
	if err != nil {
		return err
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusAccepted {
		return fmt.Errorf("blob upload answered %d", resp.StatusCode)
	}
	loc, err := resp.Request.URL.Parse(resp.Header.Get("Location"))
	if err != nil {
		return fmt.Errorf("blob upload location: %w", err)
	}
	q := loc.Query()
	q.Set("digest", digest)
	loc.RawQuery = q.Encode()
	put, err := http.NewRequestWithContext(ctx, http.MethodPut, loc.String(), bytes.NewReader(body))
	if err != nil {
		return err
	}
	put.Header.Set("Content-Type", "application/octet-stream")
	if err := expect(client, put, http.StatusCreated); err != nil {
		return fmt.Errorf("blob %s: %w", digest, err)
	}
	return nil
}

func expect(client *http.Client, req *http.Request, status int) error {
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != status {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("%s %s answered %d: %s", req.Method, (&url.URL{Path: req.URL.Path}).String(), resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return nil
}
