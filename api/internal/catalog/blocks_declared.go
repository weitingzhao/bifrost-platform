package catalog

import (
	"encoding/json"
	"log/slog"
	"regexp"
	"sort"
	"strings"
)

// The registry's other side (ZONE-2 s2): the block ids the Lobby's and the Console's modules
// declare they draw, one top-level defineBlocks('id', …) call each. Kept from
// the registry's own repository each round, the ids of each file with the
// blob it was read at, so a round reads again only the files whose blob
// moved; a round with nothing new under the declarations' directory reads
// nothing.

const keptUIDeclared = "ui-blocks-declared"

// uiDeclaredDir is where the modules that draw blocks live, beside the
// registry file (lobby/ui-blocks.json declares lobby/src); consoleDir is
// where the Ops Console's do, another application (order.md, row 4).
const (
	uiDeclaredDir = "src/"
	consoleDir    = "console/src/"
)

var (
	uiDefine  = regexp.MustCompile(`defineBlocks\(([^)]*)\)`)
	uiLiteral = regexp.MustCompile(`['"]([^'"]+)['"]`)
	uiTest    = regexp.MustCompile(`(__tests__|__fixtures__|\.test\.|\.spec\.)`)
)

type declaredFile struct {
	Blob string   `json:"blob"`
	IDs  []string `json:"ids,omitempty"`
}

type keptDeclared struct {
	Commit string                  `json:"commit"`
	Dir    string                  `json:"dir"`
	Files  map[string]declaredFile `json:"files"`
}

// keepUIDeclared keeps the declared ids when repo holds the registry. A tree
// that gives no blob ids reads every file; a file that cannot be read keeps
// nothing this round (its ids would read as gone).
func (s *Scanner) keepUIDeclared(repo string, t Tree) {
	src, file, ok := s.classSource("ui-block")
	if !ok || src != repo {
		return
	}
	dir := file[:strings.LastIndex(file, "/")+1] + uiDeclaredDir
	var before keptDeclared
	if raw, err := s.kept().Read(keptUIDeclared); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &before)
	}
	k := keptDeclared{Commit: t.Commit, Dir: dir, Files: map[string]declaredFile{}}
	moved := before.Dir != dir
	for _, f := range t.Files {
		if !(strings.HasPrefix(f, dir) || strings.HasPrefix(f, consoleDir)) || !(strings.HasSuffix(f, ".ts") || strings.HasSuffix(f, ".tsx")) || uiTest.MatchString(f) {
			continue
		}
		blob := ""
		if t.Blob != nil {
			blob = t.Blob(f)
		}
		if was, ok := before.Files[f]; ok && blob != "" && was.Blob == blob {
			k.Files[f] = was
			continue
		}
		moved = true
		raw, found, err := t.Read(f)
		if err != nil {
			slog.Warn("catalog: declared blocks not kept, a file not read", "file", f, "err", err)
			return
		}
		if !found {
			continue
		}
		d := declaredFile{Blob: blob}
		for _, m := range uiDefine.FindAllSubmatch(raw, -1) {
			for _, id := range uiLiteral.FindAllSubmatch(m[1], -1) {
				d.IDs = append(d.IDs, string(id[1]))
			}
		}
		k.Files[f] = d
	}
	if !moved && len(k.Files) == len(before.Files) && before.Commit != "" {
		return
	}
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptUIDeclared, out); err != nil {
			slog.Warn("catalog: keep declared blocks", "err", err)
		}
	}
}

// uiChecks compares the registry with the declarations: class ui-block, the
// ids declared and not registered, and registered and declared nowhere;
// class ui-product, the products none of whose blocks any module declares,
// and the products naming a block the registry lacks.
func (s *Scanner) uiChecks() []ClassCheck {
	block := ClassCheck{Class: "ui-block", NotRegistered: []string{}, NotLive: []string{}}
	product := ClassCheck{Class: "ui-product", NotRegistered: []string{}, NotLive: []string{}, Problems: []string{}}
	reg, ok := s.UIBlocks()
	if !ok || reg.Error != "" {
		block.Note, product.Note = "no scan has kept the block registry yet", "no scan has kept the block registry yet"
		if reg.Error != "" {
			block.Note, product.Note = "the registry "+reg.Error, "the registry "+reg.Error
		}
		return []ClassCheck{block, product}
	}
	raw, err := s.kept().Read(keptUIDeclared)
	var k keptDeclared
	if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
		block.Note, product.Note = "no scan has kept the declared blocks yet", "no scan has kept the declared blocks yet"
		return []ClassCheck{block, product}
	}
	declared := map[string]string{} // id -> the first file declaring it
	files := make([]string, 0, len(k.Files))
	for f := range k.Files {
		files = append(files, f)
	}
	sort.Strings(files)
	for _, f := range files {
		for _, id := range k.Files[f].IDs {
			if _, ok := declared[id]; !ok {
				declared[id] = f
			}
		}
	}
	registered := map[string]bool{}
	for _, b := range reg.Blocks {
		registered[b.ID] = true
		if _, ok := declared[b.ID]; !ok {
			block.NotLive = append(block.NotLive, b.ID)
		}
	}
	for id, f := range declared {
		if !registered[id] {
			block.NotRegistered = append(block.NotRegistered, id+" ("+f+")")
		}
	}
	sort.Strings(block.NotRegistered)
	sort.Strings(block.NotLive)
	block.Measured, block.Registered, block.Live = true, len(reg.Blocks), len(declared)

	live := 0
	for _, p := range reg.Products {
		drawn := false
		for _, id := range p.Blocks {
			if !registered[id] {
				product.Problems = append(product.Problems, p.ID+": block "+id+" is not registered")
			}
			if _, ok := declared[id]; ok {
				drawn = true
			}
		}
		if drawn {
			live++
		} else {
			product.NotLive = append(product.NotLive, p.ID)
		}
	}
	sort.Strings(product.NotLive)
	product.Measured, product.Registered, product.Live = true, len(reg.Products), live
	return []ClassCheck{block, product}
}
