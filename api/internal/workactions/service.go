// Package workactions runs the generic write actions from LANE-W33B.
// Namespaces, repositories, and images come from actuationpolicy, not from this package.
package workactions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	batchv1 "k8s.io/api/batch/v1"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/resource"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/utils/ptr"

	"github.com/weitingzhao/bifrost-platform/api/internal/actions"
	"github.com/weitingzhao/bifrost-platform/api/internal/actuationpolicy"
)

var pipelineRunGVR = schema.GroupVersionResource{Group: "tekton.dev", Version: "v1", Resource: "pipelineruns"}

// Clients reaches the cluster. Tests substitute both functions.
type Clients struct {
	Kube    func() (kubernetes.Interface, error)
	Dynamic func() (dynamic.Interface, error)
}

// Service is the executor behind the five actions.
type Service struct {
	// ObserveApply receives the already read plan, including unsuccessful plans.
	ObserveApply func(context.Context, Summary)
	Policy       *actuationpolicy.Policy
	Clients      Clients
	// Sync fetches the repo mirror and waits for commit before a plan run.
	// Production wires it to the delivery mirror API. Nil refuses to plan.
	Sync func(ctx context.Context, repo, commit string) error
	// Now is injectable in tests.
	Now func() time.Time
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now().UTC()
}

// Plan starts a plan-mode pipeline run and returns its name.
func (s *Service) Plan(ctx context.Context, repo, path, commit string) (string, error) {
	if err := s.Policy.RepoAllowed(repo, path); err != nil {
		return "", err
	}
	if !fullSHA(commit) {
		return "", fmt.Errorf("commit must be a 40-character hex sha")
	}
	if s.Sync == nil {
		return "", fmt.Errorf("mirror sync is not configured")
	}
	if err := s.Sync(ctx, repo, commit); err != nil {
		return "", err
	}
	name := s.objectName(ctx, "plan-"+commit[:8], func() string {
		return fmt.Sprintf("plan-%s-%d", commit[:8], s.now().Unix())
	})
	if err := s.startRun(ctx, name, "plan", repo, path, commit, false, ""); err != nil {
		return "", err
	}
	return name, nil
}

// Apply starts apply-mode for a successful plan. It does not prune.
func (s *Service) Apply(ctx context.Context, planID string) (map[string]any, error) {
	summary, err := s.Summarize(ctx, planID)
	if s.ObserveApply != nil {
		s.ObserveApply(ctx, summary)
	}
	if err != nil {
		return nil, err
	}
	if !summary.Ready || summary.Policy != "pass" {
		return nil, fmt.Errorf("plan is not a successful policy pass")
	}
	tier, err := s.Policy.ManifestTier(summary.Namespaces, summary.Daemon)
	if err != nil {
		return nil, err
	}
	if tier == "X" {
		return nil, fmt.Errorf("plan renders a daemon deployment and cannot be applied")
	}
	migrated := 0
	for _, obj := range summary.Objects {
		switch obj.Ownership {
		case "", "ssa":
		case "migrate":
			// The apply pipeline decides which namespace/kind may migrate (a
			// closed list in a card-only object), and the signed release policy
			// never covers a migrating object, so every migration reaches an
			// approval card that names it. KindAllowed below still refuses a
			// namespace or kind outside the apply allow-list.
			migrated++
		default:
			return nil, fmt.Errorf("unknown ownership %q for %s/%s", obj.Ownership, obj.Namespace, obj.Name)
		}
		if err := s.Policy.KindAllowed(obj.Namespace, obj.Kind); err != nil {
			return nil, err
		}
	}
	name := s.objectName(ctx, "apply-"+planID, func() string { return applyRunName(planID, s.now()) })
	if err := s.startRun(ctx, name, "apply", summary.Repo, summary.Path, summary.Commit, onlyFromMain(tier, summary.Objects), planID); err != nil {
		return nil, err
	}
	return map[string]any{
		"apply_run": name,
		"plan_id":   planID,
		"tier":      tier,
		"objects":   len(summary.Objects),
		"migrated":  migrated,
	}, nil
}

// onlyFromMain says whether the apply run must take its commit from main:
// when the platform's tier or the tier the plan run gave any object is C or
// D. The plan run reads the policy copy in its ConfigMap, which can lag the
// platform's; the run refuses a C object without requireOnMain, so the
// stricter of the two is sent.
func onlyFromMain(tier string, objects []Object) bool {
	if tier == "C" || tier == "D" {
		return true
	}
	for _, o := range objects {
		if o.Tier == "C" || o.Tier == "D" {
			return true
		}
	}
	return false
}

