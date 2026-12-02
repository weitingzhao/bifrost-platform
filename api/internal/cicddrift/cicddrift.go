// Package cicddrift records whether the cicd namespace runs what the infra
// repository's main defines. A pass reads every manifest under k8s/cicd/ at
// main, compares the Pipelines, Tasks and CronJobs it defines with the
// cluster's objects of the same name, and compares the actuation policy the
// apply pipeline reads (ConfigMap bifrost-actuation-policy) with the copy the
// platform mounts. Each pass is one raw record, cicd.drift.read; a reading
// over a window is the evaluation readout's to compute (LAW-8).
//
// The comparison is "file within cluster": every field a file writes must be
// in the cluster's object with the same value. The API server writes some
// values back in another format (durations, CPU quantities, kustomize hash
// suffixes); those are normalised first. A field deleted from a file but left
// in the cluster is not seen.
package cicddrift

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"path"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Dir is the part of the infra repository a pass reads.
const Dir = "k8s/cicd/"

// Compared are the kinds a pass compares: the ones the platform's
// ServiceAccount may read in cicd (k8s/platform-rbac 00-clusterroles.yaml).
var Compared = map[string]bool{"Pipeline": true, "Task": true, "CronJob": true}

// maxPaths bounds the differing field paths kept per object.
const maxPaths = 4

// Object is one object a pass names.
type Object struct {
	Kind string `json:"kind"`
	Name string `json:"name"`
	File string `json:"file,omitempty"`
}

// Differ is an object whose cluster copy does not hold what its file says.
type Differ struct {
	Object
	Paths []string `json:"paths"`
}

// Policy is the actuation policy check.
type Policy struct {
	Read bool `json:"read"`
	// Same is whether the two copies hold the same rules: their YAML decoded,
	// so comments and key order do not count. TextSame is whether the bytes
	// are the same.
	Same           bool   `json:"same"`
	TextSame       bool   `json:"text_same"`
	CicdSHA256     string `json:"cicd_sha256,omitempty"`
	PlatformSHA256 string `json:"platform_sha256,omitempty"`
	Error          string `json:"error,omitempty"`
}

// Result is one pass.
type Result struct {
	InfraCommit string
	ReadAt      time.Time
	// Compared is how many file-defined objects of the compared kinds there are.
	Compared int
	Differ   []Differ
	// NotLive are file-defined objects the cluster does not have.
	NotLive []Object
	// NotInFile are cluster objects of the compared kinds no file defines.
	NotInFile []Object
	// Unparsed are files under Dir that are not YAML.
	Unparsed []string
	// Unread counts, by kind, the objects files define that a pass does not compare.
	Unread map[string]int
	Policy Policy
}

// Live is one cluster object: its kind, name and the decoded JSON object.
type Live struct {
	Kind, Name string
	Object     map[string]any
}

type fileDoc struct {
	file string
	doc  map[string]any
}

