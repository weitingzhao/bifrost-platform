package catalog

import (
	"path"
	"regexp"
	"sort"
	"strings"
)

// The gates of rule 16: the refusals written in ordinary code, the cluster's
// access objects and the release and landing scripts' refusals, found by
// structure like the kinds before them; and any wall: declaration no point
// took, which is a wall of its own (kind declared).

var (
	// refusalConstRe is a refusing HTTP status written as net/http's constant.
	refusalConstRe = regexp.MustCompile(`http\.Status(Unauthorized|Forbidden|RequestEntityTooLarge|TooManyRequests)\b`)
	// refusalCodeRe is one written as a number in code (a string's text is
	// taken out first): Status: 401, Status: 403, WriteHeader(413), writeJSON(w, 429, ...).
	refusalCodeRe   = regexp.MustCompile(`(?:Status:\s*|WriteHeader\(\s*|,\s*|\(\s*)(401|403|413|429)\s*[,)}]`)
	goStringRe      = regexp.MustCompile("\"(?:[^\"\\\\]|\\\\.)*\"|`[^`]*`")
	goFuncRe        = regexp.MustCompile(`^func (?:\([^)]*\)\s*)?([A-Za-z_][A-Za-z0-9_]*)`)
	accessKindRe    = regexp.MustCompile(`^kind:\s*(Role|ClusterRole|NetworkPolicy|AppProject)\s*$`)
	scriptExitRe    = regexp.MustCompile(`\bexit\s+[1-9][0-9]*\b`)
	metaNamespaceRe = regexp.MustCompile(`^  namespace:\s*(\S+)`)
)

var refusalNames = map[string]string{
	"Unauthorized": "401", "Forbidden": "403", "RequestEntityTooLarge": "413", "TooManyRequests": "429",
}

// accessKinds names the wall kind of a cluster access object.
var accessKinds = map[string]string{"Role": "rbac", "ClusterRole": "rbac", "NetworkPolicy": "network-policy", "AppProject": "argo-project"}

// refusalPoints are a Go file's functions that refuse: each writes a refusing
// status (401, 403, 413, 429) or caps a request body. 409 and 423 are not
// read (rule 17): they answer a state that does not allow the request, not
// who asks
// (http.MaxBytesReader). One point per function, at its func line; its
// declaration stands in the comment block above the function or in the body
// before the first refusal.
func refusalPoints(file string, lines []string) []WallPoint {
	raw := inRawString(lines)
	var out []WallPoint
	for i := 0; i < len(lines); i++ {
		m := goFuncRe.FindStringSubmatch(lines[i])
		if m == nil {
			continue
		}
		end := i + 1
		for end < len(lines) && !strings.HasPrefix(lines[end], "func ") && lines[end] != "}" {
			end++
		}
		codes := map[string]bool{}
		first := -1
		for j := i; j < len(lines) && j <= end; j++ {
			if raw[j] || commentRe.MatchString(lines[j]) {
				continue
			}
			code := goStringRe.ReplaceAllString(lines[j], `""`)
			if k := strings.Index(code, "//"); k >= 0 {
				code = code[:k]
			}
			found := false
			for _, c := range refusalConstRe.FindAllStringSubmatch(code, -1) {
				codes[refusalNames[c[1]]], found = true, true
			}
			for _, c := range refusalCodeRe.FindAllStringSubmatch(code, -1) {
				codes[c[1]], found = true, true
			}
			if strings.Contains(code, "MaxBytesReader(") {
				codes["body cap"], found = true, true
			}
			if found && first < 0 {
				first = j
			}
		}
		if first < 0 {
			i = end - 1
			continue
		}
		var cs []string
		for c := range codes {
			cs = append(cs, c)
		}
		sort.Strings(cs)
		p := WallPoint{Kind: "refusal", Name: m[1] + " (" + strings.Join(cs, ", ") + ")", File: file, Line: i + 1}
		if d := declAbove(file, lines, i); d != nil {
			p.declare(*d)
		} else {
			for j := i + 1; j <= first; j++ {
				if d := declsIn(file, []string{lines[j]}); len(d) > 0 && d[0].Kind == "wall" {
					d[0].Line = j + 1
					p.declare(d[0])
					break
				}
			}
		}
		out = append(out, p)
		i = end - 1
	}
	return out
}