// Object is one rendered resource.
type Object struct {
	Namespace string `json:"namespace"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Tier      string `json:"tier"`
	Ownership string `json:"ownership,omitempty"`
	// Changed is the plan run's server-side diff of the object against the
	// cluster: false when applying it would change nothing. Absent from plans
	// made before the run recorded it.
	Changed *bool `json:"changed,omitempty"`
}

// Summary is what an approval card shows for a plan.
type Summary struct {
	Ready      bool
	Policy     string
	Namespaces []string
	Daemon     bool
	Objects    []Object
	Migrated   int
	Repo       string
	Path       string
	Commit     string
	Logs       string
}

// ManagedBy is one entry of an object's metadata.managedFields.
type ManagedBy struct{ Manager, Operation string }

// LiveManagers reads the cluster's copy of one object the applier may write
// and returns its managedFields entries; found is false when the object
// does not exist. The release policy asks it whether the applier applied an
// object before: a plan's ownership does not say (a new object plans as
// "ssa" too). The kind must be one the allow-list names for the namespace;
// the group's preferred version is asked of the cluster.
func (s *Service) LiveManagers(ctx context.Context, namespace, kind, name string) ([]ManagedBy, bool, error) {
	list := s.Policy.Apply.Resources
	if namespace == s.Policy.Delivery.Namespace {
		list = s.Policy.Apply.CicdResources
	}
	var res *actuationpolicy.Resource
	for i := range list {
		if list[i].Kind == kind {
			res = &list[i]
			break
		}
	}
	if res == nil || res.Resource == "" || namespace == "" || name == "" {
		return nil, false, fmt.Errorf("kind %s is not one the applier writes in %s", kind, namespace)
	}
	version := "v1"
	if res.Group != "" {
		cs, err := s.Clients.Kube()
		if err != nil {
			return nil, false, err
		}
		groups, err := cs.Discovery().ServerGroups()
		if err != nil {
			return nil, false, err
		}
		version = ""
		for _, g := range groups.Groups {
			if g.Name == res.Group {
				version = g.PreferredVersion.Version
			}
		}
		if version == "" {
			return nil, false, fmt.Errorf("the cluster does not serve %s", res.Group)
		}
	}
	dyn, err := s.Clients.Dynamic()
	if err != nil {
		return nil, false, err
	}
	gvr := schema.GroupVersionResource{Group: res.Group, Version: version, Resource: res.Resource}
	obj, err := dyn.Resource(gvr).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
	if apierrors.IsNotFound(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	var out []ManagedBy
	for _, m := range obj.GetManagedFields() {
		out = append(out, ManagedBy{Manager: m.Manager, Operation: string(m.Operation)})
	}
	return out, true, nil
}

// Summarize reads a plan PipelineRun. Ready is false until it succeeds.
func (s *Service) Summarize(ctx context.Context, planID string) (Summary, error) {
	var out Summary
	dyn, err := s.Clients.Dynamic()
	if err != nil {
		return out, err
	}
	ns := s.Policy.Delivery.Namespace
	obj, err := dyn.Resource(pipelineRunGVR).Namespace(ns).Get(ctx, planID, metav1.GetOptions{})
	if err != nil {
		return out, err
	}
	var mode string
	out.Repo, out.Path, out.Commit, mode = paramsOf(obj)
	out.Logs = fmt.Sprintf("/api/v1/delivery/runs/%s/logs", planID)
	succeeded := condition(obj, "Succeeded")
	out.Policy, _ = resultOf(obj, "policy")
	raw, _ := resultOf(obj, "objects")
	if raw != "" {
		if err := json.Unmarshal([]byte(raw), &out.Objects); err != nil {
			return out, fmt.Errorf("read plan objects: %w", err)
		}
	}
	seen := map[string]bool{}
	for _, o := range out.Objects {
		if o.Ownership == "migrate" {
			out.Migrated++
		}
		if !seen[o.Namespace] {
			seen[o.Namespace] = true
			out.Namespaces = append(out.Namespaces, o.Namespace)
		}
		if o.Kind == "Deployment" && o.Name == s.Policy.Apply.DaemonDeployment {
			out.Daemon = true
		}
	}
	out.Ready = succeeded && out.Policy == "pass" && planRunOK(obj, s.Policy.Delivery.Pipeline, mode)
	return out, nil
}

// planRunOK is the identity of a plan this service started.
// Anything else is not ready, even when a result says pass.
func planRunOK(obj *unstructured.Unstructured, pipeline, mode string) bool {
	labels := obj.GetLabels()
	if labels["bifrost.io/trigger"] != "platform-api" || labels["bifrost.io/mode"] != "plan" {
		return false
	}
	if mode != "plan" {
		return false
	}
	name, found, _ := unstructured.NestedString(obj.Object, "spec", "pipelineRef", "name")
	if !found || name != pipeline || name == "" {
		return false
	}
	if _, found, _ := unstructured.NestedFieldNoCopy(obj.Object, "spec", "pipelineRef", "resolver"); found {
		return false
	}
	if _, found, _ := unstructured.NestedFieldNoCopy(obj.Object, "spec", "pipelineRef", "params"); found {
		return false
	}
	if _, found, _ := unstructured.NestedFieldNoCopy(obj.Object, "spec", "pipelineRef", "bundle"); found {
		return false
	}
	return true
}

// objectName is the approval id and attempt when the call is an approval
// execution. A direct call has no approval, so it keeps a clock suffix.
func (s *Service) objectName(ctx context.Context, base string, clockName func() string) string {
	if att, ok := actions.CreateAttemptFrom(ctx); ok {
		return nameForAttempt(base, att)
	}
	return clockName()
}

// NameForAttempt is the object name an approval execution uses.
func NameForAttempt(base string, att actions.CreateAttempt) string {
	return nameForAttempt(base, att)
}

// nameForAttempt is a DNS-1123 name of at most 63 characters. The suffix is
// the approval id and the attempt, so a retry of the same attempt reads the
// same object instead of minting another one.
func nameForAttempt(base string, att actions.CreateAttempt) string {
	return actions.ObjectName(base, att)
}

// uncertainRead is a timeout, server timeout, or cancelled context on a GET.
// The create has not been attempted, so the approval may be retried.
func uncertainRead(err error) bool {
	if err == nil {
		return false
	}
	return apierrors.IsTimeout(err) || apierrors.IsServerTimeout(err) ||
		errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}

func classifyRead(err error) error {
	if err == nil || apierrors.IsNotFound(err) {
		return nil
	}
	if uncertainRead(err) {
		return actions.Transient(err.Error())
	}
	return err
}

// applyRunName is the direct-call name (no approval attempt on the context).
// A plan whose apply failed can be applied again under a new approval
// (TD-276). The plan id is also a label. Approval executions use
// nameForAttempt instead of this clock suffix.
func applyRunName(planID string, now time.Time) string {
	suffix := fmt.Sprintf("-%d", now.Unix())
	base := trimName("apply-" + planID)
	if len(base)+len(suffix) > 63 {
		base = strings.Trim(base[:63-len(suffix)], "-")
	}
	return base + suffix
}

func (s *Service) startRun(ctx context.Context, name, mode, repo, path, commit string, requireMain bool, planID string) error {
	dyn, err := s.Clients.Dynamic()
	if err != nil {
		return err
	}
	require := "false"
	if requireMain {
		require = "true"
	}
	d := s.Policy.Delivery
	labels := map[string]any{
		"tekton.dev/pipeline": d.Pipeline,
		"bifrost.io/trigger":  "platform-api",
		"bifrost.io/mode":     mode,
	}
	if planID != "" {
		labels["bifrost.io/plan"] = trimName(planID)
	}
	meta := map[string]any{
		"name":      name,
		"namespace": d.Namespace,
		"labels":    labels,
	}
	if ann := annotationAny(actions.IdentityAnnotations(ctx)); len(ann) > 0 {
		meta["annotations"] = ann
	}
	obj := &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "tekton.dev/v1",
		"kind":       "PipelineRun",
		"metadata":   meta,
		"spec": map[string]any{
			"pipelineRef": map[string]any{"name": d.Pipeline},
			"taskRunTemplate": map[string]any{
				"serviceAccountName": d.ServiceAccount,
			},
			"params": []any{
				param("mode", mode),
				param("repo", repo),
				param("path", path),
				param("commit", commit),
				param("giteaBase", d.GiteaBase),
				param("giteaOrg", d.GiteaOrg),
				param("requireOnMain", require),
			},
		},
	}}
	res := dyn.Resource(pipelineRunGVR).Namespace(d.Namespace)
	if _, err := res.Get(ctx, name, metav1.GetOptions{}); err == nil {
		return actions.ObjectExists(ctx, d.Namespace, name)
	} else if !apierrors.IsNotFound(err) {
		return classifyRead(err)
	}
	_, err = res.Create(ctx, obj, metav1.CreateOptions{})
	if apierrors.IsAlreadyExists(err) {
		return actions.ObjectExists(ctx, d.Namespace, name)
	}
	return actions.ClassifyCreate(err)
}

func annotationAny(ann map[string]string) map[string]any {
	if len(ann) == 0 {
		return nil
	}
	out := make(map[string]any, len(ann))
	for k, v := range ann {
		out[k] = v
	}
	return out
}

func mergeAnnotations(base map[string]string, extra map[string]string) map[string]string {
	if len(extra) == 0 {
		return base
	}
	if base == nil {
		base = map[string]string{}
	}
	for k, v := range extra {
		base[k] = v
	}
	return base
}

func param(name, value string) map[string]any {
	return map[string]any{"name": name, "value": value}
}

// CreateJobFromCronJob instantiates one Job the way kubectl create job --from does.
func (s *Service) CreateJobFromCronJob(ctx context.Context, namespace, cronjob, requester string) (map[string]any, error) {
	if _, err := s.Policy.JobTier(namespace); err != nil {
		return nil, err
	}
	cs, err := s.Clients.Kube()
	if err != nil {
		return nil, err
	}
	cj, err := cs.BatchV1().CronJobs(namespace).Get(ctx, cronjob, metav1.GetOptions{})
	if err != nil {
		return nil, err
	}
	name := s.objectName(ctx, cronjob+"-manual", func() string {
		return trimName(fmt.Sprintf("%s-manual-%s", cronjob, s.now().UTC().Format("20060102150405")))
	})
	if _, err := cs.BatchV1().Jobs(namespace).Get(ctx, name, metav1.GetOptions{}); err == nil {
		return nil, actions.ObjectExists(ctx, namespace, name)
	} else if !apierrors.IsNotFound(err) {
		return nil, classifyRead(err)
	}
	job := &batchv1.Job{
		ObjectMeta: metav1.ObjectMeta{
			Name:      name,
			Namespace: namespace,
			Annotations: mergeAnnotations(map[string]string{
				"cronjob.kubernetes.io/instantiate": "manual",
			}, actions.IdentityAnnotations(ctx)),
			Labels: map[string]string{
				"bifrost.io/requested-by": sanitizeLabel(requester),
			},
		},
		Spec: cj.Spec.JobTemplate.Spec,
	}
	created, err := cs.BatchV1().Jobs(namespace).Create(ctx, job, metav1.CreateOptions{})
	if apierrors.IsAlreadyExists(err) {
		return nil, actions.ObjectExists(ctx, namespace, name)
	}
	if err != nil {
		return nil, actions.ClassifyCreate(err)
	}
	return map[string]any{"namespace": created.Namespace, "job": created.Name}, nil
}

// DeleteFinished deletes Complete or Failed Jobs, and probe Pods this lane left behind.
func (s *Service) DeleteFinished(ctx context.Context, namespace string, names []string, selector string) (map[string]any, error) {
	if err := s.Policy.CleanupAllowed(namespace); err != nil {
		return nil, err
	}
	selector = strings.TrimSpace(selector)
	if (len(names) == 0) == (selector == "") {
		return nil, fmt.Errorf("provide exactly one of names or label_selector")
	}
	cs, err := s.Clients.Kube()
	if err != nil {
		return nil, err
	}
	var jobs []batchv1.Job
	if len(names) > 0 {
		for _, name := range names {
			job, err := cs.BatchV1().Jobs(namespace).Get(ctx, name, metav1.GetOptions{})
			if err != nil {
				return nil, err
			}
			jobs = append(jobs, *job)
		}
	} else {
		list, err := cs.BatchV1().Jobs(namespace).List(ctx, metav1.ListOptions{LabelSelector: selector})
		if err != nil {
			return nil, err
		}
		jobs = list.Items
	}
	deleted := []string{}
	policy := metav1.DeletePropagationBackground
	for _, job := range jobs {
		if !finished(job) {
			continue
		}
		if err := cs.BatchV1().Jobs(namespace).Delete(ctx, job.Name, metav1.DeleteOptions{PropagationPolicy: &policy}); err != nil && !apierrors.IsNotFound(err) {
			return nil, err
		}
		deleted = append(deleted, job.Name)
	}
	pods, err := cs.CoreV1().Pods(namespace).List(ctx, metav1.ListOptions{LabelSelector: "bifrost.io/probe=true"})
	if err != nil {
		return nil, err
	}
	probePods := []string{}
	for _, pod := range pods.Items {
		if pod.Status.Phase != corev1.PodSucceeded && pod.Status.Phase != corev1.PodFailed {
			continue
		}
		if err := cs.CoreV1().Pods(namespace).Delete(ctx, pod.Name, metav1.DeleteOptions{}); err != nil && !apierrors.IsNotFound(err) {
			return nil, err
		}
		probePods = append(probePods, pod.Name)
	}
	return map[string]any{"jobs": deleted, "probe_pods": probePods}, nil
}

// Probe starts a one-shot Job. envFromDeploy copies that Deployment's first container env.
func (s *Service) Probe(ctx context.Context, namespace, image string, command, args []string, envFromDeploy string, timeout int, requester string) (map[string]any, error) {
	envFrom := strings.TrimSpace(envFromDeploy) != ""
	if _, err := s.Policy.ProbeTier(namespace, image, envFrom); err != nil {
		return nil, err
	}
	seconds, err := s.Policy.Timeout(timeout)
	if err != nil {
		return nil, err
	}
	if len(command) == 0 {
		return nil, fmt.Errorf("command is required")
	}
	cs, err := s.Clients.Kube()
	if err != nil {
		return nil, err
	}
	var env []corev1.EnvVar
	var envFromSrc []corev1.EnvFromSource
	if envFrom {
		dep, err := cs.AppsV1().Deployments(namespace).Get(ctx, envFromDeploy, metav1.GetOptions{})
		if err != nil {
			return nil, err
		}
		if len(dep.Spec.Template.Spec.Containers) == 0 {
			return nil, fmt.Errorf("deployment has no containers")
		}
		src := dep.Spec.Template.Spec.Containers[0]
		env = append([]corev1.EnvVar{}, src.Env...)
		envFromSrc = append([]corev1.EnvFromSource{}, src.EnvFrom...)
	}
	name := s.objectName(ctx, "probe", func() string {
		return trimName("probe-" + s.now().UTC().Format("20060102150405"))
	})
	if _, err := cs.BatchV1().Jobs(namespace).Get(ctx, name, metav1.GetOptions{}); err == nil {
		return nil, actions.ObjectExists(ctx, namespace, name)
	} else if !apierrors.IsNotFound(err) {
		return nil, classifyRead(err)
	}
	deadline := int64(seconds)
	job := &batchv1.Job{
		ObjectMeta: metav1.ObjectMeta{
			Name:        name,
			Namespace:   namespace,
			Annotations: actions.IdentityAnnotations(ctx),
			Labels: map[string]string{
				"bifrost.io/probe":        "true",
				"bifrost.io/requested-by": sanitizeLabel(requester),
			},
		},
		Spec: batchv1.JobSpec{
			BackoffLimit:            ptr.To(int32(0)),
			TTLSecondsAfterFinished: ptr.To(int32(3600)),
			ActiveDeadlineSeconds:   &deadline,
			Template: corev1.PodTemplateSpec{
				ObjectMeta: metav1.ObjectMeta{Labels: map[string]string{"bifrost.io/probe": "true"}},
				Spec: corev1.PodSpec{
					RestartPolicy:                corev1.RestartPolicyNever,
					AutomountServiceAccountToken: ptr.To(false),
					ServiceAccountName:           "default",
					// Same race wait-pg covers: a new pod IP is not in the
					// NetworkPolicy for a few seconds, and the first dial is refused.
					InitContainers: []corev1.Container{{
						Name:    "wait-net",
						Image:   image,
						Command: []string{"sh", "-c", "sleep 8"},
						Resources: corev1.ResourceRequirements{
							Limits: corev1.ResourceList{
								corev1.ResourceCPU:    resource.MustParse("100m"),
								corev1.ResourceMemory: resource.MustParse("64Mi"),
							},
						},
					}},
					Containers: []corev1.Container{{
						Name:    "probe",
						Image:   image,
						Command: command,
						Args:    args,
						Env:     env,
						EnvFrom: envFromSrc,
						Resources: corev1.ResourceRequirements{
							Limits: corev1.ResourceList{
								corev1.ResourceCPU:    resource.MustParse("500m"),
								corev1.ResourceMemory: resource.MustParse("256Mi"),
							},
						},
					}},
				},
			},
		},
	}
	created, err := cs.BatchV1().Jobs(namespace).Create(ctx, job, metav1.CreateOptions{})
	if apierrors.IsAlreadyExists(err) {
		return nil, actions.ObjectExists(ctx, namespace, name)
	}
	if err != nil {
		return nil, actions.ClassifyCreate(err)
	}
	// The Job's pod is named <job>-<suffix>, unknown here: the output is read with the
	// MCP tool get_pod_logs, which finds the pod from the job name.
	return map[string]any{"namespace": created.Namespace, "job": created.Name, "logs": fmt.Sprintf("get_pod_logs namespace=%s job=%s", created.Namespace, created.Name)}, nil
}

func finished(job batchv1.Job) bool {
	for _, c := range job.Status.Conditions {
		if (c.Type == batchv1.JobComplete || c.Type == batchv1.JobFailed) && c.Status == corev1.ConditionTrue {
			return true
		}
	}
	return false
}

func fullSHA(s string) bool {
	if len(s) != 40 {
		return false
	}
	for _, r := range s {
		switch {
		case r >= '0' && r <= '9', r >= 'a' && r <= 'f':
		default:
			return false
		}
	}
	return true
}

func trimName(name string) string {
	name = sanitizeLabel(name)
	if len(name) > 63 {
		name = strings.Trim(name[:63], "-")
	}
	if name == "" {
		return "job"
	}
	return name
}

func sanitizeLabel(v string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(v) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			b.WriteRune(r)
		} else {
			b.WriteByte('-')
		}
	}
	s := strings.Trim(b.String(), "-._")
	if s == "" {
		return "unknown"
	}
	if len(s) > 63 {
		s = strings.Trim(s[:63], "-._")
	}
	return s
}

func paramsOf(obj *unstructured.Unstructured) (repo, path, commit, mode string) {
	raw, _, _ := unstructured.NestedSlice(obj.Object, "spec", "params")
	for _, item := range raw {
		m, _ := item.(map[string]any)
		name, _ := m["name"].(string)
		value, _ := m["value"].(string)
		switch name {
		case "repo":
			repo = value
		case "path":
			path = value
		case "commit":
			commit = value
		case "mode":
			mode = value
		}
	}
	return repo, path, commit, mode
}

func resultOf(obj *unstructured.Unstructured, name string) (string, bool) {
	raw, _, _ := unstructured.NestedSlice(obj.Object, "status", "results")
	for _, item := range raw {
		m, _ := item.(map[string]any)
		if n, _ := m["name"].(string); n == name {
			v, _ := m["value"].(string)
			return v, true
		}
	}
	return "", false
}

func condition(obj *unstructured.Unstructured, want string) bool {
	raw, _, _ := unstructured.NestedSlice(obj.Object, "status", "conditions")
	for _, item := range raw {
		m, _ := item.(map[string]any)
		t, _ := m["type"].(string)
		st, _ := m["status"].(string)
		if t == want && st == "True" {
			return true
		}
	}
	return false
}

// ApplyRunOutcome reads an apply PipelineRun this service started: done is
// false while it runs; when it is done, ok says it succeeded and why the
// reason it did not (the condition's own words). A run that cannot be read is
// an error, not "still running" (origin: #607, a card that said executed while
// its apply run had failed because the commit was not reachable from main).
func (s *Service) ApplyRunOutcome(ctx context.Context, name string) (done, ok bool, why string, err error) {
	dyn, err := s.Clients.Dynamic()
	if err != nil {
		return false, false, "", err
	}
	obj, err := dyn.Resource(pipelineRunGVR).Namespace(s.Policy.Delivery.Namespace).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		return false, false, "", err
	}
	raw, _, _ := unstructured.NestedSlice(obj.Object, "status", "conditions")
	for _, item := range raw {
		m, _ := item.(map[string]any)
		if t, _ := m["type"].(string); t != "Succeeded" {
			continue
		}
		switch st, _ := m["status"].(string); st {
		case "True":
			return true, true, "", nil
		case "False":
			reason, _ := m["reason"].(string)
			message, _ := m["message"].(string)
			return true, false, strings.TrimSpace(reason + ": " + message), nil
		}
	}
	return false, false, "", nil
}