// Compare compares the files (path to bytes, all under Dir) with the live
// objects of the compared kinds. namespace is the pipelines namespace the live
// objects were read from; a file object that names another namespace is
// skipped.
func Compare(files map[string][]byte, live []Live, namespace string) Result {
	var res Result
	res.Unread = map[string]int{}
	defined := map[[2]string]fileDoc{}
	paths := make([]string, 0, len(files))
	for p := range files {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	for _, p := range paths {
		docs, err := decodeAll(files[p])
		if err != nil {
			res.Unparsed = append(res.Unparsed, p)
			continue
		}
		for _, d := range docs {
			kind, _ := d["kind"].(string)
			meta, _ := d["metadata"].(map[string]any)
			name, _ := meta["name"].(string)
			if kind == "" || name == "" {
				continue
			}
			if ns, ok := meta["namespace"].(string); ok && ns != namespace {
				continue
			}
			if !Compared[kind] {
				res.Unread[kind]++
				continue
			}
			defined[[2]string{kind, name}] = fileDoc{p, d}
		}
	}
	have := map[[2]string]map[string]any{}
	for _, o := range live {
		have[[2]string{o.Kind, o.Name}] = o.Object
	}
	keys := make([][2]string, 0, len(defined))
	for k := range defined {
		keys = append(keys, k)
	}
	sortKeys(keys)
	for _, k := range keys {
		fd := defined[k]
		res.Compared++
		obj := Object{Kind: k[0], Name: k[1], File: fd.file}
		got, ok := have[k]
		if !ok {
			res.NotLive = append(res.NotLive, obj)
			continue
		}
		diffs := within(fd.doc["spec"], got["spec"], "spec")
		wantLabels, _ := mapAt(fd.doc, "metadata", "labels")
		gotLabels, _ := mapAt(got, "metadata", "labels")
		lk := make([]string, 0, len(wantLabels))
		for l := range wantLabels {
			lk = append(lk, l)
		}
		sort.Strings(lk)
		for _, l := range lk {
			if fmt.Sprint(gotLabels[l]) != fmt.Sprint(wantLabels[l]) {
				diffs = append(diffs, "label "+l)
			}
		}
		if len(diffs) > 0 {
			if len(diffs) > maxPaths {
				diffs = append(diffs[:maxPaths], "+"+strconv.Itoa(len(diffs)-maxPaths)+" more")
			}
			res.Differ = append(res.Differ, Differ{Object: obj, Paths: diffs})
		}
	}
	liveKeys := make([][2]string, 0, len(have))
	for k := range have {
		if _, ok := defined[k]; !ok {
			liveKeys = append(liveKeys, k)
		}
	}
	sortKeys(liveKeys)
	for _, k := range liveKeys {
		res.NotInFile = append(res.NotInFile, Object{Kind: k[0], Name: k[1]})
	}
	return res
}

// ComparePolicy compares the two copies of the actuation policy: by the rules
// they decode to, and by their bytes. A copy that is not YAML is compared by
// its bytes only.
func ComparePolicy(cicd, platform []byte, err error) Policy {
	if err != nil {
		return Policy{Error: err.Error()}
	}
	c, p := sum(cicd), sum(platform)
	same := c == p
	var dc, dp any
	if yaml.Unmarshal(cicd, &dc) == nil && yaml.Unmarshal(platform, &dp) == nil {
		same = reflect.DeepEqual(dc, dp)
	}
	return Policy{Read: true, Same: same, TextSame: c == p, CicdSHA256: c, PlatformSHA256: p}
}

func sum(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func sortKeys(keys [][2]string) {
	sort.Slice(keys, func(i, j int) bool {
		if keys[i][0] != keys[j][0] {
			return keys[i][0] < keys[j][0]
		}
		return keys[i][1] < keys[j][1]
	})
}

func decodeAll(raw []byte) ([]map[string]any, error) {
	dec := yaml.NewDecoder(bytes.NewReader(raw))
	var out []map[string]any
	for {
		var d map[string]any
		err := dec.Decode(&d)
		if errors.Is(err, io.EOF) {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
		if d != nil {
			out = append(out, d)
		}
	}
}

func mapAt(m map[string]any, keys ...string) (map[string]any, bool) {
	cur := m
	for _, k := range keys {
		next, ok := cur[k].(map[string]any)
		if !ok {
			return nil, false
		}
		cur = next
	}
	return cur, true
}

// within names the paths where want (a file's value) is not held by have (the
// cluster's).
func within(want, have any, at string) []string {
	switch w := want.(type) {
	case nil:
		return nil
	case map[string]any:
		h, ok := have.(map[string]any)
		if !ok {
			return []string{at}
		}
		keys := make([]string, 0, len(w))
		for k := range w {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		var out []string
		for _, k := range keys {
			hv, ok := h[k]
			if !ok {
				if w[k] == nil {
					continue
				}
				out = append(out, at+"."+k+" (not in the cluster)")
				continue
			}
			out = append(out, within(w[k], hv, at+"."+k)...)
		}
		return out
	case []any:
		h, ok := have.([]any)
		if !ok || len(h) != len(w) {
			n := "?"
			if ok {
				n = strconv.Itoa(len(h))
			}
			return []string{fmt.Sprintf("%s (%d items, cluster %s)", at, len(w), n)}
		}
		var out []string
		for i := range w {
			out = append(out, within(w[i], h[i], fmt.Sprintf("%s[%d]", at, i))...)
		}
		return out
	default:
		if norm(want, at) != norm(have, at) {
			return []string{at}
		}
		return nil
	}
}

var (
	durationRE = regexp.MustCompile(`^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$`)
	digitsRE   = regexp.MustCompile(`^\d+$`)
	hashRE     = regexp.MustCompile(`-[a-z0-9]{10}$`)
)

// norm is a value with the API server's format-only rewrites undone: a CPU
// quantity in millicores, a duration in seconds, a name without kustomize's
// hash suffix.
func norm(v any, at string) string {
	s := fmt.Sprint(v)
	if strings.HasSuffix(at, ".cpu") {
		if strings.HasSuffix(s, "m") {
			if n, err := strconv.Atoi(strings.TrimSuffix(s, "m")); err == nil {
				return "cpu:" + strconv.Itoa(n)
			}
		}
		if f, err := strconv.ParseFloat(s, 64); err == nil {
			return "cpu:" + strconv.Itoa(int(f*1000))
		}
	}
	if m := durationRE.FindStringSubmatch(s); m != nil && (m[1] != "" || m[2] != "" || m[3] != "") {
		h, _ := strconv.Atoi(orZero(m[1]))
		mi, _ := strconv.Atoi(orZero(m[2]))
		se, _ := strconv.Atoi(orZero(m[3]))
		return "dur:" + strconv.Itoa(h*3600+mi*60+se)
	}
	if _, str := v.(string); str && digitsRE.MatchString(s) {
		n, _ := strconv.Atoi(s)
		return "cpu:" + strconv.Itoa(n*1000)
	}
	return hashRE.ReplaceAllString(s, "")
}

func orZero(s string) string {
	if s == "" {
		return "0"
	}
	return s
}

// Wanted says whether a path of the infra tree is read by a pass.
func Wanted(p string) bool {
	ext := path.Ext(p)
	return strings.HasPrefix(p, Dir) && (ext == ".yaml" || ext == ".yml")
}
