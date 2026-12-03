package releasepolicy

import (
	"context"
	"regexp"
	"strings"
)

// Mirror names the file a path entry's files are byte-for-byte copies of.
type Mirror struct {
	Repo string `yaml:"repo"`
	Path string `yaml:"path"`
}

// maxExemptFiles bounds the per-file reads the exemptions make in one rule.
const maxExemptFiles = 20

// exempted drops from hits the files a signed path entry says are no hit in
// this change, and returns the rest with the dropped ones as "repo:path
// (why)". Two kinds, each only on the entry that names the file:
//
//   - lines_ignored: every line that differs between old and next (removed or
//     added, blank lines aside) matches one of the entry's patterns. A file
//     that is new or deleted is not exempt.
//   - mirror_of: the file at next is byte-for-byte the mirror's file at the
//     head of the mirror repository's main, where the rules judge it.
//
// A file that an entry without these fields also names stays a hit: an
// exemption narrows only its own entry. What cannot be read is no
// exemption either.
func (e *Engine) exempted(ctx context.Context, pol *Policy, rule, repo, old, next string, hits []string) (rest, dropped []string) {
	entries := exemptEntries(pol.Paths[rule], repo)
	if len(entries) == 0 || len(hits) > maxExemptFiles {
		return hits, nil
	}
	heads := map[string]string{}
	for _, path := range hits {
		why := ""
		if plainEntryNames(pol.Paths[rule], repo, path) {
			rest = append(rest, path)
			continue
		}
		for _, entry := range entries {
			if !entryNames(entry, path) {
				continue
			}
			if len(entry.LinesIgnored) > 0 && e.onlyIgnoredLines(ctx, repo, old, next, path, entry.LinesIgnored) {
				why = "lines_ignored"
				break
			}
			if entry.MirrorOf != nil && e.mirrors(ctx, repo, next, path, *entry.MirrorOf, heads) {
				why = "mirror_of " + entry.MirrorOf.Repo + ":" + entry.MirrorOf.Path
				break
			}
		}
		if why == "" {
			rest = append(rest, path)
			continue
		}
		dropped = append(dropped, repo+":"+path+" ("+why+")")
	}
	return rest, dropped
}

func exemptEntries(table []PathRule, repo string) []PathRule {
	var out []PathRule
	for _, entry := range table {
		if entry.Repo != repo {
			continue // "*" entries exempt nothing: an exemption names its repo
		}
		if len(entry.LinesIgnored) > 0 || entry.MirrorOf != nil {
			out = append(out, entry)
		}
	}
	return out
}

// plainEntryNames: an entry of repo or "*" without exemptions names path.
func plainEntryNames(table []PathRule, repo, path string) bool {
	for _, entry := range table {
		if entry.Repo != "*" && entry.Repo != repo {
			continue
		}
		if len(entry.LinesIgnored) == 0 && entry.MirrorOf == nil && entryNames(entry, path) {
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
