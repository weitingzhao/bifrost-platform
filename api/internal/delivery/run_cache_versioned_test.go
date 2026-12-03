package delivery

import (
	"strings"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// 2026-12-03: the unit route never earned the cache: every comparison
// differed by one unit TaskRun that the list read at a newer version than
// the watch held (Pending in the list, Running in the cache, before and
// after the list). A run changing between the two reads is passed over once;
// the same cached version a second time is a stale cache and differs. The
// control is the same content at the same version, which differs at once.
func TestVersionedComparisonPassesOverARunChangingOnce(t *testing.T) {
	t.Setenv(EnvReadersCompareN, "2")
	s := cacheService(nil)
	s.SetRunCache(&fakeCache{synced: true}, nil)
	logs := capture(s)
	key := func(name, ver, shown string) string { return name + "\x00" + ver + "\x00" + shown }
	var list, cache []string
	read := func() {
		t.Helper()
		_, err := readThrough(s, routeUnitTasks, func(RunCache) []string { return cache },
			func() ([]string, error) { return list, nil }, func(v []string) []string { return v }, versionedKeys)
		if err != nil {
			t.Fatal(err)
		}
	}
	_, m0, _ := readerCounts(routeUnitTasks)
	mismatches := func() int64 { _, m, _ := readerCounts(routeUnitTasks); return m - m0 }

	list = []string{key("unit-1", "11", "Pending"), key("unit-2", "5", "Succeeded")}
	cache = []string{key("unit-1", "10", "Running"), key("unit-2", "5", "Succeeded")}
	read()
	if n := mismatches(); n != 0 {
		t.Fatalf("a run changing between the reads counted as a difference (%d): %s", n, logs())
	}
	// The cache still holds version 10 a comparison later: it stopped following.
	list = []string{key("unit-1", "12", "Succeeded"), key("unit-2", "5", "Succeeded")}
	read()
	if n := mismatches(); n != 1 || !strings.Contains(logs(), "differ: unit-1") {
		t.Fatalf("a stale cached run was passed over twice (%d): %s", n, logs())
	}
	// Control: same version, different content differs at once.
	list = []string{key("unit-1", "12", "Succeeded"), key("unit-2", "5", "Succeeded")}
	cache = []string{key("unit-1", "12", "Succeeded"), key("unit-2", "5", "Failed")}
	read()
	if n := mismatches(); n != 2 || !strings.Contains(logs(), "differ: unit-2") {
		t.Fatalf("a difference at one version was passed over (%d): %s", n, logs())
	}
	// A run only one side holds still differs.
	cache = []string{key("unit-1", "12", "Succeeded")}
	read()
	if n := mismatches(); n != 3 || !strings.Contains(logs(), "only listed: unit-2") {
		t.Fatalf("a missing run was passed over (%d): %s", n, logs())
	}
}

// unitTaskKeys carries the resourceVersion between the name and what the
// compare key shows.
func TestUnitTaskKeysCarryTheVersion(t *testing.T) {
	u := unstructured.Unstructured{Object: map[string]any{"metadata": map[string]any{"name": "unit-a", "resourceVersion": "42"}}}
	got := unitTaskKeys(func(name string, _ map[string]any) string { return name + "\x00shown" }, []unstructured.Unstructured{u})
	if len(got) != 1 || got[0] != "unit-a\x0042\x00shown" {
		t.Fatalf("keys %q", got)
	}
}
