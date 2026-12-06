package releases

import (
	"encoding/json"
	"regexp"
	"sort"
	"strings"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// RepoBuild is the commit one repo was built from.
type RepoBuild struct {
	SHA string `json:"sha"`
	// Source: "result" (the clone task's commit result, or a source gate's
	// result for a repo a promoting run does not clone: sourceResults),
	// "pinned" (the run's inline spec pinned that clone to a full SHA) or
	// "param" (the clone's own revision parameter is a full SHA; for a TaskRun
	// without one, the run's revision parameter, which every clone of such a
	// pipelineRef run used).
	Source string `json:"source"`
}

// Record is one finished delivery run.
type Record struct {
	Run         string               `json:"run"`
	Pipeline    string               `json:"pipeline"`
	Lane        string               `json:"lane"`
	Env         string               `json:"env"`
	Deploys     bool                 `json:"deploys"`
	Revision    string               `json:"revision,omitempty"`
	Tag         string               `json:"tag,omitempty"`
	FromRun     string               `json:"from_run,omitempty"`
	StartedAt   time.Time            `json:"started_at"`
	CompletedAt time.Time            `json:"completed_at"`
	Repos       map[string]RepoBuild `json:"repos"`
	// Images are the digests the run's build tasks pushed, by image (the
	// build task's name without "build-": platform-api, platform-console),
	// read from each build task's digest result (TD-343). A pipeline whose
	// builds report no digest records none.
	Images map[string]string `json:"images,omitempty"`
	// Missing lists clone tasks whose commit could not be read (runs older
	// than the commit result, cloned at a moving ref), build tasks that
	// declare a digest result but gave no digest ("build-x (digest)"), and a
	// source gate that ran without the commit it owes ("check-source (ui-commit)").
	Missing    []string  `json:"missing,omitempty"`
	RecordedAt time.Time `json:"recorded_at"`
	// Cause is the bus event that woke the run's start ("ev-<n>"), from its
	// bifrost.io/cause label; "" when the run names none (2026-11-17).
	Cause string `json:"cause,omitempty"`
	// BuildNode and BuildNodeWhy are where the platform placed the run's image
	// builds and why, from its annotations; empty when it placed none.
	BuildNode    string `json:"build_node,omitempty"`
	BuildNodeWhy string `json:"build_node_why,omitempty"`
}

const (
	labelRecord = "bifrost.io/release-record"
	// AnnBuildNode and AnnBuildNodeWhy are written on a delivery run by the
	// platform when it chooses where the run's image builds go.
	AnnBuildNode    = "bifrost.io/build-node"
	AnnBuildNodeWhy = "bifrost.io/build-node-why"
	labelLane       = "bifrost.io/release-lane"
	labelEnv        = "bifrost.io/release-env"
	labelRun        = "bifrost.io/release-run"
	// labelComplete is "false" while some clone's commit, or some build's
	// digest, is unknown; such a record is rebuilt while its run still exists.
	labelComplete = "bifrost.io/release-complete"
	dataKey       = "record.json"
	namePrefix    = "release-"
	// recordVersion bumps when Record changes shape or what a complete
	// record means; a record of another version is built again once while
	// its run still exists. v2: images. v3: a build that owes a digest is
	// missing (review 170 B1), so a v2 record marked complete without its
	// digests is built again. v4: a promoting run's source gate names the
	// repos it ships without cloning (sourceResults), so a v3 record of the
	// platform's PROD run gains its bifrost-ui commit.
	recordVersion = "v4"
)

// sourceResults: pipeline -> pipeline task -> result name -> repo. A run that
// promotes what another run built clones only the repo it deploys from; the
// other sources it ships are checked against that build by its source gate,
// which gives each one's commit as a result. Without them the record names
// one repo, and the release policy, which pins every repo a PROD release
// ships to what the STG release shipped, could not pin the rest (2026-11-12:
// bifrost-ui was missing from every PROD record of the platform).
var sourceResults = map[string]map[string]map[string]string{
	"bifrost-deliver-platform-prod": {"check-source": {"ui-commit": "bifrost-ui"}},
}

// gateSources reads the commits a source gate TaskRun gives for the repos
// sourceResults names: repo -> sha, and the results it owes but did not give
// as a full commit id, sorted. ok is false for any other TaskRun.
func gateSources(pipeline string, tr *unstructured.Unstructured) (repos map[string]string, missing []string, ok bool) {
	task := tr.GetLabels()["tekton.dev/pipelineTask"]
	want := sourceResults[pipeline][task]
	if len(want) == 0 {
		return nil, nil, false
	}
	given := map[string]string{}
	results, _, _ := unstructured.NestedSlice(tr.Object, "status", "results")
	for _, r := range results {
		m, _ := r.(map[string]any)
		name, _ := m["name"].(string)
		if v, isStr := m["value"].(string); isStr && fullSHA.MatchString(strings.TrimSpace(v)) {
			given[name] = strings.TrimSpace(v)
		}
	}
	repos = map[string]string{}
	for result, repo := range want {
		if sha := given[result]; sha != "" {
			repos[repo] = sha
		} else {
			missing = append(missing, task+" ("+result+")")
		}
	}
	sort.Strings(missing)
	return repos, missing, true
}

var (
	fullSHA   = regexp.MustCompile(`^[0-9a-f]{40}$`)
	digestRE  = regexp.MustCompile(`^sha256:[0-9a-f]{64}$`)
	repoInURL = regexp.MustCompile(`/([^/]+?)(?:\.git)?/?$`)
	labelSafe = regexp.MustCompile(`[^A-Za-z0-9._-]`)
)

// succeeded: Tekton reports Succeeded, or Completed when a run skipped its finally tasks.
func succeeded(run *unstructured.Unstructured) bool {
	conds, _, _ := unstructured.NestedSlice(run.Object, "status", "conditions")
	for _, c := range conds {
		m, _ := c.(map[string]any)
		if m["type"] == "Succeeded" {
			return m["status"] == "True"
		}
	}
	return false
}

func nestedTime(obj map[string]any, fields ...string) time.Time {
	s, _, _ := unstructured.NestedString(obj, fields...)
	t, _ := time.Parse(time.RFC3339, s)
	return t
}

// runTag is the tag the run built: its tag param, else the tag of its image
// param (bifrost-build-market-data takes the whole image reference and no
// tag; its records had no tag, so PROD's plugin was never read, 3-4/I33).
func runTag(run *unstructured.Unstructured) string {
	if tag := runParam(run, "tag"); tag != "" {
		return tag
	}
	image := strings.TrimSpace(runParam(run, "image"))
	if image == "" || strings.Contains(image, "@") || strings.LastIndex(image, ":") <= strings.LastIndex(image, "/") {
		return ""
	}
	return imageTag(image)
}

// Built reports whether the record's run built tag: its Tag, or, for a
// record kept from before runTag (no Tag), the tag of an image it pushed.
func (r Record) Built(tag string) bool {
	if tag == "" {
		return false
	}
	if r.Tag != "" {
		return r.Tag == tag
	}
	for image := range r.Images {
		if !strings.Contains(image, "@") && strings.LastIndex(image, ":") > strings.LastIndex(image, "/") && imageTag(image) == tag {
			return true
		}
	}
	return false
}

func runParam(run *unstructured.Unstructured, name string) string {
	params, _, _ := unstructured.NestedSlice(run.Object, "spec", "params")
	for _, p := range params {
		m, _ := p.(map[string]any)
		if m["name"] == name {
			if v, ok := m["value"].(string); ok {
				return v
			}
		}
	}
	return ""
}

// pinnedClones reads full-SHA revisions from an inline pipelineSpec's clone tasks:
// pipelineTask name -> sha.
func pinnedClones(run *unstructured.Unstructured) map[string]string {
	out := map[string]string{}
	tasks, _, _ := unstructured.NestedSlice(run.Object, "spec", "pipelineSpec", "tasks")
	for _, t := range tasks {
		tm, _ := t.(map[string]any)
		name, _ := tm["name"].(string)
		params, _ := tm["params"].([]any)
		for _, p := range params {
			pm, _ := p.(map[string]any)
			if v, ok := pm["value"].(string); ok && pm["name"] == "revision" && fullSHA.MatchString(v) {
				out[name] = v
			}
		}
	}
	return out
}

// cloneOf reads one TaskRun: the repo it cloned, the commit it produced and the
// resolved revision param it was given (hasRev is false when it had none).
// ok is false for TaskRuns that are not a clone (no url param).
func cloneOf(tr *unstructured.Unstructured) (pipelineTask, repo, sha, rev string, hasRev, ok bool) {
	pipelineTask = tr.GetLabels()["tekton.dev/pipelineTask"]
	params, _, _ := unstructured.NestedSlice(tr.Object, "spec", "params")
	var url string
	for _, p := range params {
		m, _ := p.(map[string]any)
		switch m["name"] {
		case "url":
			url, _ = m["value"].(string)
		case "revision":
			rev, _ = m["value"].(string)
			rev, hasRev = strings.TrimSpace(rev), true
		}
	}
	if url == "" {
		return pipelineTask, "", "", "", false, false
	}
	if m := repoInURL.FindStringSubmatch(url); m != nil {
		repo = m[1]
	}
	results, _, _ := unstructured.NestedSlice(tr.Object, "status", "results")
	for _, r := range results {
		m, _ := r.(map[string]any)
		if m["name"] == "commit" {
			if v, ok := m["value"].(string); ok && fullSHA.MatchString(strings.TrimSpace(v)) {
				sha = strings.TrimSpace(v)
			}
		}
	}
	return pipelineTask, repo, sha, rev, hasRev, repo != ""
}

// builtImage reads one TaskRun as an image build: a pipeline task named
// build-<image>. declared: its task declares a digest result (in the
// resolved spec the TaskRun's status carries) or gave one; digest is the
// result when it is a registry digest, "" when it is missing or malformed.
func builtImage(tr *unstructured.Unstructured) (image, digest string, declared, ok bool) {
	image, isBuild := strings.CutPrefix(tr.GetLabels()["tekton.dev/pipelineTask"], "build-")
	if !isBuild || image == "" {
		return "", "", false, false
	}
	decl, _, _ := unstructured.NestedSlice(tr.Object, "status", "taskSpec", "results")
	for _, r := range decl {
		if m, _ := r.(map[string]any); m["name"] == "digest" {
			declared = true
		}
	}
	results, _, _ := unstructured.NestedSlice(tr.Object, "status", "results")
	for _, r := range results {
		m, _ := r.(map[string]any)
		if m["name"] != "digest" {
			continue
		}
		declared = true
		if v, isStr := m["value"].(string); isStr && digestRE.MatchString(strings.TrimSpace(v)) {
			digest = strings.TrimSpace(v)
		}
	}
	return image, digest, declared, true
}

// taskResult is the trimmed value of a TaskRun's result, "" when it has none.
func taskResult(tr *unstructured.Unstructured, name string) string {
	results, _, _ := unstructured.NestedSlice(tr.Object, "status", "results")
	for _, r := range results {
		if m, _ := r.(map[string]any); m["name"] == name {
			v, _ := m["value"].(string)
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// buildRecord assembles a Record from a finished run and its TaskRuns.
func buildRecord(run *unstructured.Unstructured, rule Rule, taskRuns []unstructured.Unstructured, now time.Time) Record {
	rec := Record{
		Run:          run.GetName(),
		Pipeline:     run.GetLabels()["tekton.dev/pipeline"],
		Lane:         rule.Lane,
		Env:          rule.Env,
		Deploys:      rule.Deploys,
		Revision:     runParam(run, "revision"),
		Tag:          runTag(run),
		FromRun:      run.GetLabels()["bifrost.io/from-stg-run"],
		Cause:        run.GetLabels()["bifrost.io/cause"],
		BuildNode:    run.GetAnnotations()[AnnBuildNode],
		BuildNodeWhy: run.GetAnnotations()[AnnBuildNodeWhy],
		StartedAt:    nestedTime(run.Object, "status", "startTime"),
		CompletedAt:  nestedTime(run.Object, "status", "completionTime"),
		Repos:        map[string]RepoBuild{},
		RecordedAt:   now,
	}
	pinned := pinnedClones(run)
	paramSHA := ""
	// The run's revision stands in only for a clone TaskRun that carries no revision of its
	// own: a pipeline may clone some repos at another param (bifrost-ui at uiRevision).
	if _, inline, _ := unstructured.NestedMap(run.Object, "spec", "pipelineSpec"); !inline && fullSHA.MatchString(rec.Revision) {
		paramSHA = rec.Revision
	}
	for i := range taskRuns {
		for _, pi := range rule.Images {
			if taskRuns[i].GetLabels()["tekton.dev/pipelineTask"] != pi.Task {
				continue
			}
			if d := taskResult(&taskRuns[i], pi.Result); digestRE.MatchString(d) {
				if rec.Images == nil {
					rec.Images = map[string]string{}
				}
				rec.Images[pi.Image] = d
			} else {
				rec.Missing = append(rec.Missing, pi.Task+" ("+pi.Result+")")
			}
		}
		if image, digest, declared, ok := builtImage(&taskRuns[i]); ok {
			switch {
			case digest != "":
				if rec.Images == nil {
					rec.Images = map[string]string{}
				}
				rec.Images[image] = digest
			case declared:
				// The build owes a digest it has not given (yet): the record
				// stays incomplete and is built again while its run exists
				// (review 167 B1). A build that declares none owes none.
				rec.Missing = append(rec.Missing, taskRuns[i].GetLabels()["tekton.dev/pipelineTask"]+" (digest)")
			}
			continue
		}
		if repos, missing, ok := gateSources(rec.Pipeline, &taskRuns[i]); ok {
			for repo, sha := range repos {
				// A clone of the same repo, where there is one, is the better witness.
				if _, cloned := rec.Repos[repo]; !cloned {
					rec.Repos[repo] = RepoBuild{SHA: sha, Source: "result"}
				}
			}
			rec.Missing = append(rec.Missing, missing...)
			continue
		}
		task, repo, sha, rev, hasRev, ok := cloneOf(&taskRuns[i])
		if !ok {
			continue
		}
		switch {
		case sha != "":
			rec.Repos[repo] = RepoBuild{SHA: sha, Source: "result"}
		case pinned[task] != "":
			rec.Repos[repo] = RepoBuild{SHA: pinned[task], Source: "pinned"}
		case fullSHA.MatchString(rev):
			rec.Repos[repo] = RepoBuild{SHA: rev, Source: "param"}
		case !hasRev && paramSHA != "":
			rec.Repos[repo] = RepoBuild{SHA: paramSHA, Source: "param"}
		default:
			rec.Missing = append(rec.Missing, task)
		}
	}
	return rec
}

func recordName(run string) string { return namePrefix + run }

func labelValue(s string) string {
	s = labelSafe.ReplaceAllString(s, "-")
	if len(s) > 63 {
		s = s[:63]
	}
	return strings.Trim(s, "-._")
}

func encode(rec Record) (string, error) {
	b, err := json.Marshal(rec)
	return string(b), err
}
