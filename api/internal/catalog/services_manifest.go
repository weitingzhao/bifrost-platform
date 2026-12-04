package catalog

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
)

// The hooks and skills main gives each harness, for the brief's
// services-current: set against what each session reports (agent threads,
// manifest) it says whether a service has reached every line, and set against
// when the scan first saw a name on main, how long it took. Computed by the
// rules of the workshop's scripts/station/manifest.py and the heartbeat's
// hookNames/skillNames (agent-config/scripts/thread-heartbeat.js), from the
// roster's repository each round; the first sightings are the scan's own
// (within one round, Every), kept across restarts.

const keptServicesManifest = "services-manifest"

const (
	claudeSettingsPath = "agent-config/claude/settings.json"
	claudeSkillsRoot   = "agent-config/claude/skills/"
)

// codexHooks is the set the Codex guard checker requires
// (agent-config/codex/check-codex-guard.py ADAPTER, HEARTBEAT, STATION_HOOKS);
// Codex's hooks.json lives on each machine, not in the repository.
var codexHooks = []string{"codex-pretooluse", "codex-stop", "seat-card", "thread-heartbeat"}

var (
	hookScriptRe = regexp.MustCompile(`([A-Za-z0-9._-]+)\.(?:js|mjs|cjs|py|sh|ts)\b`)
	notNameRe    = regexp.MustCompile(`[^a-z0-9._-]`)
)

// HarnessManifest is one harness's lists on main. Skills is null where the
// repository does not keep them (Codex).
type HarnessManifest struct {
	Hooks  []string `json:"hooks"`
	Skills []string `json:"skills"`
	Digest string   `json:"digest,omitempty"`
	// Since is when the scan first saw each name on main, keyed "hook:<name>"
	// or "skill:<name>"; a name the platform had before its first scan reads
	// as that scan's time.
	Since map[string]time.Time `json:"since"`
}

// ServicesManifest is GET /catalog/services-manifest.
type ServicesManifest struct {
	Repo   string          `json:"repo"`
	Commit string          `json:"commit"`
	At     time.Time       `json:"at"`
	First  time.Time       `json:"first_scan"`
	Claude HarnessManifest `json:"claude"`
	Codex  HarnessManifest `json:"codex"`
}

func cleanName(n string) string {
	n = notNameRe.ReplaceAllString(strings.ToLower(n), "-")
	if len(n) > 64 {
		n = n[:64]
	}
	return n
}

// claudeHookNames: the script each hook command names, without folder or
// extension, at most 32 (the heartbeat's cap).
func claudeHookNames(raw []byte) ([]string, error) {
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	set := map[string]bool{}
	var walk func(v any)
	walk = func(v any) {
		switch x := v.(type) {
		case []any:
			for _, e := range x {
				walk(e)
			}
		case map[string]any:
			for k, e := range x {
				if s, ok := e.(string); ok && k == "command" {
					if m := hookScriptRe.FindStringSubmatch(s); m != nil {
						set[cleanName(m[1])] = true
					}
					continue
				}
				walk(e)
			}
		}
	}
	walk(doc["hooks"])
	out := sortedKeys(set)
	if len(out) > 32 {
		out = out[:32]
	}
	return out, nil
}

// claudeSkillNames: each folder directly under the skills root holding a SKILL.md.
func claudeSkillNames(files []string) []string {
	set := map[string]bool{}
	for _, f := range files {
		rest, ok := strings.CutPrefix(f, claudeSkillsRoot)
		if !ok {
			continue
		}
		if parts := strings.Split(rest, "/"); len(parts) == 2 && parts[1] == "SKILL.md" {
			set[cleanName(parts[0])] = true
		}
	}
	return sortedKeys(set)
}

func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// manifestDigest is the heartbeat's: sha256 of the JSON [hooks, skills], first 16 hex.
func manifestDigest(hooks, skills []string) string {
	raw, _ := json.Marshal([]any{hooks, skills})
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])[:16]
}

func stamp(since map[string]time.Time, prev map[string]time.Time, kind string, names []string, now time.Time) {
	for _, n := range names {
		k := kind + ":" + n
		if t, ok := prev[k]; ok {
			since[k] = t
		} else {
			since[k] = now
		}
	}
}

// keepServicesManifest computes main's lists when repo is the roster's
// repository and keeps them with each name's first sighting. A name that left
// main loses its sighting; one that comes back is seen anew.
func (s *Scanner) keepServicesManifest(repo string, t Tree, now time.Time) {
	src, _, ok := s.seatSource()
	if !ok || src != repo {
		return
	}
	raw, found, err := t.Read(claudeSettingsPath)
	if err != nil || !found {
		return
	}
	hooks, err := claudeHookNames(raw)
	if err != nil {
		return
	}
	skills := claudeSkillNames(t.Files)
	prev := s.servicesManifest()
	next := ServicesManifest{Repo: repo, Commit: t.Commit, At: now.UTC(), First: now.UTC()}
	var prevClaude, prevCodex map[string]time.Time
	if prev != nil {
		next.First = prev.First
		prevClaude, prevCodex = prev.Claude.Since, prev.Codex.Since
	}
	next.Claude = HarnessManifest{Hooks: hooks, Skills: skills, Digest: manifestDigest(hooks, skills), Since: map[string]time.Time{}}
	stamp(next.Claude.Since, prevClaude, "hook", hooks, now.UTC())
	stamp(next.Claude.Since, prevClaude, "skill", skills, now.UTC())
	next.Codex = HarnessManifest{Hooks: append([]string{}, codexHooks...), Since: map[string]time.Time{}}
	stamp(next.Codex.Since, prevCodex, "hook", codexHooks, now.UTC())
	if out, err := json.Marshal(next); err == nil {
		_ = s.kept().Write(keptServicesManifest, out)
	}
}

func (s *Scanner) servicesManifest() *ServicesManifest {
	raw, err := s.kept().Read(keptServicesManifest)
	if err != nil || raw == nil {
		return nil
	}
	var m ServicesManifest
	if json.Unmarshal(raw, &m) != nil {
		return nil
	}
	return &m
}

// ServicesManifestRoute serves GET /catalog/services-manifest: main's lists as
// the last scan kept them, or 404 before the first scan of the roster's repository.
type ServicesManifestRoute struct{ Scanner *Scanner }

func (rt ServicesManifestRoute) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	m := rt.Scanner.servicesManifest()
	if m == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_scanned", "message": "the roster's repository has not been scanned yet"})
		return
	}
	writeJSON(w, http.StatusOK, m)
}
