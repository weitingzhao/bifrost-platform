package catalog

import (
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"
)

// One index to search the map by (ISSUE-114): every domain, the tasks it
// says it is for, its contract's entries (routes, events, commands, go
// surface, shared storage...), each seat, and each page and block of the UI
// registry, as one flat list of hits. A page's search box reads it; where a
// hit leads is its url (pages and blocks) or its domain. Built from what the
// scan kept; nothing is listed at request time.

// SearchHit is one entry of the index.
type SearchHit struct {
	// Kind: domain, task, seat, page, block, or a contract form as the
	// table writes it (request_response, events, commands, go_surface...).
	Kind   string `json:"kind"`
	ID     string `json:"id"`
	Title  string `json:"title,omitempty"`
	Domain string `json:"domain,omitempty"`
	URL    string `json:"url,omitempty"`
	// Text is what else the hit is found by (a domain's about, a task's
	// tools, a block's answers).
	Text string `json:"text,omitempty"`
}

// SearchResult is GET /catalog/search.
type SearchResult struct {
	Version int         `json:"version"`
	Q       string      `json:"q"`
	Hits    []SearchHit `json:"hits"`
	// Total is how many entries match; Hits holds the first Limit of them.
	Total int    `json:"total"`
	Limit int    `json:"limit"`
	Note  string `json:"note,omitempty"`
}

// searchIndex is the whole index from the kept table, roster and registry.
func (s *Scanner) searchIndex() ([]SearchHit, string) {
	var out []SearchHit
	var missing []string
	if k, ok := s.keptSections(); ok {
		var rows []struct {
			domainRow
			Name string `json:"name"`
		}
		_ = json.Unmarshal(k.Domains, &rows)
		for _, d := range rows {
			self := s.selfOf(d.ID)
			if d.About == "" && self != nil && self.Doc != nil {
				d.About, _ = self.Doc["about"].(string)
			}
			out = append(out, SearchHit{Kind: "domain", ID: d.ID, Title: d.Name, Domain: d.ID, Text: d.About})
			for _, t := range append(d.Tasks, selfTasks(self)...) {
				out = append(out, SearchHit{Kind: "task", ID: t.Task, Domain: d.ID, Text: strings.TrimSpace(strings.Join(t.Use, " ") + " " + t.Note)})
			}
			out = append(out, contractHits(d.ID, d.Contracts)...)
		}
	} else {
		missing = append(missing, "the ownership table")
	}
	if doc := s.Seats(); len(doc.Seats) > 0 {
		for _, st := range doc.Seats {
			if st.Ended != "" {
				continue
			}
			title := st.Title
			if title == "" {
				title = st.Name
			}
			out = append(out, SearchHit{Kind: "seat", ID: st.Seat, Title: title, Domain: st.Domain, Text: strings.TrimSpace(st.Name + " " + st.DomainName)})
		}
	} else {
		missing = append(missing, "the seat roster")
	}
	if b, ok := s.UIBlocks(); ok {
		for _, p := range b.Products {
			out = append(out, SearchHit{Kind: "page", ID: p.ID, Title: p.Name, Domain: p.Owner, URL: p.URL, Text: strings.TrimSpace(p.Answers + " " + strings.Join(p.Ask, " "))})
		}
		for _, x := range b.Blocks {
			out = append(out, SearchHit{Kind: "block", ID: x.ID, Title: x.Name, Domain: x.Owner, URL: x.URL, Text: strings.TrimSpace(x.Answers + " " + strings.Join(x.Ask, " "))})
		}
	} else {
		missing = append(missing, "the UI block registry")
	}
	note := ""
	if len(missing) > 0 {
		note = "not scanned yet: " + strings.Join(missing, ", ")
	}
	return out, note
}

// contractHits are a domain's contract entries, each form as the table
// writes it: an entry is named by its id, name, type, table or stream, and a
// route by its method and path.
func contractHits(domain string, raw json.RawMessage) []SearchHit {
	var forms map[string]json.RawMessage
	if json.Unmarshal(raw, &forms) != nil {
		return nil
	}
	var out []SearchHit
	for form, list := range forms {
		var entries []map[string]any
		if json.Unmarshal(list, &entries) != nil {
			continue
		}
		for _, e := range entries {
			str := func(k string) string { v, _ := e[k].(string); return v }
			id := ""
			for _, k := range []string{"id", "name", "type", "table", "stream", "subject", "package", "path"} {
				if id = str(k); id != "" {
					break
				}
			}
			if m, p := str("method"), str("path"); p != "" && m != "" {
				id = m + " " + p
			}
			if id == "" {
				continue
			}
			text := strings.TrimSpace(strings.Join(nonEmpty(str("kind"), str("route"), str("handler"), str("address"), str("why")), " "))
			out = append(out, SearchHit{Kind: form, ID: id, Domain: domain, Text: text})
		}
	}
	return out
}

// Search finds the hits holding every word of q in their kind, id, title,
// domain or text (case ignored), best first: an id equal to q, then an id
// or title holding q whole, then the rest; an empty q is the whole index.
func (s *Scanner) Search(q string, limit int) SearchResult {
	all, note := s.searchIndex()
	lq := strings.ToLower(strings.TrimSpace(q))
	words := strings.Fields(lq)
	type scored struct {
		h    SearchHit
		rank int
	}
	var found []scored
	for _, h := range all {
		text := strings.ToLower(h.Kind + " " + h.ID + " " + h.Title + " " + h.Domain + " " + h.Text)
		all := true
		for _, w := range words {
			if !strings.Contains(text, w) {
				all = false
				break
			}
		}
		if !all {
			continue
		}
		rank := 2
		id, title := strings.ToLower(h.ID), strings.ToLower(h.Title)
		switch {
		case lq != "" && (id == lq || title == lq):
			rank = 0
		case lq != "" && (strings.Contains(id, lq) || strings.Contains(title, lq)):
			rank = 1
		}
		found = append(found, scored{h, rank})
	}
	sort.SliceStable(found, func(i, j int) bool {
		if found[i].rank != found[j].rank {
			return found[i].rank < found[j].rank
		}
		if found[i].h.Kind != found[j].h.Kind {
			return found[i].h.Kind < found[j].h.Kind
		}
		return found[i].h.ID < found[j].h.ID
	})
	out := SearchResult{Version: Version, Q: q, Hits: []SearchHit{}, Total: len(found), Limit: limit, Note: note}
	for i := 0; i < len(found) && i < limit; i++ {
		out.Hits = append(out.Hits, found[i].h)
	}
	return out
}

// SearchRoute is GET /catalog/search?q=…&limit=…: q words to find (none:
// the whole index), limit at most 5000 hits (default 50).
type SearchRoute struct{ Scanner *Scanner }

func (rt SearchRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	if len(q) > 200 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "q is a few words, at most 200 characters"})
		return
	}
	limit := 50
	if v := r.URL.Query().Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 5000 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "limit is 1 to 5000"})
			return
		}
		limit = n
	}
	writeJSON(w, http.StatusOK, rt.Scanner.Search(q, limit))
}
