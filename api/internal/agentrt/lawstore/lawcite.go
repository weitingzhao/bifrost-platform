package lawstore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/canon"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The places that cite each law, and the letters that tell them when the law
// changes (LAW-20 三: a cross-reference changes with its target). The daily
// checkup computes the index on the map's universe (scripts/laws/law_citers.py
// in bifrost-trade-infra) and posts it here; the laws step of the controller
// then writes, for each law recorded since, one letter to each domain that
// cites it.

// LawCitersStream holds the indexes, newest last.
const LawCitersStream = "law-citers"

// lawCitersNoticeStream holds the letters sent for one law.
func lawCitersNoticeStream(code string) string { return "law-citers-notice:" + code }

const (
	citersMaxRefs  = 12000
	citersMaxRepos = 64
	// citersShown is how many places one letter lists; the rest are a read away.
	citersShown = 30
	// citersStale is the age past which a letter says which day its index is of.
	citersStale = 7 * 24 * time.Hour
)

// CiterRef is one place that cites a law or a clause.
type CiterRef struct {
	Domain string `json:"domain"`
	Repo   string `json:"repo"`
	File   string `json:"file"`
	Line   int    `json:"line"`
}

// CitersIndex is one computation of every law's citers.
type CitersIndex struct {
	CommitSet map[string]string     `json:"commit_set"`
	CheckedAt string                `json:"checked_at"`
	Citers    map[string][]CiterRef `json:"citers"`
}

// CitersRecorded answers a posted index: recorded false when it says what
// the last one said (its digest is the same), which writes nothing.
type CitersRecorded struct {
	Recorded bool   `json:"recorded"`
	Digest   string `json:"digest"`
	Clauses  int    `json:"clauses"`
	Refs     int    `json:"refs"`
}

var (
	citedKey  = regexp.MustCompile(`^(?:DAO|CORE|LAW|ZONE)-\d{1,3}(?:\.\d{1,2})?$`)
	commitSHA = regexp.MustCompile(`^[0-9a-f]{7,64}$`)
	repoName  = regexp.MustCompile(`^[A-Za-z0-9._-]{1,100}$`)
	domainID  = regexp.MustCompile(`^[A-Za-z0-9._-]{1,100}$`)
)

func checkCiters(ix CitersIndex) (int, error) {
	if len(ix.CommitSet) == 0 || len(ix.CommitSet) > citersMaxRepos {
		return 0, eventlog.Invalid("commit_set names 1 to %d repositories, each at the commit it was read at", citersMaxRepos)
	}
	for repo, sha := range ix.CommitSet {
		if !repoName.MatchString(repo) || !commitSHA.MatchString(sha) {
			return 0, eventlog.Invalid("commit_set.%s: a repository name and a hexadecimal commit", repo)
		}
	}
	if _, err := time.Parse(time.RFC3339, ix.CheckedAt); err != nil {
		return 0, eventlog.Invalid("checked_at is an RFC 3339 time")
	}
	refs := 0
	for key, rs := range ix.Citers {
		if !citedKey.MatchString(key) {
			return 0, eventlog.Invalid("citers.%s: a law (LAW-6) or a clause (LAW-6.5)", key)
		}
		for _, r := range rs {
			if !domainID.MatchString(r.Domain) || !repoName.MatchString(r.Repo) || r.File == "" || len(r.File) > 400 ||
				strings.HasPrefix(r.File, "/") || strings.Contains(r.File, "..") || r.Line < 0 {
				return 0, eventlog.Invalid("citers.%s: each place is a domain, a repository, a relative file and a line", key)
			}
			if _, ok := ix.CommitSet[r.Repo]; !ok {
				return 0, eventlog.Invalid("citers.%s: %s is not in commit_set", key, r.Repo)
			}
		}
		refs += len(rs)
	}
	if refs > citersMaxRefs {
		return 0, eventlog.Invalid("at most %d places in all", citersMaxRefs)
	}
	return refs, nil
}

func refsAny(rs []CiterRef) []any {
	out := make([]any, 0, len(rs))
	for _, r := range rs {
		out = append(out, map[string]any{"domain": r.Domain, "repo": r.Repo, "file": r.File, "line": int64(r.Line)})
	}
	return out
}

