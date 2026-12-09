package catalog

import "testing"

// Test source: m_01M9DZTFRH (the payload's blocks add up to the payload's
// files; a repository counted as one whole is not read inside).
func TestDomainParts(t *testing.T) {
	domains := []contractDomain{{ID: "plan"}, {ID: "payload", Parts: []domainPartRow{
		{ID: "trade", Name: "Trade", Repositories: []string{"a", "b"}, Workloads: []string{"prod", "data/redis"}},
		{ID: "finance", Name: "Finance", Repositories: []string{"f"}, Workloads: []string{"data/finance-backup"}},
		{ID: "gone", Name: "Gone", Repositories: []string{"g"}},
	}}}
	inv := []RepoCount{{Repo: "a", Measured: true, Total: 3}, {Repo: "b", Measured: true, Total: 4}, {Repo: "f", Measured: true, Whole: true, Total: 5}, {Repo: "g"}}
	got := domainParts(domains, inv, map[string][]string{"payload": {"prod/api", "prod/web", "data/redis", "data/finance-backup", "data/other"}})
	if len(got) != 4 {
		t.Fatalf("%+v", got)
	}
	tr, f, g, rest := got[0], got[1], got[2], got[3]
	if *tr.Files != 7 || !tr.Inside || *tr.Workloads != 3 || tr.Seat != "" {
		t.Errorf("trade: %+v", tr)
	}
	if *f.Files != 5 || f.Inside || *f.Workloads != 1 {
		t.Errorf("finance: %+v", f)
	}
	if g.Files != nil || g.Inside || *g.Workloads != 0 {
		t.Errorf("a repository not measured is unknown, not 0: %+v", g)
	}
	if rest.ID != "" || *rest.Workloads != 1 {
		t.Errorf("a workload in no part still counts: %+v", rest)
	}
	if p := domainParts(domains, inv, nil); len(p) != 3 || p[0].Workloads != nil {
		t.Errorf("workloads not read: %+v", p)
	}
}
