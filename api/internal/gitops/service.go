package gitops

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubeapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
)

var applicationGVR = schema.GroupVersionResource{
	Group:    "argoproj.io",
	Version:  "v1alpha1",
	Resource: "applications",
}

type Service struct {
	entry          *config.ClusterEntry
	cluster        Kube
	dynamicFactory func() (dynamic.Interface, error)
	// prodApp says whether an application deploys to PROD (ApplicationView.Prod);
	// nil leaves every application's Prod false.
	prodApp func(name string) bool
}

// boundProdApp is the PROD application rule the server binds (BindProdApp);
// the rule lives in the actions catalog, which gitops does not import.
var boundProdApp func(name string) bool

// BindProdApp binds the rule that says whether an Argo CD application
// deploys to PROD. Services built after it read each application's Prod
// with it; unbound, Prod is false.
func BindProdApp(rule func(name string) bool) { boundProdApp = rule }

func NewService(entry *config.ClusterEntry, kube Kube) *Service {
	return &Service{
		entry:   entry,
		cluster: kube,
		prodApp: boundProdApp,
	}
}

func (s *Service) Apps(ctx context.Context) AppsResponse {
	now := time.Now().UTC()
	base := s.baseMeta(now)

	clientset, _, err := s.cluster.KubernetesClient()
	if err != nil {
		return s.failApps(base, err, now)
	}

	argoNS := s.entry.ResolvedArgoCDNamespace()
	appsNS := s.entry.ResolvedApplicationsNamespace()
	serverMatch := s.entry.ResolvedArgoCDServerMatch()

	if _, nsErr := clientset.CoreV1().Namespaces().Get(ctx, argoNS, metav1.GetOptions{}); nsErr != nil {
		return AppsResponse{
			ClusterID:             base.ClusterID,
			ArgoCDNamespace:       argoNS,
			ApplicationsNamespace: appsNS,
			ArgoCDStatus:          "not_installed",
			Reachability:          probe.ReachDegraded,
			Detail:                fmt.Sprintf("namespace %s not found (Argo CD not installed)", argoNS),
			Apps:                  []ApplicationView{},
			GeneratedAt:           now,
		}
	}

	serverView := findArgoCDServer(ctx, clientset, argoNS, serverMatch)
	if serverView == nil {
		return AppsResponse{
			ClusterID:             base.ClusterID,
			ArgoCDNamespace:       argoNS,
			ApplicationsNamespace: appsNS,
			ArgoCDStatus:          "not_installed",
			Reachability:          probe.ReachDegraded,
			Detail:                fmt.Sprintf("%s not detected in namespace %s", serverMatch, argoNS),
			Apps:                  []ApplicationView{},
			GeneratedAt:           now,
		}
	}

	apps, appsDetail, appsReach := s.listApplications(ctx, appsNS)
	argoStatus, reach, detail := aggregateArgoStatus(serverView, appsReach, appsDetail, len(apps))

	return AppsResponse{
		ClusterID:             base.ClusterID,
		ArgoCDNamespace:       argoNS,
		ApplicationsNamespace: appsNS,
		ArgoCDStatus:          argoStatus,
		Reachability:          reach,
		Detail:                detail,
		Server:                serverView,
		Apps:                  apps,
		GeneratedAt:           now,
	}
}

type baseMeta struct {
	ClusterID string
}

func (s *Service) baseMeta(now time.Time) baseMeta {
	id := "unknown"
	if s.entry != nil && s.entry.ID != "" {
		id = s.entry.ID
	}
	_ = now
	return baseMeta{ClusterID: id}
}

func (s *Service) failApps(base baseMeta, err error, now time.Time) AppsResponse {
	reach := probe.ReachFail
	detail := err.Error()
	if ce, ok := err.(*kubeapi.ClientError); ok {
		reach = ce.Reachability
		detail = ce.Detail
	}
	argoNS := "cicd"
	appsNS := "cicd"
	if s.entry != nil {
		argoNS = s.entry.ResolvedArgoCDNamespace()
		appsNS = s.entry.ResolvedApplicationsNamespace()
	}
	return AppsResponse{
		ClusterID:             base.ClusterID,
		ArgoCDNamespace:       argoNS,
		ApplicationsNamespace: appsNS,
		ArgoCDStatus:          "unavailable",
		Reachability:          reach,
		Detail:                detail,
		Apps:                  []ApplicationView{},
		GeneratedAt:           now,
	}
}

