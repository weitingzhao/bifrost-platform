package catalog

import (
	"encoding/json"
	"path"
	"sort"
	"strings"
)

// The payload domain's Go packages in the repository whose table names the
// domains: how many there are and how many Go files they hold, kept each
// round and copied into the day's point. Reported only: no check reads them.

const keptPayload = "payload-packages"

// PayloadPackages is the kept reading.
type PayloadPackages struct {
	Commit   string   `json:"commit"`
	Packages []string `json:"packages"`
	// GoFiles counts the .go files directly in those packages, tests
	// included; TestFiles the _test.go among them.
	GoFiles   int `json:"go_files"`
	TestFiles int `json:"test_files"`
}

// keepPayload keeps the package rows naming OutOfScopeDomain and their Go
// files at t.
func (s *Scanner) keepPayload(t Tree, table Table) {
	k := PayloadPackages{Commit: t.Commit, Packages: []string{}}
	in := map[string]bool{}
	for dir := range table.Packages {
		for _, d := range table.Domains[dir] {
			if d == OutOfScopeDomain {
				in[dir] = true
				k.Packages = append(k.Packages, dir)
				break
			}
		}
	}
	sort.Strings(k.Packages)
	for _, f := range t.Files {
		if strings.HasSuffix(f, ".go") && in[path.Dir(f)] {
			k.GoFiles++
			if strings.HasSuffix(f, "_test.go") {
				k.TestFiles++
			}
		}
	}
	if out, err := json.Marshal(k); err == nil {
		_ = s.kept().Write(keptPayload, out)
	}
}

// DailyPayload is the day's payload package counts. Added and Removed are
// the packages that differ from the day before's point.
type DailyPayload struct {
	Packages  int      `json:"packages"`
	GoFiles   int      `json:"go_files"`
	TestFiles int      `json:"test_files"`
	Added     []string `json:"added,omitempty"`
	Removed   []string `json:"removed,omitempty"`
	List      []string `json:"list"`
}

// dailyPayload is today's point against the last kept day before it.
func (s *Scanner) dailyPayload(days []DailyPoint, date string) *DailyPayload {
	raw, err := s.kept().Read(keptPayload)
	var k PayloadPackages
	if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
		return nil
	}
	p := &DailyPayload{Packages: len(k.Packages), GoFiles: k.GoFiles, TestFiles: k.TestFiles, List: k.Packages}
	var prev *DailyPayload
	for i := range days {
		if days[i].Date < date && days[i].Payload != nil {
			prev = days[i].Payload
		}
	}
	if prev != nil {
		was := map[string]bool{}
		for _, x := range prev.List {
			was[x] = true
		}
		now := map[string]bool{}
		for _, x := range k.Packages {
			now[x] = true
			if !was[x] {
				p.Added = append(p.Added, x)
			}
		}
		for _, x := range prev.List {
			if !now[x] {
				p.Removed = append(p.Removed, x)
			}
		}
	}
	return p
}