// RecordCiters keeps an index the checkup computed, unless it says what the
// last one said. The writer is checked, and a thread registered on its first
// write, before anything is locked (actor.Ensure), so the index is kept
// whatever the checkup posted before it.
func RecordCiters(ctx context.Context, db eventlog.DB, w actor.Writer, ix CitersIndex) (CitersRecorded, error) {
	refs, err := checkCiters(ix)
	if err != nil {
		return CitersRecorded{}, err
	}
	citers := map[string]any{}
	for k, rs := range ix.Citers {
		sort.Slice(rs, func(i, j int) bool {
			a, b := rs[i], rs[j]
			if a.Repo != b.Repo {
				return a.Repo < b.Repo
			}
			if a.File != b.File {
				return a.File < b.File
			}
			return a.Line < b.Line
		})
		citers[k] = refsAny(rs)
	}
	raw, err := canon.Encode(citers)
	if err != nil {
		return CitersRecorded{}, err
	}
	sum := sha256.Sum256(raw)
	out := CitersRecorded{Digest: hex.EncodeToString(sum[:]), Clauses: len(ix.Citers), Refs: refs}
	commits := map[string]any{}
	for k, v := range ix.CommitSet {
		commits[k] = v
	}
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, false); err != nil {
			return err
		}
		if err := eventlog.LockStream(ctx, tx, LawCitersStream); err != nil {
			return err
		}
		last, ok, err := eventlog.Last(ctx, tx, LawCitersStream)
		if err != nil {
			return err
		}
		if ok && last.Body["digest"] == out.Digest {
			return nil
		}
		// first_at is when the first index was kept: the letters go only for
		// laws recorded since, when something said who cites them.
		first := eventlog.Now(ctx).UTC().Format(time.RFC3339Nano)
		if f, _ := last.Body["first_at"].(string); ok && f != "" {
			first = f
		}
		_, err = eventlog.Append(ctx, tx, eventlog.Event{Stream: LawCitersStream, Type: "law_citers_indexed", Actor: w.Actor, Body: map[string]any{
			"commit_set": commits, "checked_at": ix.CheckedAt, "citers": citers, "refs": int64(refs), "digest": out.Digest, "first_at": first}})
		out.Recorded = err == nil
		return err
	})
	return out, err
}

// CitersView is GET /laws/citers: the newest index's facts and the places
// citing one law or clause (all of a law's clauses when a law is asked).
type CitersView struct {
	Indexed   bool              `json:"indexed"`
	At        string            `json:"at,omitempty"`
	CheckedAt string            `json:"checked_at,omitempty"`
	CommitSet map[string]string `json:"commit_set,omitempty"`
	Clauses   int               `json:"clauses"`
	Refs      int               `json:"refs"`
	Clause    string            `json:"clause,omitempty"`
	Citers    []CiterRef        `json:"citers,omitempty"`
}

type storedIndex struct {
	FirstAt   string                `json:"first_at"`
	CommitSet map[string]string     `json:"commit_set"`
	CheckedAt string                `json:"checked_at"`
	Citers    map[string][]CiterRef `json:"citers"`
}

func lastIndex(ctx context.Context, tx pgx.Tx) (storedIndex, time.Time, bool, error) {
	last, ok, err := eventlog.Last(ctx, tx, LawCitersStream)
	if err != nil || !ok {
		return storedIndex{}, time.Time{}, false, err
	}
	raw, err := json.Marshal(last.Body)
	if err != nil {
		return storedIndex{}, time.Time{}, false, err
	}
	var s storedIndex
	if err := json.Unmarshal(raw, &s); err != nil {
		return storedIndex{}, time.Time{}, false, err
	}
	return s, last.At, true, nil
}

// citersOf is the places citing a law (its bare code and every clause) or one
// clause, in the index's order.
func citersOf(s storedIndex, key string) []CiterRef {
	if strings.Contains(key, ".") {
		return s.Citers[key]
	}
	keys := []string{}
	for k := range s.Citers {
		if k == key || strings.HasPrefix(k, key+".") {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	var out []CiterRef
	for _, k := range keys {
		out = append(out, s.Citers[k]...)
	}
	return out
}

// Citers reads the newest index.
func Citers(ctx context.Context, db eventlog.DB, clause string) (CitersView, error) {
	if clause != "" && !citedKey.MatchString(clause) {
		return CitersView{}, eventlog.Invalid("clause is a law (LAW-6) or a clause (LAW-6.5)")
	}
	var v CitersView
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		s, at, ok, err := lastIndex(ctx, tx)
		if err != nil || !ok {
			return err
		}
		v = CitersView{Indexed: true, At: at.UTC().Format(time.RFC3339), CheckedAt: s.CheckedAt, CommitSet: s.CommitSet, Clauses: len(s.Citers), Clause: clause}
		for _, rs := range s.Citers {
			v.Refs += len(rs)
		}
		if clause != "" {
			v.Citers = citersOf(s, clause)
		}
		return nil
	})
	return v, err
}

