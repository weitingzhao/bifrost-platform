package catalog

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"log/slog"
	"path"
	"strings"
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
		"console/ui-blocks.json", "console/page-logic.json", "api/internal/mcp/tools.json", "agent-config/TECH_DEBT.md", "agent-config/charters/seats.yaml":
		return true
	}
	dir, base := path.Split(p)
	switch dir {
	case "api/internal/server/":
		return strings.HasPrefix(base, "mount_") || strings.HasSuffix(base, "_wire.go")
	case "api/internal/server/testdata/":
		return strings.HasPrefix(base, "route_")
	}
	return false
}
