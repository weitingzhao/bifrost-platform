package ledger

import (
	"bufio"
	"bytes"
	"context"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
)

// The lines' technical debt (10-cockpit/I16). The debts live in one file,
// bifrost-trade-infra agent-config/TECH_DEBT.md (LAW-9); each TD-n entry names
// the domain that pays it in its 「领域」 line (the file's head, item 6). The
// map reads the file each round; the ledger cuts it by line: a line owns the
// debts of its seat's domains. Read-only, nothing is stored.

// DebtSource is the debt file as the map last read it. Ages are when each
// entry first appeared, as the map's walk of the file's history keeps them
// (nil until the first walk is complete); AgesHead is the walk's last commit.
type DebtSource struct {
	Text     []byte
	Repo     string
	Path     string
	Commit   string
	At       time.Time
	Ages     map[string]DebtAge
	AgesHead string
}

// DebtAge is the commit that added a debt and its committer time.
type DebtAge struct {
	Commit string    `json:"commit"`
	At     time.Time `json:"at"`
}

// Debt is what the debt reads stand on; either func nil reads "not measured".
type Debt struct {
	// Source answers the debt file; ok false while the map has not read it.
	Source func(ctx context.Context) (src DebtSource, ok bool, err error)
	// Domains answers each line's (seat id's) domain ids, from the roster.
	Domains func() map[string][]string
}

// DebtEntry is one TD-n entry: the head and the first line of each part.
type DebtEntry struct {
	ID       string `json:"id"`
	Priority string `json:"priority,omitempty"`
	Title    string `json:"title"`
	// State is one of the file's states (未开始, 在做, 观察中, 待你签收), or
	// empty when the entry's 状态 line starts with another word.
	State    string `json:"state,omitempty"`
	Domain   string `json:"domain,omitempty"`
	Evidence string `json:"evidence,omitempty"`
	Fix      string `json:"fix,omitempty"`
	Ratchet  string `json:"ratchet,omitempty"`
	// Line is the line (seat id) whose domains own the entry; set only on
	// the all-lines read with entries=true, empty when no line owns it.
	Line string `json:"line,omitempty"`
	// FirstSeen is when the entry first appeared in the file (the map's
	// walk of its history); absent while the walk is not complete or when
	// the walk never saw it added: not a guess.
	FirstSeen *DebtAge `json:"first_seen,omitempty"`
}

// The file's grammar, as scripts/laws/debt_scan.py reads it (the two must
// agree: a debt the scan names under a domain is the same one listed here).
var (
	debtHead  = regexp.MustCompile(`^### (TD-\d+)\b`)
	debtField = regexp.MustCompile(`^\s*- \*\*([^*]+)\*\*[：:]?\s*(.*)$`)
	debtID    = regexp.MustCompile("^`?([a-z0-9-]+)`?")
	debtBold  = regexp.MustCompile(`^\*\*(.+)\*\*\s*$`)
	debtSub   = regexp.MustCompile(`^\s+[-*] (.+)$`)
)

var debtStates = []string{"未开始", "在做", "观察中", "待你签收"}

// parseDebt reads every TD-n entry of the file, in file order.
func parseDebt(text []byte) []DebtEntry {
	var out []DebtEntry
	var cur *DebtEntry
	// empty is the part whose label line wrote nothing: its first sub-bullet
	// is its first line.
	var empty *string
	sc := bufio.NewScanner(bytes.NewReader(text))
	sc.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	for sc.Scan() {
		line := sc.Text()
		if strings.HasPrefix(line, "## ") || strings.HasPrefix(line, "### ") {
			empty = nil
			if cur != nil {
				out = append(out, *cur)
				cur = nil
			}
			if m := debtHead.FindStringSubmatch(line); m != nil {
				cur = &DebtEntry{ID: m[1]}
			}
			continue
		}
		if cur == nil {
			continue
		}
		if empty != nil {
			if m := debtSub.FindStringSubmatch(line); m != nil {
				*empty = strings.TrimSpace(m[1])
				empty = nil
				continue
			}
			if strings.TrimSpace(line) != "" {
				empty = nil
			}
		}
		if cur.Title == "" {
			if m := debtBold.FindStringSubmatch(strings.TrimSpace(line)); m != nil {
				parts := strings.Split(m[1], " · ")
				if len(parts) > 1 && len(parts[0]) <= 3 && strings.HasPrefix(parts[0], "P") {
					cur.Priority = parts[0]
				}
				cur.Title = strings.TrimSpace(parts[len(parts)-1])
				continue
			}
		}
		m := debtField.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		label, value := strings.TrimSpace(m[1]), strings.TrimSpace(m[2])
		part := func(p *string) {
			if *p != "" {
				return
			}
			*p = value
			if value == "" {
				empty = p
			}
		}
		switch {
		case label == "状态" || label == "Status":
			v := strings.TrimLeft(value, "`*")
			for _, s := range debtStates {
				if strings.HasPrefix(v, s) {
					cur.State = s
					break
				}
			}
		case label == "领域" || label == "Domain":
			if d := debtID.FindStringSubmatch(value); d != nil {
				cur.Domain = d[1]
			}
		case strings.HasPrefix(label, "证据") || strings.HasPrefix(label, "Evidence"):
			part(&cur.Evidence)
		case strings.HasPrefix(label, "修法") || strings.HasPrefix(label, "Fix") || strings.HasPrefix(label, "Original Fix"):
			part(&cur.Fix)
		case strings.HasPrefix(label, "防线") || strings.HasPrefix(label, "Ratchet"):
			part(&cur.Ratchet)
		}
	}
	if cur != nil {
		out = append(out, *cur)
	}
	return out
}