// CitersNotify are what a pass of the letters needs from outside the
// register: who sits a domain as its owner, and how a letter is posted.
type CitersNotify struct {
	// Owners are the threads that sit a domain as their own, as the map last
	// read the roster; none, the domain is left out of this law's letters.
	Owners func(domain string) []string
	// Post posts one letter inside tx; the message path is coordination's.
	Post func(ctx context.Context, tx pgx.Tx, to, body string) error
}

// notifiedOps are the records of a law that change what it says.
var notifiedOps = map[string]bool{"add": true, "amend": true, "repeal": true, "text": true, "text_revert": true}

// lands: LAW-20.3 kind: do
// NotifyCiters is one pass: for each law recorded since the first index (a
// law ticket executed, a text version, a reverted one) and not yet told, a
// letter to each domain the newest index has citing it. Laws recorded before
// any index was kept are not told: nothing then said who cites them. It
// returns how many letters it posted.
func NotifyCiters(ctx context.Context, db eventlog.DB, n CitersNotify, now time.Time) (int, error) {
	if n.Owners == nil || n.Post == nil {
		return 0, nil
	}
	sent := 0
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		idx, at, ok, err := lastIndex(ctx, tx)
		if err != nil || !ok {
			return err
		}
		since, err := time.Parse(time.RFC3339Nano, idx.FirstAt)
		if err != nil {
			return fmt.Errorf("law citers: the index's first_at %q: %w", idx.FirstAt, err)
		}
		recs, err := eventlog.OfType(ctx, tx, "law_recorded", since, now.Add(time.Hour))
		if err != nil || len(recs) == 0 {
			return err
		}
		for _, r := range recs {
			op, _ := r.Body["op"].(string)
			code, _ := r.Body["code"].(string)
			if !notifiedOps[op] || code == "" {
				continue
			}
			done, err := eventlog.HasBody(ctx, tx, "law_citers_notified", "", map[string]any{"recorded_event": r.ID})
			if err != nil {
				return err
			}
			if done {
				continue
			}
			ver := int64(0)
			switch x := r.Body["version"].(type) {
			case float64:
				ver = int64(x)
			case json.Number:
				ver, _ = x.Int64()
			case int64:
				ver = x
			case int:
				ver = int64(x)
			}
			version := fmt.Sprint(ver)
			by := map[string][]CiterRef{}
			prev, hasPrev, err := textBefore(ctx, tx, r, int(ver))
			if err != nil {
				return err
			}
			cur, _ := r.Body["text"].(string)
			same := hasPrev && prev == cur && op != "repeal"
			changed := ""
			if hasPrev && !same {
				changed = changedClauses(prev, cur)
			}
			// A version whose text is the version before's (only a measure or
			// the frame moved, by a text version or by a law ticket) changes
			// nothing a citing place says: recorded as told, with no letters.
			for _, c := range citersOf(idx, code) {
				if same {
					break
				}
				by[c.Domain] = append(by[c.Domain], c)
			}
			domains := make([]string, 0, len(by))
			for d := range by {
				domains = append(domains, d)
			}
			sort.Strings(domains)
			var told, unseated []string
			for _, d := range domains {
				owners := n.Owners(d)
				if len(owners) == 0 {
					unseated = append(unseated, d)
					continue
				}
				body := citersLetter(code, version, op, changed, d, by[d], idx.CommitSet, at, r.At)
				for _, to := range owners {
					if err := n.Post(ctx, tx, to, body); err != nil {
						return err
					}
					sent++
				}
				told = append(told, d)
			}
			rec := map[string]any{"law": code, "version": ver, "op": op, "recorded_event": r.ID, "index_at": at.UTC().Format(time.RFC3339)}
			if len(told) > 0 {
				rec["domains"] = told
			}
			if len(unseated) > 0 {
				rec["unseated"] = unseated
			}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: lawCitersNoticeStream(code), Type: "law_citers_notified", Actor: "controller", Body: rec}); err != nil {
				return err
			}
		}
		return nil
	})
	return sent, err
}

// textBefore is the law text of the version before r, when r is a text,
// text_revert or amend record and that version is recorded.
func textBefore(ctx context.Context, tx pgx.Tx, r eventlog.Row, ver int) (string, bool, error) {
	op, _ := r.Body["op"].(string)
	law, _ := r.Body["law"].(string)
	if (op != "text" && op != "text_revert" && op != "amend") || law == "" || ver < 2 {
		return "", false, nil
	}
	vs, err := lawVersions(ctx, tx, law)
	if err != nil {
		return "", false, err
	}
	prev, ok := vs[ver-1]
	if !ok {
		return "", false, nil
	}
	t, ok := prev.Body["text"].(string)
	return t, ok, nil
}