func findArgoCDServer(
	ctx context.Context,
	clientset kubernetes.Interface,
	namespace, match string,
) *ArgoCDServerView {
	match = strings.ToLower(match)
	deployments, _ := clientset.AppsV1().Deployments(namespace).List(ctx, metav1.ListOptions{})
	for _, d := range deployments.Items {
		if strings.Contains(strings.ToLower(d.Name), match) {
			return deploymentToServerView(d)
		}
	}
	statefulSets, _ := clientset.AppsV1().StatefulSets(namespace).List(ctx, metav1.ListOptions{})
	for _, ss := range statefulSets.Items {
		if strings.Contains(strings.ToLower(ss.Name), match) {
			return statefulSetToServerView(ss)
		}
	}
	return nil
}

func deploymentToServerView(d appsv1.Deployment) *ArgoCDServerView {
	replicas := int32(1)
	if d.Spec.Replicas != nil {
		replicas = *d.Spec.Replicas
	}
	ready := fmt.Sprintf("%d/%d", d.Status.ReadyReplicas, replicas)
	status := "Ready"
	reach := probe.ReachOK
	if d.Status.ReadyReplicas < replicas {
		status = "Progressing"
		reach = probe.ReachDegraded
	}
	if replicas > 0 && d.Status.ReadyReplicas == 0 {
		status = "Unavailable"
		reach = probe.ReachFail
	}
	return &ArgoCDServerView{
		Kind:         "Deployment",
		Name:         d.Name,
		Ready:        ready,
		Status:       status,
		Reachability: reach,
	}
}

func statefulSetToServerView(ss appsv1.StatefulSet) *ArgoCDServerView {
	replicas := int32(1)
	if ss.Spec.Replicas != nil {
		replicas = *ss.Spec.Replicas
	}
	ready := fmt.Sprintf("%d/%d", ss.Status.ReadyReplicas, replicas)
	status := "Ready"
	reach := probe.ReachOK
	if ss.Status.ReadyReplicas < replicas {
		status = "Progressing"
		reach = probe.ReachDegraded
	}
	if replicas > 0 && ss.Status.ReadyReplicas == 0 {
		status = "Unavailable"
		reach = probe.ReachFail
	}
	return &ArgoCDServerView{
		Kind:         "StatefulSet",
		Name:         ss.Name,
		Ready:        ready,
		Status:       status,
		Reachability: reach,
	}
}

func (s *Service) listApplications(ctx context.Context, namespace string) ([]ApplicationView, string, probe.Reachability) {
	dyn, err := s.buildDynamicClient()
	if err != nil {
		return []ApplicationView{}, fmt.Sprintf("applications API unavailable: %v", err), probe.ReachDegraded
	}

	list, err := dyn.Resource(applicationGVR).Namespace(namespace).List(ctx, metav1.ListOptions{})
	if err != nil {
		if isCRDMissing(err) {
			return []ApplicationView{}, "Argo CD Application CRD not registered (install Argo CD)", probe.ReachDegraded
		}
		return []ApplicationView{}, fmt.Sprintf("list applications: %v", err), probe.ReachDegraded
	}

	views := make([]ApplicationView, 0, len(list.Items))
	for _, item := range list.Items {
		view := applicationFromUnstructured(item)
		if s.prodApp != nil {
			view.Prod = s.prodApp(view.Name)
		}
		views = append(views, view)
	}
	if len(views) == 0 {
		return views, "Argo CD installed; no Application resources yet", probe.ReachOK
	}
	return views, "", probe.ReachOK
}

func (s *Service) buildDynamicClient() (dynamic.Interface, error) {
	if s.dynamicFactory != nil {
		return s.dynamicFactory()
	}
	cfg, _, err := s.cluster.RestConfig()
	if err != nil {
		return nil, err
	}
	return dynamic.NewForConfig(cfg)
}

