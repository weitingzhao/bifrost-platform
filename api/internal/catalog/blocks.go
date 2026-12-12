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
	ID      string `json:"id"`
	Product string `json:"product"`
	Kind    string `json:"kind"`
	// Class is the kind of question it answers (Classes); Home the domain it
	// is counted in when that is not its line's, "" when it says none.
	Class string  `json:"class,omitempty"`
	Home  *string `json:"home,omitempty"`
	// Families are the widget families it can be drawn in (S, M, L, XL; S
	// always: the lobby and the summary strip read it). bifrost-ui
	// docs/VISUAL-LANGUAGE.md, Widgets.
	Families     []string          `json:"families"`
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
	// Summary is the block's summary form (its card): what its one number,
	// sentence, state and exceptions are, the reads they come from, its chart
	// and the size it asks for. Absent: the block has no summary form yet.
	Summary *UISummary `json:"summary,omitempty"`
}

// UISummary says a block's card in words; the Console works the card out.
type UISummary struct {
	Main       string   `json:"main"`
	Say        string   `json:"say"`
	State      string   `json:"state"`
	Exceptions string   `json:"exceptions"`
	Reads      []string `json:"reads"`
	Chart      string   `json:"chart"`
	Size       string   `json:"size"`
}

// UIPreset is a named run of blocks in their summary form, opened by
// preset=<id> on #brief; an agent may put its own run together with
// b=<block>@s,…
type UIPreset struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Answers string   `json:"answers"`
	URL     string   `json:"url"`
	Owner   string   `json:"owner"`
	Line    string   `json:"line,omitempty"`
	Blocks  []string `json:"blocks"`
}

// UIClass is a kind of question every block answers one of, and the words a
// person asks it in.
type UIClass struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Asks  string   `json:"asks"`
	Heard []string `json:"heard,omitempty"`
}

// UIDomain is a domain the pages list: the words that name it, the seats that
// work on it and the preset that is its summary page.
type UIDomain struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Heard  []string `json:"heard,omitempty"`
	Seats  []string `json:"seats,omitempty"`
	Preset string   `json:"preset,omitempty"`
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
	Classes  []UIClass           `json:"classes,omitempty"`
	Domains  []UIDomain          `json:"domains,omitempty"`
	Products []UIProduct         `json:"products"`
	Presets  []UIPreset          `json:"presets,omitempty"`
	// Whole are the seats whose page is the lobby whole, not one domain's.
	Whole  []string  `json:"whole,omitempty"`
	Blocks []UIBlock `json:"blocks"`
	// RoutesNoBlock are the routes the registry says need no block. Kept for
	// the capabilities, which serve each on its route; the registry read
	// leaves them out.
	RoutesNoBlock []UIRouteNoBlock `json:"routes_no_block,omitempty"`
}

// UIRouteNoBlock is a route that needs no block, and why.
type UIRouteNoBlock struct {
	Route string `json:"route"`
	Why   string `json:"why"`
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
			Classes  []UIClass           `json:"classes"`
			Domains  []UIDomain          `json:"domains"`
			Products []UIProduct         `json:"products"`
			Presets  []UIPreset          `json:"presets"`
			Blocks   []UIBlock           `json:"blocks"`
			NoBlock  []UIRouteNoBlock    `json:"routes_no_block"`
		}
		if err := json.Unmarshal(raw, &doc); err != nil {
			k.Error = "does not parse: " + err.Error()
		} else {
			k.Layers, k.Classes, k.Domains = doc.Layers, doc.Classes, doc.Domains
			k.Products, k.Presets, k.Blocks = doc.Products, doc.Presets, doc.Blocks
			k.RoutesNoBlock = doc.NoBlock
			s.keepBlockFiles(t, file, doc.Blocks)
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
	k.RoutesNoBlock = nil
	q := r.URL.Query()
	writeJSON(w, http.StatusOK, k.narrow(q.Get("id"), q.Get("product"), q.Get("ask")))
}

// PageOf is the address of a seat's own page: the lobby at the domain its
// seat works on, else the inviter's; the whole lobby for a seat registered so;
// the seat's Board when no domain names it, found then being false.
func (k UIBlocks) PageOf(seat string, inviters ...string) (page string, found bool) {
	for _, one := range append([]string{seat}, inviters...) {
		for _, w := range k.Whole {
			if w == one {
				return "#brief", true
			}
		}
		for _, d := range k.Domains {
			for _, s := range d.Seats {
				stem, wild := strings.CutSuffix(s, "*")
				if one == "" || (s != one && (!wild || !strings.HasPrefix(one, stem))) {
					continue
				}
				for _, p := range k.Presets {
					if p.ID == d.Preset && d.Preset != "" {
						return strings.TrimSuffix(strings.Split(p.URL, "<")[0], "&line="), true
					}
				}
				return "#brief?at=" + d.ID, true
			}
		}
	}
	return "#brief?preset=plan&line=" + seat, false
}

func (k UIBlocks) narrow(id, product, ask string) UIBlocks {
	if id == "" && product == "" && ask == "" {
		return k
	}
	words := strings.ToLower(strings.TrimSpace(ask))
	out := k
	out.Products, out.Presets, out.Blocks = []UIProduct{}, nil, []UIBlock{}
	for _, p := range k.Products {
		if p.ID == id {
			product = p.ID
		}
	}
	// A preset's id brings the preset and its blocks; a block id brings the presets it is in.
	inPreset := map[string]bool{}
	for _, p := range k.Presets {
		has := false
		for _, b := range p.Blocks {
			has = has || b == id
		}
		if p.ID == id || has || (words != "" && matches(words, p.Name, p.Answers, nil)) {
			out.Presets = append(out.Presets, p)
		}
		if p.ID == id {
			for _, b := range p.Blocks {
				inPreset[b] = true
			}
		}
	}
	for _, p := range k.Products {
		if (product != "" && p.ID == product) || (words != "" && matches(words, p.Name, p.Answers, p.Ask)) {
			out.Products = append(out.Products, p)
		}
	}
	for _, b := range k.Blocks {
		switch {
		case id != "" && b.ID == id,
			inPreset[b.ID],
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