// declAbove is the wall: declaration in the comment block right above line i.
func declAbove(file string, lines []string, i int) *WallDecl {
	for j := i - 1; j >= 0 && commentRe.MatchString(lines[j]); j-- {
		if d := declsIn(file, []string{lines[j]}); len(d) > 0 && d[0].Kind == "wall" {
			d[0].Line = j + 1
			return &d[0]
		}
	}
	return nil
}

// accessPoints are a manifest's Roles, ClusterRoles, NetworkPolicies and
// Argo AppProjects: what each lets through is what it refuses the rest.
func accessPoints(file string, lines []string) []WallPoint {
	var out []WallPoint
	for i, l := range lines {
		m := accessKindRe.FindStringSubmatch(l)
		if m == nil {
			continue
		}
		name, ns := m[1], ""
		for j := i + 1; j < len(lines) && j < i+16; j++ {
			if strings.HasPrefix(lines[j], "---") {
				break
			}
			if nm := metaNameRe.FindStringSubmatch(lines[j]); nm != nil && name == m[1] {
				name = m[1] + "/" + nm[1]
			}
			if nm := metaNamespaceRe.FindStringSubmatch(lines[j]); nm != nil {
				ns = nm[1]
			}
		}
		out = append(out, WallPoint{Kind: accessKinds[m[1]], Name: name, File: file, Line: i + 1, text: name, Namespace: ns})
	}
	return out
}

// gateScript is a release or landing script: its non-zero exits refuse a
// release or a merge.
func gateScript(file string) bool {
	return path.Ext(file) == ".sh" && !strings.HasSuffix(file, "_test.sh") &&
		(strings.Contains(file, "scripts/release/") || strings.Contains(file, "scripts/landing/"))
}

// scriptPoints are a gate script's non-zero exits, one point each.
func scriptPoints(file string, lines []string) []WallPoint {
	var out []WallPoint
	base := path.Base(file)
	for i, l := range lines {
		if commentRe.MatchString(l) {
			continue
		}
		code := l
		if k := strings.Index(code, " #"); k >= 0 {
			code = code[:k]
		}
		if scriptExitRe.MatchString(code) {
			out = append(out, WallPoint{Kind: "script", Name: base + ":" + itoa(i+1), File: file, Line: i + 1})
		}
	}
	return out
}

// declaredPoints are the file's wall: declarations no point took: a wall a
// domain declared where no structure finds one (kind declared).
func declaredPoints(file string, lines []string, taken []WallPoint) []WallPoint {
	if path.Base(file) == "actuation-policy.yaml" && file != "config/actuation-policy.yaml" {
		return nil // a mirror of the policy (its walls are the source's)
	}
	used := map[int]bool{}
	for _, p := range taken {
		if p.D != nil && p.D.File == file {
			used[p.D.Line] = true
		}
	}
	var out []WallPoint
	for i, l := range lines {
		if !strings.Contains(l, "wall:") || used[i+1] {
			continue
		}
		d := declsIn(file, []string{l})
		if len(d) == 0 || d[0].Kind != "wall" {
			continue
		}
		d[0].Line = i + 1
		p := WallPoint{Kind: "declared", Name: d[0].ID, File: file, Line: i + 1}
		p.declare(d[0])
		out = append(out, p)
	}
	return out
}

// accessKind is a kind whose points are manifest objects (accessPoints).
func accessKind(kind string) bool {
	return kind == "rbac" || kind == "network-policy" || kind == "argo-project"
}