func isCRDMissing(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "the server could not find the requested resource") ||
		strings.Contains(msg, "no matches for kind") ||
		strings.Contains(msg, "could not find the requested resource")
}

func applicationFromUnstructured(obj unstructured.Unstructured) ApplicationView {
	view := ApplicationView{
		Name:      obj.GetName(),
		Namespace: obj.GetNamespace(),
	}
	if project, ok, _ := unstructured.NestedString(obj.Object, "spec", "project"); ok {
		view.Project = project
	}
	if sync, ok, _ := unstructured.NestedString(obj.Object, "status", "sync", "status"); ok {
		view.SyncStatus = sync
	} else {
		view.SyncStatus = "Unknown"
	}
	if health, ok, _ := unstructured.NestedString(obj.Object, "status", "health", "status"); ok {
		view.HealthStatus = health
	} else {
		view.HealthStatus = "Unknown"
	}
	if rev, ok, _ := unstructured.NestedString(obj.Object, "status", "sync", "revision"); ok {
		view.Revision = rev
	}
	destNS, _, _ := unstructured.NestedString(obj.Object, "spec", "destination", "namespace")
	destName, _, _ := unstructured.NestedString(obj.Object, "spec", "destination", "name")
	view.DestinationNamespace = destNS
	switch {
	case destNS != "" && destName != "":
		view.Destination = destNS + "/" + destName
	case destNS != "":
		view.Destination = destNS
	case destName != "":
		view.Destination = destName
	}
	if repo, ok, _ := unstructured.NestedString(obj.Object, "spec", "source", "repoURL"); ok {
		view.SourceRepo = repo
	}
	if path, ok, _ := unstructured.NestedString(obj.Object, "spec", "source", "path"); ok {
		view.SourcePath = path
	}
	if rev, ok, _ := unstructured.NestedString(obj.Object, "spec", "source", "targetRevision"); ok {
		view.SourceTargetRevision = rev
	}
	if automated, ok, _ := unstructured.NestedMap(obj.Object, "spec", "syncPolicy", "automated"); ok {
		if prune, found, _ := unstructured.NestedBool(automated, "prune"); found {
			view.Prune = prune
		}
		if selfHeal, found, _ := unstructured.NestedBool(automated, "selfHeal"); found {
			view.SelfHeal = selfHeal
		}
		view.AutomatedSync = true
	}
	if history, found, _ := unstructured.NestedSlice(obj.Object, "status", "history"); found {
		view.HistoryCount = len(history)
	}
	view.Resources = parseApplicationResources(obj)
	view.Conditions = parseApplicationConditions(obj)
	view.PrimaryCondition = primaryConditionSummary(view.Conditions, view.SyncStatus)
	if phase, ok, _ := unstructured.NestedString(obj.Object, "status", "operationState", "phase"); ok {
		view.OperationPhase = phase
	}
	if msg, ok, _ := unstructured.NestedString(obj.Object, "status", "operationState", "message"); ok {
		view.OperationMessage = msg
	}
	return view
}

func parseApplicationResources(obj unstructured.Unstructured) []ApplicationResourceView {
	raw, found, err := unstructured.NestedSlice(obj.Object, "status", "resources")
	if err != nil || !found {
		return nil
	}
	out := make([]ApplicationResourceView, 0, len(raw))
	for _, item := range raw {
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		res := ApplicationResourceView{}
		if g, ok, _ := unstructured.NestedString(m, "group"); ok {
			res.Group = g
		}
		if k, ok, _ := unstructured.NestedString(m, "kind"); ok {
			res.Kind = k
		}
		if ns, ok, _ := unstructured.NestedString(m, "namespace"); ok {
			res.Namespace = ns
		}
		if n, ok, _ := unstructured.NestedString(m, "name"); ok {
			res.Name = n
		}
		if st, ok, _ := unstructured.NestedString(m, "status"); ok {
			res.Status = st
		}
		if res.Kind != "" || res.Name != "" {
			out = append(out, res)
		}
	}
	return out
}