// changedClauses names the clauses whose text differs between two versions of
// a law, cut the way the register cuts them (一、二、… or 1. 2.): 「七」,
// 「新加 八」, 「删了 三」; 「正文」 for a law without clauses. A reader then
// checks only the places citing those (LAW-20 三).
func changedClauses(before, after string) string {
	b, a := clauseBodies(before), clauseBodies(after)
	if len(b) == 0 && len(a) == 0 {
		return "正文"
	}
	ns := map[int]bool{}
	for n := range b {
		ns[n] = true
	}
	for n := range a {
		ns[n] = true
	}
	keys := make([]int, 0, len(ns))
	for n := range ns {
		keys = append(keys, n)
	}
	sort.Ints(keys)
	var out []string
	for _, n := range keys {
		x, inB := b[n]
		y, inA := a[n]
		name := clauseName(n)
		switch {
		case !inB:
			out = append(out, "新加 "+name)
		case !inA:
			out = append(out, "删了 "+name)
		case x != y:
			out = append(out, name)
		}
	}
	return strings.Join(out, "、")
}

// clauseBodies is a law's text by clause number, the text before the first
// clause as 0; nil for a law without clauses.
func clauseBodies(text string) map[int]string {
	re, cn := clauseCN, true
	locs := re.FindAllStringSubmatchIndex(text, -1)
	if len(locs) == 0 {
		re, cn = clauseN, false
		locs = re.FindAllStringSubmatchIndex(text, -1)
	}
	if len(locs) == 0 {
		return nil
	}
	out := map[int]string{0: strings.TrimSpace(text[:locs[0][0]])}
	for i, l := range locs {
		end := len(text)
		if i+1 < len(locs) {
			end = locs[i+1][0]
		}
		num := text[l[2]:l[3]]
		n := 0
		if cn {
			n = cnNumber(num)
		} else {
			n, _ = strconv.Atoi(num)
		}
		if n > 0 {
			out[n] = strings.TrimSpace(text[l[1]:end])
		}
	}
	return out
}

func clauseName(n int) string {
	if n == 0 {
		return "条款之前的引言"
	}
	return cnNumeral(n)
}

// citersLetter lists each place at the commit the index read it at
// (repo@sha:file:line): the line numbers are that commit's, and a file moved
// on since shows other lines at its head.
func citersLetter(code, version, op, changed, domain string, refs []CiterRef, commits map[string]string, indexAt, recordedAt time.Time) string {
	what := map[string]string{"add": "立了", "amend": "改了", "repeal": "废了", "text": "改了文字", "text_revert": "撤回了文字版本"}[op]
	var b strings.Builder
	fmt.Fprintf(&b, "%s %s（第 %s 版）。%s 领域里有 %d 处引用它，请核对这些地方说的还对不对（LAW-20 三：引用跟着被引的一起改）。\n", code, what, version, domain, len(refs))
	if changed != "" {
		fmt.Fprintf(&b, "这一版正文改的是：%s。只引用别的条款的地方说的还和以前一样；改前改后的原文：get_laws、修法卡的 before/after。\n", changed)
	}
	if recordedAt.Sub(indexAt) > citersStale {
		fmt.Fprintf(&b, "引用清单是 %s 的，比这次改动早 7 天以上，可能不全。\n", indexAt.UTC().Format("2006-01-02"))
	}
	fmt.Fprintf(&b, "行号是 @ 后那个提交里的；文件后来改过的，在最新版里行号会变。\n")
	for i, r := range refs {
		if i == citersShown {
			fmt.Fprintf(&b, "……另有 %d 处。\n", len(refs)-citersShown)
			break
		}
		fmt.Fprintf(&b, "- %s@%s:%s:%d\n", r.Repo, shortSHA(commits[r.Repo]), r.File, r.Line)
	}
	fmt.Fprintf(&b, "全部：GET /api/v1/agentrt/laws/citers?clause=%s；原文：get_laws。有疑问回 roster:1-plan。", code)
	env, _ := json.Marshal(map[string]any{"v": 1, "type": "note", "summary": fmt.Sprintf("%s %s：%s 领域有 %d 处引用，请核对", code, what, domain, len(refs)), "text": b.String()})
	return string(env)
}

func shortSHA(sha string) string {
	if len(sha) > 12 {
		return sha[:12]
	}
	return sha
}
