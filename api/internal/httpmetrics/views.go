package httpmetrics

import (
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
)

// Reads of the Console's pages and of #brief blocks (ledger 8-3-metrics/I18): the reader names the read in
// X-Bifrost-View on exactly one of the requests it makes for it, and two counters keep it:
//
//	brief_block_reads_total{block,harness}   one per block a get_brief call or a #brief page load named
//	console_page_views_total{page,format}    one per page opened (format "page") or read as text ("text")
//
// get_brief fans out into many platform requests, so mcp_tool_calls_total cannot say which blocks were read;
// the caller says it once. Like the tool headers, the header is a claim: it is a reading only and decides nothing.
//
// Labels stay bounded without a list kept here: a name is [a-z][a-z0-9-]{0,39}, and the first viewLabelCap
// distinct names of each label are kept; a later or malformed one is "other". harness is claude or codex from
// X-Bifrost-Harness, "console" when the header is absent (a browser), else "other".
const (
	viewHeader      = "X-Bifrost-View"
	viewLabelCap    = 64
	viewHeaderLimit = 1 << 10
	viewMaxBlocks   = 20
)

var viewName = regexp.MustCompile(`^[a-z][a-z0-9-]{0,39}$`)

var viewFormats = map[string]bool{"page": true, "text": true}

type blockReadKey struct{ block, harness string }
type pageViewKey struct{ page, format string }

type views struct {
	mu     sync.Mutex
	blocks map[blockReadKey]*atomic.Uint64
	pages  map[pageViewKey]*atomic.Uint64
	names  map[string]map[string]bool // label -> names admitted
}

// admit returns name when it is well formed and among the first viewLabelCap of its label, else "other".
func (v *views) admit(label, name string) string {
	if !viewName.MatchString(name) {
		return otherLabel
	}
	if v.names == nil {
		v.names = map[string]map[string]bool{}
	}
	set := v.names[label]
	if set == nil {
		set = map[string]bool{}
		v.names[label] = set
	}
	if !set[name] {
		if len(set) >= viewLabelCap {
			return otherLabel
		}
		set[name] = true
	}
	return name
}

// viewPost is one read, as X-Bifrost-View names it.
type viewPost struct {
	Page   string
	Format string
	Blocks []string
}

// record files one read: a page view, and one read per distinct block it names.
func (v *views) record(p viewPost, harness string) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.blocks == nil {
		v.blocks = map[blockReadKey]*atomic.Uint64{}
		v.pages = map[pageViewKey]*atomic.Uint64{}
	}
	pk := pageViewKey{v.admit("page", p.Page), p.Format}
	if v.pages[pk] == nil {
		v.pages[pk] = new(atomic.Uint64)
	}
	v.pages[pk].Add(1)
	seen := map[string]bool{}
	for _, b := range p.Blocks {
		if seen[b] {
			continue
		}
		seen[b] = true
		bk := blockReadKey{v.admit("block", b), harness}
		if v.blocks[bk] == nil {
			v.blocks[bk] = new(atomic.Uint64)
		}
		v.blocks[bk].Add(1)
	}
}

// recordView files the read a request names in X-Bifrost-View, "page=<name>; format=page|text[; blocks=<a,b>]";
// a request without the header, or with one that is not one read, counts nothing.
func (m *Metrics) recordView(r *http.Request) {
	raw := strings.TrimSpace(r.Header.Get(viewHeader))
	if raw == "" || len(raw) > viewHeaderLimit {
		return
	}
	var p viewPost
	for _, part := range strings.Split(raw, ";") {
		k, v, ok := strings.Cut(strings.TrimSpace(part), "=")
		if !ok {
			return
		}
		switch strings.TrimSpace(k) {
		case "page":
			p.Page = strings.TrimSpace(v)
		case "format":
			p.Format = strings.TrimSpace(v)
		case "blocks":
			for _, b := range strings.Split(v, ",") {
				if b = strings.TrimSpace(b); b != "" {
					p.Blocks = append(p.Blocks, b)
				}
			}
		default:
			return
		}
	}
	if p.Page == "" || !viewFormats[p.Format] || len(p.Blocks) > viewMaxBlocks {
		return
	}
	harness := strings.TrimSpace(r.Header.Get(harnessHeader))
	switch {
	case harness == "":
		harness = "console"
	case !harnesses[harness]:
		harness = otherLabel
	}
	m.views.record(p, harness)
}

func (v *views) write(b *strings.Builder) {
	v.mu.Lock()
	type blockRow struct {
		k blockReadKey
		n uint64
	}
	type pageRow struct {
		k pageViewKey
		n uint64
	}
	blocks := make([]blockRow, 0, len(v.blocks))
	for k, c := range v.blocks {
		blocks = append(blocks, blockRow{k, c.Load()})
	}
	pages := make([]pageRow, 0, len(v.pages))
	for k, c := range v.pages {
		pages = append(pages, pageRow{k, c.Load()})
	}
	v.mu.Unlock()
	sort.Slice(blocks, func(i, j int) bool {
		if blocks[i].k.block != blocks[j].k.block {
			return blocks[i].k.block < blocks[j].k.block
		}
		return blocks[i].k.harness < blocks[j].k.harness
	})
	sort.Slice(pages, func(i, j int) bool {
		if pages[i].k.page != pages[j].k.page {
			return pages[i].k.page < pages[j].k.page
		}
		return pages[i].k.format < pages[j].k.format
	})
	b.WriteString("# HELP brief_block_reads_total #brief blocks read, by block and harness (posted by the reader).\n# TYPE brief_block_reads_total counter\n")
	for _, r := range blocks {
		fmt.Fprintf(b, "brief_block_reads_total{block=%q,harness=%q} %d\n", r.k.block, r.k.harness, r.n)
	}
	b.WriteString("# HELP console_page_views_total Console pages opened (format page) or read as text (format text), posted by the reader.\n# TYPE console_page_views_total counter\n")
	for _, r := range pages {
		fmt.Fprintf(b, "console_page_views_total{page=%q,format=%q} %d\n", r.k.page, r.k.format, r.n)
	}
}
