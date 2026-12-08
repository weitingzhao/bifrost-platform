package catalog

import (
	"context"
	"strings"
	"testing"
)

// Origin: 0.2 map line, 2026-11-20, segment 3. The index had no source for
// what runs in the cluster (107 workloads read by hand, none labelled with a
// domain); the scan now lists them and reads the table's workloads rows.

func TestTheClusterIsScannedAgainstTheWorkloadRows(t *testing.T) {
	home := tree("api/internal/a/a.go")
	read := home.Read
	home.Read = func(p string) ([]byte, bool, error) {
		if p == OwnershipPath {
			return []byte(`{"packages":{"api/internal/a":{"domains":["plan"]}},
 "workloads":{"ns1":{"domains":["tenant"]},"data/nats":{"domains":["foundation"]}}}`), true, nil
		}
		return read(p)
	}
	keys := []string{"ns1/web/deployment", "ns1/job/cronjob", "data/nats/statefulset", "data/new-thing/deployment", "other/x/daemonset"}
	s := &Scanner{Kept: memKept{}}
	s.Source = func(_ context.Context, repo string) (Tree, error) {
		if repo == ClusterRepo {
			rows, commit := s.WorkloadRows()
			return WorkloadTree(commit, keys, rows)
		}
		return home, nil
	}
	if _, err := s.ScanOnce(context.Background(), "home"); err != nil {
		t.Fatal(err)
	}
	p, err := s.ScanOnce(context.Background(), ClusterRepo)
	if err != nil {
		t.Fatal(err)
	}
	got := paths(p.Entries)
	if len(got) != 2 || got["data/new-thing"] == "" || got["other/x"] == "" || p.Commit != "c1" {
		t.Fatalf("cluster pool = %v (commit %s), want data/new-thing and other/x at the table's commit", got, p.Commit)
	}
	o, _ := s.lastOwners(ClusterRepo)
	if r := OwnerOf(o, nil, "ns1/web"); !r.Perceived || r.Domains[0] != "tenant" || r.By != "path ns1" {
		t.Fatalf("ns1/web: %+v", r)
	}
	if r := OwnerOf(o, nil, "data/nats"); !r.Perceived || r.Domains[0] != "foundation" {
		t.Fatalf("data/nats: %+v", r)
	}
}

func TestALiveListOrAnotherRepositorysFileIsASource(t *testing.T) {
	ix, err := ParseIndex([]byte(`{"classes":[
 {"class":"repository","sources":[],"live":"the organization's listing","check":"scanned"},
 {"class":"seat","sources":["infra:agent-config/charters/"],"check":"registry"},
 {"class":"x","sources":[],"check":"unseen"}]}`), "c", func(string) bool { return false }, Table{})
	if err != nil {
		t.Fatal(err)
	}
	if ix.Measured != 2 || ix.Unmeasured != 1 || len(ix.Missing) != 0 {
		t.Fatalf("%+v: a live list and a source in another repository are sources, and the latter is not looked for here", ix)
	}
}