func parseApplicationConditions(obj unstructured.Unstructured) []ApplicationConditionView {
	raw, found, err := unstructured.NestedSlice(obj.Object, "status", "conditions")
	if err != nil || !found {
		return nil
	}
	out := make([]ApplicationConditionView, 0, len(raw))
	for _, item := range raw {
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		cond := ApplicationConditionView{}
		if t, ok, _ := unstructured.NestedString(m, "type"); ok {
			cond.Type = t
		}
		if msg, ok, _ := unstructured.NestedString(m, "message"); ok {
			cond.Message = msg
		}
		if at, ok, _ := unstructured.NestedString(m, "lastTransitionTime"); ok {
			cond.LastTransitionTime = at
		}
		if cond.Type != "" || cond.Message != "" {
			out = append(out, cond)
		}
	}
	return out
}

func primaryConditionSummary(conditions []ApplicationConditionView, syncStatus string) string {
	if len(conditions) == 0 {
		return ""
	}
	priority := []string{"ComparisonError", "SyncError", "UnknownError", "DeletionError"}
	for _, want := range priority {
		for _, c := range conditions {
			if c.Type == want && c.Message != "" {
				return truncateConditionMessage(c.Message, 240)
			}
		}
	}
	if strings.EqualFold(syncStatus, "Unknown") {
		for _, c := range conditions {
			if c.Message != "" {
				return truncateConditionMessage(c.Message, 240)
			}
		}
	}
	return ""
}

func truncateConditionMessage(msg string, max int) string {
	msg = strings.TrimSpace(msg)
	if max <= 0 || len(msg) <= max {
		return msg
	}
	return msg[:max-1] + "…"
}

func aggregateArgoStatus(
	server *ArgoCDServerView,
	appsReach probe.Reachability,
	appsDetail string,
	appCount int,
) (argoStatus string, reach probe.Reachability, detail string) {
	if server.Reachability == probe.ReachFail {
		return "degraded", probe.ReachDegraded, fmt.Sprintf("%s %s not ready (%s); %s", server.Kind, server.Name, server.Ready, appsDetail)
	}
	if server.Reachability == probe.ReachDegraded {
		return "degraded", probe.ReachDegraded, fmt.Sprintf("%s %s progressing (%s); %s", server.Kind, server.Name, server.Ready, appsDetail)
	}
	if appsReach == probe.ReachFail {
		return "degraded", probe.ReachDegraded, appsDetail
	}
	if appsReach == probe.ReachDegraded {
		return "installed", probe.ReachDegraded, fmt.Sprintf("%s ready; %s", server.Name, appsDetail)
	}
	if appCount == 0 {
		return "installed", probe.ReachOK, fmt.Sprintf("%s ready; %s", server.Name, appsDetail)
	}
	// Healthy: the engine writes the sentence from server.name and the apps
	// (ISSUE-120), so detail stays empty.
	return "installed", probe.ReachOK, ""
}

func (s *Service) SyncApplication(ctx context.Context, name string) (kubeapi.ActuationResponse, error) {
	now := time.Now().UTC()
	ns := s.entry.ResolvedApplicationsNamespace()
	target := fmt.Sprintf("Application/%s/%s", ns, name)
	resp := kubeapi.ActuationResponse{
		OK:          false,
		Action:      "gitops.sync",
		Target:      target,
		Changed:     false,
		Message:     "",
		GeneratedAt: now,
	}

	dyn, err := s.buildDynamicClient()
	if err != nil {
		resp.Message = err.Error()
		return resp, err
	}

	if _, getErr := dyn.Resource(applicationGVR).Namespace(ns).Get(ctx, name, metav1.GetOptions{}); getErr != nil {
		resp.Message = fmt.Sprintf("application %s not found in %s: %v", name, ns, getErr)
		return resp, fmt.Errorf("%s", resp.Message)
	}

	patch := map[string]any{
		"operation": map[string]any{
			"initiatedBy": map[string]any{
				"username": "platform-api",
			},
			"sync": map[string]any{
				"revision": "HEAD",
			},
		},
	}
	patchBytes, err := json.Marshal(patch)
	if err != nil {
		resp.Message = err.Error()
		return resp, err
	}

	_, err = dyn.Resource(applicationGVR).Namespace(ns).Patch(
		ctx,
		name,
		types.MergePatchType,
		patchBytes,
		metav1.PatchOptions{},
	)
	if err != nil {
		resp.Message = fmt.Sprintf("sync patch failed: %v", err)
		return resp, err
	}

	resp.OK = true
	resp.Changed = true
	resp.Message = fmt.Sprintf("Sync requested for Application %s in %s", name, ns)
	return resp, nil
}

