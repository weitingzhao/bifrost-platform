package releasepolicy

import (
	"context"
	"regexp"
	"strings"
)

// Mirror names a file in another repository.
type Mirror struct {
	Repo string `yaml:"repo"`
	Path string `yaml:"path"`
}

// MirrorFile says that one file of a path entry is a byte-for-byte copy of Of.
type MirrorFile struct {
	Path string `yaml:"path"`
	Of   Mirror `yaml:"of"`
}

// maxExemptFiles bounds the per-file reads the exemptions make in one rule.
const maxExemptFiles = 20

// exempted drops from hits the files the signed path entries say are no hit
// in this change, and returns the rest with the dropped ones as "repo:path
// (why)". A file is dropped only when every entry that names it grants it:
//
//   - lines_ignored: every line that differs between old and next (removed or
//     added, blank lines aside) matches one of the entry's patterns. A file
//     that is new or deleted is not exempt.
//   - mirrors: the entry lists the file, and the file at next is byte-for-byte
//     its source at the head of the source repository's main, where the rules
//     judge the source.
//
// An entry with neither grants nothing, so a wider glob keeps its files.
// What cannot be read is no exemption either.
func (e *Engine) exempted(ctx context.Context, pol *Policy, rule, repo, old, next string, hits []string) (rest, dropped []string) {
	table := pol.Paths[rule]
	if !anyExemptions(table, repo) || len(hits) > maxExemptFiles {
		return hits, nil
	}
	heads := map[string]string{}
	for _, path := range hits {
		var whys []string
		for _, entry := range table {
			if (entry.Repo != "*" && entry.Repo != repo) || !entryNames(entry, path) {
				continue
			}
			why := e.grants(ctx, entry, repo, old, next, path, heads)
			if why == "" {
				whys = nil
				break
			}
			whys = append(whys, why)
		}
		if len(whys) == 0 {
			rest = append(rest, path)
			continue
		}
		dropped = append(dropped, repo+":"+path+" ("+strings.Join(whys, "; ")+")")
	}
	return rest, dropped
}

// grants is why entry lets path through in this change, or "".
func (e *Engine) grants(ctx context.Context, entry PathRule, repo, old, next, path string, heads map[string]string) string {
	if len(entry.LinesIgnored) > 0 && e.onlyIgnoredLines(ctx, repo, old, next, path, entry.LinesIgnored) {
		return "lines_ignored"
	}
	for _, m := range entry.Mirrors {
		if m.Path == path && e.mirrors(ctx, repo, next, path, m.Of, heads) {
			return "mirror of " + m.Of.Repo + ":" + m.Of.Path
		}
	}
	return ""
}

func anyExemptions(table []PathRule, repo string) bool {
	for _, entry := range table {
		if (entry.Repo == "*" || entry.Repo == repo) && (len(entry.LinesIgnored) > 0 || len(entry.Mirrors) > 0) {
			return true
		}
	}
	return false
}

func entryNames(entry PathRule, path string) bool {
	for _, p := range entry.Paths {
		if PathMatches(path, p) {
			return true
		}
	}
	return false
}

func (e *Engine) onlyIgnoredLines(ctx context.Context, repo, old, next, path string, patterns []string) bool {
	res := make([]*regexp.Regexp, 0, len(patterns))
	for _, p := range patterns {
		re, err := regexp.Compile(p)
		if err != nil {
			return false
		}
		res = append(res, re)
	}
	before, existed, err := e.d.Git.FileAt(ctx, repo, old, path)
	if err != nil || !existed {
		return false
	}
	after, found, err := e.d.Git.FileAt(ctx, repo, next, path)
	if err != nil || !found {
		return false
	}
	for _, line := range changedLines(before, after) {
		ignored := false
		for _, re := range res {
			if re.MatchString(line) {
				ignored = true
				break
			}
		}
		if !ignored {
			return false
		}
	}
	return true
}

// changedLines is the multiset difference of the two texts' non-blank lines,
// both ways: what was removed and what was added.
func changedLines(before, after string) []string {
	count := map[string]int{}
	for _, l := range strings.Split(before, "\n") {
		if strings.TrimSpace(l) != "" {
			count[l]++
		}
	}
	var out []string
	for _, l := range strings.Split(after, "\n") {
		if strings.TrimSpace(l) == "" {
			continue
		}
		if count[l] > 0 {
			count[l]--
			continue
		}
		out = append(out, l)
	}
	for l, n := range count {
		for ; n > 0; n-- {
			out = append(out, l)
		}
	}
	return out
}

func (e *Engine) mirrors(ctx context.Context, repo, next, path string, m Mirror, heads map[string]string) bool {
	if m.Repo == "" || m.Path == "" {
		return false
	}
	head, ok := heads[m.Repo]
	if !ok {
		h, err := e.d.Git.MainHead(ctx, m.Repo)
		if err != nil {
			return false
		}
		head, heads[m.Repo] = h, h
	}
	copyText, found, err := e.d.Git.FileAt(ctx, repo, next, path)
	if err != nil || !found {
		return false
	}
	source, found, err := e.d.Git.FileAt(ctx, m.Repo, head, m.Path)
	if err != nil || !found {
		return false
	}
	return copyText == source
}