// Origin: 2026-11-21, the compute line asked who owns the database behind
// ComputePainDbReplication; data/bifrost-postgres was in no workload row and
// in no pool entry, because CNPG pods are neither Deployments nor StatefulSets.
func TestDatabaseClustersAreReadFromTheOperatorsList(t *testing.T) {
	raw := []byte(`{"items":[
	 {"metadata":{"namespace":"data","name":"bifrost-postgres"},"spec":{"instances":2},"status":{"readyInstances":1}},
	 {"metadata":{"name":"no-namespace"}}]}`)
	got, err := ParseDatabaseClusters(raw)
	if err != nil || len(got) != 1 || got[0] != (DatabaseCluster{"data", "bifrost-postgres", 2, 1}) {
		t.Fatalf("%+v %v", got, err)
	}
	// Positive control for the pool: as a "<ns>/<name>/postgres" file with no
	// row it is an entry; a namespace row covers it.
	tree, err := WorkloadTree("c", []string{"data/bifrost-postgres/postgres"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if p := PoolOf(ClusterRepo, tree); len(p.Entries) != 1 || p.Entries[0].Path != "data/bifrost-postgres" {
		t.Errorf("no row: %+v", p.Entries)
	}
	tree, _ = WorkloadTree("c", []string{"data/bifrost-postgres/postgres"}, []byte(`{"data/bifrost-postgres":{"domains":["foundation"]}}`))
	if p := PoolOf(ClusterRepo, tree); len(p.Entries) != 0 {
		t.Errorf("row: %+v", p.Entries)
	}
	if _, err := ParseDatabaseClusters([]byte("x")); err == nil {
		t.Error("garbage parsed")
	}
}

// Origin: 2026-11-20 chief of staff's acceptance: "data tables: no table is
// owned one by one". The platform database's tables are scanned like the
// cluster's workloads: one entry per table with no row.
func TestThePlatformDatabasesTablesAreListedOneByOne(t *testing.T) {
	files := []string{"agentrt/plan_node/table", "agentrt/outbox/table", "public/schema_migrations/table"}
	tree, err := WorkloadTree("c", files, []byte(`{"agentrt/plan_node":{"domains":["plan"]}}`))
	if err != nil {
		t.Fatal(err)
	}
	p, table := poolAndTable(DatabaseRepo, tree, false)
	if table == nil || p.Total != 3 || p.OnMap != 1 || p.OffMap != 2 || p.Gap != 0 || len(p.Entries) != 2 {
		t.Fatalf("%+v", p)
	}
	if p.Entries[0].Path != "agentrt/outbox" || p.Entries[1].Path != "public/schema_migrations" {
		t.Errorf("entries %+v", p.Entries)
	}
	if len(p.Covered) != 1 || p.Covered[0].Path != "agentrt/plan_node" || p.Covered[0].ByNamespace || p.Covered[0].Kind != "table" {
		t.Errorf("covered %+v", p.Covered)
	}
}

// Origin: 0-2-catalog, 2026-12-08, 8-2-comm-desk via 11-station: the commit
// hook's boundary hint read api/internal/bus as Foundation's though the
// table's line_slices give the bus building to Bus.
func TestOwnerNamesTheLineWhoseSliceCoversThePath(t *testing.T) {
	home := tree("api/internal/bus/b.go", "api/internal/bus/wait/w.go", "api/internal/cluster/c.go")
	read := home.Read
	home.Read = func(p string) ([]byte, bool, error) {
		if p == OwnershipPath {
			return []byte(`{"domains":[{"id":"foundation","buildings":[{"id":"bus","paths":["api/internal/bus"]}]}],
 "packages":{"api/internal":{"domains":["foundation"]}},
 "workloads":{"ns1":{"domains":["foundation"]}},
 "line_slices":[{"seat":"8-2-comm-desk","domain":"foundation","buildings":["bus"],"source":"x"},
   {"seat":"8-9-wait","domain":"foundation","paths":["api/internal/bus/wait"],"source":"x"},
   {"seat":"9-other","domain":"plan","paths":["api/internal/cluster"],"source":"x"}]}`), true, nil
		}
		return read(p)
	}
	s := &Scanner{Kept: memKept{}}
	s.Source = func(context.Context, string) (Tree, error) { return home, nil }
	if _, err := s.ScanOnce(context.Background(), "home"); err != nil {
		t.Fatal(err)
	}
	for p, want := range map[string]string{
		"api/internal/bus/b.go":      "8-2-comm-desk",
		"api/internal/bus/wait/w.go": "8-9-wait", // the longer prefix
		"api/internal/cluster/c.go":  "",         // a slice of another domain does not count
	} {
		got := s.sliceLines("home", p, []string{"foundation"})
		if strings.Join(got, ",") != want {
			t.Errorf("%s: lines %v, want %q", p, got, want)
		}
	}
	if got := s.sliceLines("other", "api/internal/bus/b.go", []string{"foundation"}); got != nil {
		t.Errorf("another repository's path: %v", got)
	}
}
