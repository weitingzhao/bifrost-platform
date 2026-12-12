package catalog

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"log/slog"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"
)

// The overlap read keeps the paths of the commits it read, so a release does
// not read a week of commits again: in overlapShards documents, each well
// under what one kept document holds (a ConfigMap's 1 MiB).
const overlapShards = 4

func overlapShard(key string) int {
	h := fnv.New32a()
	_, _ = h.Write([]byte(key))
	return int(h.Sum32() % overlapShards)
}

func keptOverlapFiles(shard int) string { return fmt.Sprintf("overlap-files-%d", shard) }

// touch marks key's shard changed; f.mu is held.
func (f *overlapFiles) touch(key string) {
	if f.dirty == nil {
		f.dirty = map[int]bool{}
	}
	f.dirty[overlapShard(key)] = true
}

// load adds the kept paths, once; a document that does not read is read
// from the commits again.
func (f *overlapFiles) load(k Kept) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.loaded {
		return
	}
	f.loaded = true
	if f.paths == nil {
		f.paths = map[string][]string{}
	}
	for i := range overlapShards {
		var got map[string][]string
		raw, err := k.Read(keptOverlapFiles(i))
		if err == nil && raw != nil {
			err = json.Unmarshal(raw, &got)
		}
		if err != nil {
			slog.Warn("catalog: read the overlap's kept paths", "shard", i, "err", err)
		}
		for key, p := range got {
			if _, ok := f.paths[key]; !ok {
				f.paths[key] = p
			}
		}
	}
}

// store keeps the changed shards.
func (f *overlapFiles) store(k Kept) {
	f.mu.Lock()
	out := map[int]map[string][]string{}
	for i := range f.dirty {
		out[i] = map[string][]string{}
	}
	for key, p := range f.paths {
		if doc, ok := out[overlapShard(key)]; ok {
			doc[key] = p
		}
	}
	f.dirty = nil
	f.mu.Unlock()
	for i, doc := range out {
		raw, err := json.Marshal(doc)
		if err == nil {
			err = k.Write(keptOverlapFiles(i), raw)
		}
		if err != nil {
			slog.Warn("catalog: keep the overlap's paths", "shard", i, "err", err)
		}
	}
}

// everyonesFile is whether a path is the wiring or a register every line
// edits for its own part: its owner keeps the form, not each entry.
func everyonesFile(p string) bool {
	switch p {
	case "config/domain-ownership.json", "console/domain-ownership.json", "config/catalog-index.json", "config/actions-catalog.json",
		"lobby/ui-blocks.json", "lobby/page-logic.json", "api/internal/mcp/tools.json", "agent-config/TECH_DEBT.md", "agent-config/charters/seats.yaml",
		"lobby/src/pages/brief/blockModules.ts", "mcp/platform/src/stdioToolNames.ts", "mcp/platform/naming.json",
		"ui-blocks.json", "page-logic.json", "src/pages/brief/blockModules.ts",
		"agent-config/CAPABILITIES.md", "agent-config/RATCHETS.md", "agent-config/charters/README.md", "docs/AGENT_FLOWS.md":
		return true
	}
	dir, base := path.Split(p)
	if base == "ports.go" && strings.HasSuffix(dir, "/assembly/") {
		return true
	}
	switch dir {
	case "mcp/platform/src/":
		return strings.HasPrefix(base, "register")
	case "api/internal/server/":
		return strings.HasPrefix(base, "mount_") || strings.HasPrefix(base, "agentrtapi_") || strings.HasPrefix(base, "routes_unregistered_") ||
			strings.HasSuffix(base, "_wire.go") || base == "route_reach_check_test.go"
	case "api/internal/server/testdata/":
		return strings.HasPrefix(base, "route_") || base == "collector_route_surface.txt"
	}
	return false
}

const keptBlockFiles = "ui-block-files"

// briefDirOf is where the brief's page modules live, beside the registry
// file: lobby/ui-blocks.json in bifrost-platform until the Lobby moved to a
// repository of its own, ui-blocks.json at that one's root (m_01M9MP91FA).
func briefDirOf(registry string) string {
	return path.Join(path.Dir(registry), "src/pages/brief") + "/"
}

var defineBlocks = regexp.MustCompile(`defineBlocks\(([^)]*)\)`)
var quotedID = regexp.MustCompile(`'([a-z0-9-]+)'`)

