package catalog

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

// The block registry (ZONE-2 s2): every block and product the Console draws,
// read from the file the index names for class ui-block (one source for
// ui-block and ui-product) each round, kept, and served from what was kept.
// A request never reads the file or Gitea.

const keptUIBlocks = "ui-blocks"

// UIBlock is one block of the registry: a section of a page or a whole-screen
// scene. Owner is a domain id of the ownership table, Line the seat that
// keeps its words, Views the ways besides a table it can be drawn (view=).
// Shows is the data layer it draws (<scheme>.<layer>, the schemes in Layers),
// Within the block it sits in on its page (null: the product's top).
type UIBlock struct {
	ID           string            `json:"id"`
	Product      string            `json:"product"`
	Kind         string            `json:"kind"`
	Name         string            `json:"name"`
	Answers      string            `json:"answers"`
	Ask          []string          `json:"ask"`
	AskSource    string            `json:"ask_source"`
	URL          string            `json:"url"`
	Owner        string            `json:"owner"`
	Line         string            `json:"line,omitempty"`
	Reads        []string          `json:"reads"`
	Params       map[string]any    `json:"params,omitempty"`
	Views        []string          `json:"views,omitempty"`
	Shows        string            `json:"shows,omitempty"`
	Within       *string           `json:"within"`
	ConfusedWith map[string]string `json:"confused_with,omitempty"`
}

// UIProduct is one whole page: its blocks in the order it draws them.
type UIProduct struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Answers   string   `json:"answers"`
	Ask       []string `json:"ask"`
	AskSource string   `json:"ask_source"`
	URL       string   `json:"url"`
	Owner     string   `json:"owner"`
	Line      string   `json:"line,omitempty"`
	Shows     string   `json:"shows,omitempty"`
	Blocks    []string `json:"blocks"`
}

// UILayers is one scheme of data layers: each layer's parent (null at the
// top), and where the order comes from.
type UILayers struct {
	Source  string             `json:"source"`
	Parents map[string]*string `json:"parents"`
}

// UIBlocks is GET /catalog/ui-blocks: the registry as the last scan read it.
type UIBlocks struct {
	Repo     string              `json:"repo"`
	File     string              `json:"file"`
	Commit   string              `json:"commit"`
	At       time.Time           `json:"at"`
	Error    string              `json:"error,omitempty"`
	Layers   map[string]UILayers `json:"layers,omitempty"`
	Products []UIProduct         `json:"products"`
	Blocks   []UIBlock           `json:"blocks"`
}

// keepUIBlocks keeps the registry when repo holds the index's class ui-block.
// A file gone from main or one that does not parse is kept as an error with
// no entries, so the read says so instead of serving an old list.
func (s *Scanner) keepUIBlocks(repo string, t Tree) {
	src, file, ok := s.classSource("ui-block")
	if !ok || src != repo {
		return
	}
	raw, found, err := t.Read(file)
	if err != nil {
		return
	}
	k := UIBlocks{Repo: repo, File: file, Commit: t.Commit, At: s.now().UTC(), Products: []UIProduct{}, Blocks: []UIBlock{}}
	if !found {
		k.Error = "not on main"
	} else {
		var doc struct {
			Layers   map[string]UILayers `json:"layers"`
			Products []UIProduct         `json:"products"`
			Blocks   []UIBlock           `json:"blocks"`
		}
		if err := json.Unmarshal(raw, &doc); err != nil {
			k.Error = "does not parse: " + err.Error()
		} else {
			k.Layers, k.Products, k.Blocks = doc.Layers, doc.Products, doc.Blocks
		}
	}
	if out, err := json.Marshal(k); err == nil {
		_ = s.kept().Write(keptUIBlocks, out)
	}
}

// UIBlocks is the registry as the last scan read it; ok is false before the
// first scan that read it.
func (s *Scanner) UIBlocks() (UIBlocks, bool) {
	b, err := s.kept().Read(keptUIBlocks)
	if err != nil || b == nil {
		return UIBlocks{}, false
	}
	var k UIBlocks
	if json.Unmarshal(b, &k) != nil {
		return UIBlocks{}, false
	}
	return k, true
}

// UIBlocksRoute serves GET /catalog/ui-blocks. Narrowed by id (a block's or a
// product's: a product brings its blocks), product, or ask (words found in a
// block's ask, name or answers, case ignored); with none, the whole registry.
type UIBlocksRoute struct{ Scanner *Scanner }

func (rt UIBlocksRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	k, ok := rt.Scanner.UIBlocks()
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_scanned", "message": "the block registry has not been scanned yet"})
		return
	}
	q := r.URL.Query()
	writeJSON(w, http.StatusOK, k.narrow(q.Get("id"), q.Get("product"), q.Get("ask")))
}

func (k UIBlocks) narrow(id, product, ask string) UIBlocks {
	if id == "" && product == "" && ask == "" {
		return k
	}
	out := k
	out.Products, out.Blocks = []UIProduct{}, []UIBlock{}
	for _, p := range k.Products {
		if p.ID == id {
			product = p.ID
		}
	}
	words := strings.ToLower(strings.TrimSpace(ask))
	for _, p := range k.Products {
		if (product != "" && p.ID == product) || (words != "" && matches(words, p.Name, p.Answers, p.Ask)) {
			out.Products = append(out.Products, p)
		}
	}
	for _, b := range k.Blocks {
		switch {
		case id != "" && b.ID == id,
			product != "" && b.Product == product,
			words != "" && matches(words, b.Name, b.Answers, b.Ask):
			out.Blocks = append(out.Blocks, b)
		}
	}
	return out
}

func matches(words, name, answers string, ask []string) bool {
	for _, s := range append([]string{name, answers}, ask...) {
		if strings.Contains(strings.ToLower(s), words) {
			return true
		}
	}
	return false
}