// ErrAutoSynced is RollbackApplication's refusal of an application that
// syncs itself.
var ErrAutoSynced = errors.New("gitops: the application syncs automatically")

func (s *Service) RollbackApplication(ctx context.Context, name, revision string) (kubeapi.ActuationResponse, error) {
	now := time.Now().UTC()
	ns := s.entry.ResolvedApplicationsNamespace()
	target := fmt.Sprintf("Application/%s/%s", ns, name)
	resp := kubeapi.ActuationResponse{
		OK:          false,
		Action:      "gitops.rollback",
		Target:      target,
		Changed:     false,
		GeneratedAt: now,
	}

	dyn, err := s.buildDynamicClient()
	if err != nil {
		resp.Message = err.Error()
		return resp, err
	}

	obj, err := dyn.Resource(applicationGVR).Namespace(ns).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		resp.Message = fmt.Sprintf("application %s not found in %s: %v", name, ns, err)
		return resp, fmt.Errorf("%s", resp.Message)
	}

	// 2026-11-23 (the regret inventory, Foundation): an application that
	// syncs itself (syncPolicy.automated) goes back to its target as soon as a
	// one-off sync to an older revision ends, so a rollback here undoes
	// nothing and still reads as done. Refused, saying the way that works.
	if automated, found, _ := unstructured.NestedMap(obj.Object, "spec", "syncPolicy", "automated"); found && automated != nil {
		resp.Message = fmt.Sprintf("application %s syncs automatically (syncPolicy.automated): Argo CD would sync it back to its target at once, so a rollback here undoes nothing. Revert the commit and land it through ready/, or start the delivery pipeline at the earlier commit", name)
		return resp, ErrAutoSynced
	}

	targetRevision := strings.TrimSpace(revision)
	if targetRevision == "" {
		targetRevision, err = previousHistoryRevision(obj)
		if err != nil {
			resp.Message = err.Error()
			return resp, err
		}
	}

	patch := map[string]any{
		"operation": map[string]any{
			"initiatedBy": map[string]any{
				"username": "platform-api",
			},
			"sync": map[string]any{
				"revision": targetRevision,
			},
		},
	}
	patchBytes, err := json.Marshal(patch)
	if err != nil {
		resp.Message = err.Error()
		return resp, err
	}

	_, err = dyn.Resource(applicationGVR).Namespace(ns).Patch(
		ctx,
		name,
		types.MergePatchType,
		patchBytes,
		metav1.PatchOptions{},
	)
	if err != nil {
		resp.Message = fmt.Sprintf("rollback patch failed: %v", err)
		return resp, err
	}

	resp.OK = true
	resp.Changed = true
	resp.Message = fmt.Sprintf(
		"Rollback to revision %s requested for Application %s in %s",
		targetRevision,
		name,
		ns,
	)
	return resp, nil
}

func previousHistoryRevision(obj *unstructured.Unstructured) (string, error) {
	history, found, err := unstructured.NestedSlice(obj.Object, "status", "history")
	if err != nil {
		return "", fmt.Errorf("read deployment history: %w", err)
	}
	if !found || len(history) < 2 {
		return "", fmt.Errorf("no previous deployment history (need at least 2 history entries)")
	}
	prev, ok := history[len(history)-2].(map[string]any)
	if !ok {
		return "", fmt.Errorf("invalid history entry format")
	}
	rev, ok, _ := unstructured.NestedString(prev, "revision")
	if !ok || rev == "" {
		return "", fmt.Errorf("previous history entry has no revision")
	}
	return rev, nil
}