// debtRead is one read of the debts for a request: nil entries and a why
// when they are not measured.
type debtRead struct {
	src     DebtSource
	entries []DebtEntry
	domains map[string][]string
	why     string
}

func (rt Routes) readDebt(ctx context.Context) debtRead {
	if rt.Debt.Source == nil || rt.Debt.Domains == nil {
		return debtRead{why: "the debt reads are not wired"}
	}
	src, ok, err := rt.Debt.Source(ctx)
	if err != nil {
		return debtRead{why: "the map's copy of the debt file could not be read: " + err.Error()}
	}
	if !ok {
		return debtRead{why: "the map has not read the debt file yet"}
	}
	entries := parseDebt(src.Text)
	for i := range entries {
		if a, ok := src.Ages[entries[i].ID]; ok {
			a := a
			entries[i].FirstSeen = &a
		}
	}
	return debtRead{src: src, entries: entries, domains: rt.Debt.Domains()}
}

func (d debtRead) measured() bool { return d.why == "" }

// of answers the line's debts, in file order.
func (d debtRead) of(line string) []DebtEntry {
	own := map[string]bool{}
	for _, dom := range d.domains[line] {
		own[dom] = true
	}
	out := []DebtEntry{}
	for _, e := range d.entries {
		if e.Domain != "" && own[e.Domain] {
			out = append(out, e)
		}
	}
	return out
}

// withLines answers every entry with the line that owns its domain; a
// domain two lines claim goes to the first line by id, so the answer does not
// move from read to read.
func (d debtRead) withLines() []DebtEntry {
	owner := map[string]string{}
	lines := make([]string, 0, len(d.domains))
	for l := range d.domains {
		lines = append(lines, l)
	}
	sort.Strings(lines)
	for _, l := range lines {
		for _, dom := range d.domains[l] {
			if _, ok := owner[dom]; !ok {
				owner[dom] = l
			}
		}
	}
	out := make([]DebtEntry, len(d.entries))
	for i, e := range d.entries {
		e.Line = owner[e.Domain]
		out[i] = e
	}
	return out
}

// count answers the line's debt count, nil when not measured.
func (d debtRead) count(line string) *int {
	if !d.measured() {
		return nil
	}
	n := len(d.of(line))
	return &n
}

type debtSourceView struct {
	Repo   string    `json:"repo"`
	Path   string    `json:"path"`
	Commit string    `json:"commit"`
	At     time.Time `json:"at"`
	// AgesMeasured says whether the entries carry first_seen; AgesHead is
	// the last commit of the file's history the ages were read to.
	AgesMeasured bool   `json:"ages_measured"`
	AgesHead     string `json:"ages_head,omitempty"`
}

// oldestDebt answers the oldest dated entry of es and its age in whole days
// at now, so the page and the agents read one number (10-cockpit/I16); nil
// while the walk is not complete or no entry is dated.
func oldestDebt(es []DebtEntry, now time.Time) (id string, days *int) {
	var at time.Time
	for _, e := range es {
		if e.FirstSeen != nil && (id == "" || e.FirstSeen.At.Before(at)) {
			id, at = e.ID, e.FirstSeen.At
		}
	}
	if id == "" {
		return "", nil
	}
	d := 0
	if now.After(at) {
		d = int(now.Sub(at) / (24 * time.Hour))
	}
	return id, &d
}

// HandleDebt is GET /ledger/debt?line=: the line's debts, each with its id,
// title, state, evidence and ratchet; without line, the count by domain and
// the entries that name none; with entries=true also every entry, each with
// its line and first_seen, in file order (task m_01M96GSQ33KDC490ENYTWQ40RG:
// a page lists the debts of all lines by date without one read per line).
// Both carry oldest_id and oldest_days (null while no entry is dated).
func (rt Routes) HandleDebt(w http.ResponseWriter, r *http.Request) {
	d := rt.readDebt(r.Context())
	if !d.measured() {
		rt.Host.JSON(w, http.StatusOK, map[string]any{"measured": false, "why": d.why})
		return
	}
	src := debtSourceView{Repo: d.src.Repo, Path: d.src.Path, Commit: d.src.Commit, At: d.src.At, AgesMeasured: d.src.Ages != nil, AgesHead: d.src.AgesHead}
	if line := strings.TrimSpace(r.URL.Query().Get("line")); line != "" {
		if !lineRE.MatchString(line) {
			rt.Host.JSON(w, http.StatusBadRequest, map[string]string{"error": "invalid", "message": "line is a seat id"})
			return
		}
		doms := append([]string{}, d.domains[line]...)
		sort.Strings(doms)
		es := d.of(line)
		oid, odays := oldestDebt(es, rt.now())
		rt.Host.JSON(w, http.StatusOK, map[string]any{"measured": true, "line": line, "domains": doms,
			"count": len(es), "entries": es, "source": src, "oldest_id": oid, "oldest_days": odays})
		return
	}
	byDomain := map[string]int{}
	none := []string{}
	for _, e := range d.entries {
		if e.Domain == "" {
			none = append(none, e.ID)
			continue
		}
		byDomain[e.Domain]++
	}
	oid, odays := oldestDebt(d.entries, rt.now())
	body := map[string]any{"measured": true, "count": len(d.entries), "by_domain": byDomain,
		"no_domain": none, "source": src, "oldest_id": oid, "oldest_days": odays}
	if boolParam(r, "entries") {
		body["entries"] = d.withLines()
	}
	rt.Host.JSON(w, http.StatusOK, body)
}
