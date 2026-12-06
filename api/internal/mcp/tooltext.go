package mcp

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Tool text (TD-612). tools.json holds each tool's structure only (name, level, method, route, role, phase),
// so changing a description never leaves a committed file stale. What a registration says about a tool, its
// description, its parameter names and whether it carries a consequence note, comes from the MCP code itself,
// as `MCP_DUMP_TOOL_TEXT=<file> npx tsx src/index.ts` in mcp/platform writes it:
//
//   - PLATFORM_MCP_TOOL_TEXT names that file. The platform-api image is built with one, written from the same
//     clone as the binary (infra k8s/cicd/docker/Dockerfile.platform-api-*), so it is the text of the code the
//     image serves and is never committed.
//   - Otherwise platform-api runs from a checkout (bdev, go run, go test): it runs the dump itself from the
//     checkout's mcp/platform, and again when a file under mcp/platform/src is newer than the last dump.
//   - Neither: no text. Descriptions are empty and the source says why; nothing is guessed.

// ToolText is what a tool's registration says about it beyond its structure.
type ToolText struct {
	Description     string   `json:"description"`
	Params          []string `json:"params"`
	ConsequenceNote bool     `json:"consequence_note"`
}

// MismatchPrefix starts the source when the text does not belong to this binary's tools.json: the image or
// checkout was built from two different revisions. The read routes answer 503 then (a wrong directory is
// louder than an empty one); no text at all stays 200 with the reason.
const MismatchPrefix = "mismatch: "

// ToolTextEnv names the dumped file an image is built with.
const ToolTextEnv = "PLATFORM_MCP_TOOL_TEXT"

// dumpTimeout bounds the checkout dump (about 1.3 s on the Mac mini, 2026-12-05).
const dumpTimeout = 60 * time.Second

var toolTextCache struct {
	sync.Mutex
	key    string
	text   map[string]ToolText
	source string
}

// LoadToolText is the text of every registered tool by name, and where it came from or why there is none.
// A result is kept until its file, or the checkout's MCP source, changes.
func LoadToolText() (map[string]ToolText, string) {
	toolTextCache.Lock()
	defer toolTextCache.Unlock()
	key, load := toolTextSource()
	if key != "" && key == toolTextCache.key {
		return toolTextCache.text, toolTextCache.source
	}
	text, source := load()
	if text != nil {
		if why := toolTextMismatch(text); why != "" {
			text, source = nil, MismatchPrefix+why+" (from "+source+")"
		}
	}
	toolTextCache.key, toolTextCache.text, toolTextCache.source = key, text, source
	return text, source
}

// toolTextSource picks the source and a key that changes when its content may have.
func toolTextSource() (string, func() (map[string]ToolText, string)) {
	if path := os.Getenv(ToolTextEnv); path != "" {
		st, err := os.Stat(path)
		if err != nil {
			return "", func() (map[string]ToolText, string) {
				return nil, fmt.Sprintf("none: %s=%s does not open (%v)", ToolTextEnv, path, err)
			}
		}
		return "file:" + path + ":" + st.ModTime().String(), func() (map[string]ToolText, string) {
			return readToolText(path, ToolTextEnv+"="+path+" (written from the MCP registrations when the image was built)")
		}
	}
	dir := checkoutMCPDir()
	if dir == "" {
		return "", func() (map[string]ToolText, string) {
			return nil, "none: " + ToolTextEnv + " is not set and no mcp/platform checkout is above the working directory"
		}
	}
	newest := newestSource(filepath.Join(dir, "src"))
	return "dump:" + dir + ":" + newest.String(), func() (map[string]ToolText, string) { return dumpToolText(dir) }
}

func readToolText(path, source string) (map[string]ToolText, string) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Sprintf("none: %s does not read (%v)", path, err)
	}
	text, err := ParseToolText(raw)
	if err != nil {
		return nil, fmt.Sprintf("none: %s does not parse (%v)", path, err)
	}
	return text, source
}

// ParseToolText reads the directory MCP_DUMP_TOOL_TEXT writes: {"tools": [{"name": ..., "description": ..., ...}]}.
func ParseToolText(raw []byte) (map[string]ToolText, error) {
	var doc struct {
		Tools []struct {
			Name string `json:"name"`
			ToolText
		} `json:"tools"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	out := make(map[string]ToolText, len(doc.Tools))
	for _, t := range doc.Tools {
		out[t.Name] = t.ToolText
	}
	return out, nil
}

// dumpToolText runs the MCP server in its dump mode from a checkout; it registers the tools, writes them and
// exits without serving.
func dumpToolText(dir string) (map[string]ToolText, string) {
	tmp, err := os.MkdirTemp("", "mcp-tool-text-")
	if err != nil {
		return nil, "none: " + err.Error()
	}
	defer os.RemoveAll(tmp)
	out := filepath.Join(tmp, "tool-text.json")
	ctx, cancel := context.WithTimeout(context.Background(), dumpTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "npx", "tsx", "src/index.ts")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "MCP_DUMP_TOOL_TEXT="+out, "MCP_BRIDGE_FOCUS=")
	if b, err := cmd.CombinedOutput(); err != nil {
		return nil, fmt.Sprintf("none: the dump in %s failed (%v): %s", dir, err, lastLine(string(b)))
	}
	return readToolText(out, "dumped from the checkout's MCP registrations ("+dir+")")
}

// checkoutMCPDir is the mcp/platform of the checkout platform-api runs in: the working directory or one above it.
func checkoutMCPDir() string {
	wd, err := os.Getwd()
	if err != nil {
		return ""
	}
	for d := wd; ; d = filepath.Dir(d) {
		p := filepath.Join(d, "mcp", "platform")
		if _, err := os.Stat(filepath.Join(p, "src", "index.ts")); err == nil {
			return p
		}
		if filepath.Dir(d) == d {
			return ""
		}
	}
}

// newestSource is the latest modification time of a file under dir.
func newestSource(dir string) time.Time {
	var newest time.Time
	_ = filepath.WalkDir(dir, func(_ string, e fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if info, err := e.Info(); err == nil && info.ModTime().After(newest) {
			newest = info.ModTime()
		}
		return nil
	})
	return newest
}

func lastLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.LastIndexByte(s, '\n'); i >= 0 {
		s = s[i+1:]
	}
	if s == "" {
		return "no output"
	}
	return s
}

// toolTextMismatch says how text and tools.json disagree: a tool one has and the other lacks, or a tool
// registered without a description. Empty when they agree.
func toolTextMismatch(text map[string]ToolText) string {
	var missing, extra, empty []string
	want := map[string]bool{}
	for _, t := range structureTools() {
		want[t.Name] = true
		tt, ok := text[t.Name]
		switch {
		case !ok:
			missing = append(missing, t.Name)
		case strings.TrimSpace(tt.Description) == "":
			empty = append(empty, t.Name)
		}
	}
	for name := range text {
		if !want[name] {
			extra = append(extra, name)
		}
	}
	sort.Strings(extra)
	var parts []string
	for _, p := range []struct {
		label string
		names []string
	}{{"not in the text", missing}, {"not in tools.json", extra}, {"without a description", empty}} {
		if len(p.names) > 0 {
			parts = append(parts, fmt.Sprintf("%d %s (%s)", len(p.names), p.label, firstNames(p.names)))
		}
	}
	return strings.Join(parts, "; ")
}

func firstNames(names []string) string {
	if len(names) > 3 {
		return strings.Join(names[:3], ", ") + ", ..."
	}
	return strings.Join(names, ", ")
}
