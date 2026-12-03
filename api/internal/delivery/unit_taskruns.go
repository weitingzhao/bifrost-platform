package delivery

import (
	"context"
	"errors"
	"sort"
	"strings"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// UnitTaskRuns lists the TaskRuns of unit tasks in the delivery namespace:
// the ones carrying the label, whatever its value (CI design v4, landing
// stage 2 block 2-C). selector narrows it further ("" for all of them).
//
// The unit plan's reads go through the unit cache once it has earned it
// (readThrough, 2026-11-18, agreed with the CI line): side by side with the
// list until the comparisons are clean, a sample after that. The list and
// the plans are verification's readings (CIRunReadings, UnitTaskReadings):
// unbound, the list is an error and every read goes to the cluster.
func (s *Service) UnitTaskRuns(ctx context.Context, label, selector string) ([]unstructured.Unstructured, error) {
	listRuns := ciRuns().UnitTaskRuns
	list := func() ([]unstructured.Unstructured, error) {
		if listRuns == nil {
			return nil, errors.New(errUnitTaskRunUnbound)
		}
		lctx, cancel := stgContext(ctx)
		defer cancel()
		dyn, err := s.buildDynamicClient()
		if err != nil {
			return nil, err
		}
		return listRuns(lctx, dyn, s.PipelinesNamespace(), label, selector)
	}
	units := unitTasks()
	if units.PlanOfSelector == nil || units.CompareKey == nil {
		return list()
	}
	plan, ok := units.PlanOfSelector(label, selector)
	r := s.syncedCache()
	if !ok || r == nil {
		return list()
	}
	uc, ok := r.cache.(UnitTaskCache)
	if !ok || !uc.UnitTasksSynced() {
		return list()
	}
	return readThrough(s, routeUnitTasks, func(RunCache) []unstructured.Unstructured {
		return uc.UnitTaskObjects(plan)
	}, list, func(items []unstructured.Unstructured) []string { return unitTaskKeys(units.CompareKey, items) }, versionedKeys)
}

// UnitTaskCache is the part of the gate's cache that holds the unit TaskRuns.
type UnitTaskCache interface {
	UnitTasksSynced() bool
	// UnitTaskObjects is the unit TaskRuns of one plan, or of all ("").
	UnitTaskObjects(plan string) []unstructured.Unstructured
}

// unitTaskKeys is what the side-by-side compares, sorted by name, each with
// its resourceVersion (diffVersioned): unit TaskRuns are compared while they
// run.
func unitTaskKeys(compareKey func(name string, obj map[string]any) string, items []unstructured.Unstructured) []string {
	out := make([]string, 0, len(items))
	for i := range items {
		name, shown, _ := strings.Cut(compareKey(items[i].GetName(), items[i].Object), "\x00")
		out = append(out, name+"\x00"+items[i].GetResourceVersion()+"\x00"+shown)
	}
	sort.Strings(out)
	return out
}

// CreateUnitTaskRun creates the TaskRun; one of that name being there
// already is not an error and reports false: a unit's run is named by its
// plan and number, so asking twice starts it once. Whether the run that is
// there is the asker's (the same plan label) is the asker's to check
// (unitexec.Advance, TD-573).
func (s *Service) CreateUnitTaskRun(ctx context.Context, obj map[string]any) (bool, error) {
	ctx, cancel := stgContext(ctx)
	defer cancel()
	dyn, err := s.buildDynamicClient()
	if err != nil {
		return false, err
	}
	_, err = dyn.Resource(taskRunGVR).Namespace(s.PipelinesNamespace()).Create(ctx, &unstructured.Unstructured{Object: obj}, metav1.CreateOptions{})
	if apierrors.IsAlreadyExists(err) {
		return false, nil
	}
	return err == nil, err
}

// UnitTaskRuns and CreateUnitTaskRun, for runtime wiring.
func (h *Handler) UnitTaskRuns(ctx context.Context, label, selector string) ([]unstructured.Unstructured, error) {
	return h.svc.UnitTaskRuns(ctx, label, selector)
}

func (h *Handler) CreateUnitTaskRun(ctx context.Context, obj map[string]any) (bool, error) {
	return h.svc.CreateUnitTaskRun(ctx, obj)
}

// PipelinesNamespace is where the platform's runs live, for runtime wiring.
func (h *Handler) PipelinesNamespace() string { return h.svc.PipelinesNamespace() }