// keepBlockFiles keeps which lines' blocks each file of the brief's pages
// defines (defineBlocks), with the file's test, by the registry's line.
func (s *Scanner) keepBlockFiles(t Tree, registry string, blocks []UIBlock) {
	briefDir := briefDirOf(registry)
	lineOf := map[string]string{}
	for _, b := range blocks {
		lineOf[b.ID] = b.Line
	}
	out := map[string][]string{}
	for _, f := range t.Files {
		dir, base := path.Split(f)
		stem, ts := strings.CutSuffix(base, ".ts")
		if dir != briefDir || !ts || stem == "blockRegistry" {
			continue
		}
		raw, ok, err := t.Read(f)
		if err != nil || !ok {
			return
		}
		seen := map[string]bool{}
		var lines []string
		for _, m := range defineBlocks.FindAllSubmatch(raw, -1) {
			for _, id := range quotedID.FindAllSubmatch(m[1], -1) {
				if l := lineOf[string(id[1])]; l != "" && !seen[l] {
					seen[l] = true
					lines = append(lines, l)
				}
			}
		}
		if len(lines) == 0 {
			continue
		}
		short := strings.TrimSuffix(strings.TrimSuffix(stem, "s"), "Block")
		for _, p := range []string{f, dir + "__tests__/" + stem + ".test.ts", dir + "__tests__/" + short + ".test.ts"} {
			out[p] = lines
		}
	}
	if raw, err := json.Marshal(out); err == nil {
		if err := s.kept().Write(keptBlockFiles, raw); err != nil {
			slog.Warn("catalog: keep the blocks' files", "err", err)
		}
	}
}

// blockFiles are the kept files (repo:path) and the lines whose blocks they
// define; empty before a scan kept them.
func (s *Scanner) blockFiles() map[string][]string {
	k, ok := s.UIBlocks()
	raw, err := s.kept().Read(keptBlockFiles)
	var files map[string][]string
	if !ok || err != nil || raw == nil || json.Unmarshal(raw, &files) != nil {
		return nil
	}
	out := make(map[string][]string, len(files))
	for p, l := range files {
		out[k.Repo+":"+p] = l
	}
	return out
}

// ownPart is whether a path in another domain is the seat's own part of it:
// a block of its line, or its own card.
func ownPart(seat, repo, p string, blockLines map[string][]string) bool {
	if seat == "" {
		return false
	}
	if p == "agent-config/charters/cards/"+seat+".yaml" {
		return true
	}
	for _, l := range blockLines[repo+":"+p] {
		if l == seat {
			return true
		}
	}
	return false
}

const keptOverlapSum = "overlap-sum"

// keptOverlapDoc is the last whole answer, served after a restart until the
// first build there is done (loadKeptLocked).
const keptOverlapDoc = "overlap-doc"

// keepOverlapDoc keeps a whole answer for the next restart.
func (s *Scanner) keepOverlapDoc(o Overlap) {
	raw, err := json.Marshal(o)
	if err == nil {
		err = s.kept().Write(keptOverlapDoc, raw)
	}
	if err != nil {
		slog.Warn("catalog: keep the overlap's answer", "err", err)
	}
}

// overlapSumStale is how old the kept sum may be before S21 is not measured.
const overlapSumStale = 24 * time.Hour

// overlapSum is what S21 reads of the newest whole overlap answer.
type overlapSum struct {
	At    time.Time `json:"at"`
	Files int       `json:"files"`
	Out   int       `json:"out"`
	// Top are the largest "seat in domain: files", largest first.
	Top []string `json:"top"`
}

func (s *Scanner) keepOverlapSum(o Overlap) {
	type cross struct {
		name  string
		files int
	}
	by := map[string]int{}
	for _, x := range o.Sessions {
		for _, t := range x.Touched {
			by[x.Seat+" in "+t.Domain] += t.Files
		}
	}
	var all []cross
	for n, f := range by {
		all = append(all, cross{n, f})
	}
	sort.Slice(all, func(i, j int) bool {
		if all[i].files != all[j].files {
			return all[i].files > all[j].files
		}
		return all[i].name < all[j].name
	})
	k := overlapSum{At: o.ReadAt, Files: o.Totals.Files, Out: o.Totals.OutOfDomainFiles}
	for _, c := range all[:min(len(all), 5)] {
		k.Top = append(k.Top, fmt.Sprintf("%s: %d", c.name, c.files))
	}
	if raw, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptOverlapSum, raw); err != nil {
			slog.Warn("catalog: keep the overlap's sum", "err", err)
		}
	}
}

// outOfDomainRow (S21): the share of the files the lines changed that are
// another domain's, in percent. Target 5, not 0: a change to a contract
// takes its callers along (m_01M9FA3FQA).
func (s *Scanner) outOfDomainRow() CapStandard {
	r := CapStandard{ID: "S21", Title: "files the lines changed in another domain in 7 days, in percent", Target: 5}
	var k overlapSum
	raw, err := s.kept().Read(keptOverlapSum)
	if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil || k.Files == 0 || s.now().Sub(k.At) > overlapSumStale {
		r.Why = "the sessions' changes were not read whole in the last day"
		return r
	}
	n := percent(float64(k.Out) / float64(k.Files))
	r.Value, r.Measured, r.Of, r.OfWhat = &n, true, &k.Files, "files changed"
	r.Why = fmt.Sprintf("%d of %d files; %s", k.Out, k.Files, joinWhy(k.Top))
	return r
}
