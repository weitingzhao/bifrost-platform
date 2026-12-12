package evalreadings

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

// Every reading has an owner that the ownership table names, and no row of
// the table is left over. Origin: 2026-12-10, m_01M9GFB1E3 (a reader split
// the readings by domain from a list of its own).
func TestEveryReadingHasAnOwner(t *testing.T) {
	names := map[string]bool{}
	list, err := Compute(context.Background(), nil, nil, Lookups{}, ClosedWindow(time.Now(), 1))
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range list {
		names[r.Name] = true
	}
	files, _ := filepath.Glob("*.go")
	lit := regexp.MustCompile(`Reading\{Name:\s*"([a-z0-9_]+)"`)
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range lit.FindAllStringSubmatch(string(b), -1) {
			names[m[1]] = true
		}
	}
	if len(names) < 120 {
		t.Fatalf("only %d names read", len(names))
	}
	b, err := os.ReadFile("../../../config/domain-ownership.json")
	if err != nil {
		t.Fatal(err)
	}
	var table struct {
		Domains []struct {
			ID string `json:"id"`
		} `json:"domains"`
	}
	if err := json.Unmarshal(b, &table); err != nil {
		t.Fatal(err)
	}
	domains := map[string]bool{}
	for _, d := range table.Domains {
		domains[d.ID] = true
	}
	for n := range names {
		if readingOwner(n) == "" {
			t.Errorf("%s has no owner: name its domain in readingOwners", n)
		}
	}
	for k, d := range readingOwners {
		if !domains[d] {
			t.Errorf("%s: %s is no domain of config/domain-ownership.json", k, d)
		}
	}
}

func TestReadingOwnerTakesTheLongestName(t *testing.T) {
	for name, want := range map[string]string{
		"ci_success_ratio": "verification", "ci_reply_no_brief_ratio": "ui", "law_scan_words": "plan",
		"law_scan_ui_page_logic": "ui", "owner_thread_messages": "plan", "owner_actions": "approvals",
		"line_out_of_domain": "foundation", "nothing_known": "", "nothing": "",
	} {
		if got := readingOwner(name); got != want {
			t.Errorf("%s: %q, want %q", name, got, want)
		}
	}
}

// The field is in what the route answers, in a plain read and a compared one.
func TestHandlerAnswersOwnerDomain(t *testing.T) {
	h := Handler(nil, nil, Lookups{}, nil)
	for _, q := range []string{"days=1", "days=1&compare=1", "days=1&series=day&name=wall_blocks"} {
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodGet, "/api/v1/readings/evaluation?"+q, nil))
		var got struct {
			Readings []struct {
				Name        string `json:"name"`
				OwnerDomain string `json:"owner_domain"`
			} `json:"readings"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || len(got.Readings) == 0 {
			t.Fatalf("%s: %v, %d readings", q, err, len(got.Readings))
		}
		for _, r := range got.Readings {
			if r.OwnerDomain == "" {
				t.Errorf("%s: %s has no owner_domain", q, r.Name)
			}
		}
	}
}

// Task m_01M9K0DHQNH7M31E1WP0ZHQMTN (2026-12-11): a reading's card on the Lobby's Sources page says what the number
// tells a person and sorts under its domain's category, from a table each line fills; a name it lacks has neither.
func TestReadingMeaningsFromTheTable(t *testing.T) {
	saved := readingMeanings
	defer func() { readingMeanings = saved }()
	readingMeanings = map[string]readingMeaning{"prod_deploys": {means: "How often PROD changed.", category: "release rhythm"}}
	list := withOwners([]Reading{{Name: "prod_deploys"}, {Name: "stg_deploys"}})
	if d := list[0].Definition; d.Means != "How often PROD changed." || d.Category != "release rhythm" {
		t.Fatalf("named: %+v", d)
	}
	if d := list[1].Definition; d.Means != "" || d.Category != "" {
		t.Fatalf("not named: %+v", d)
	}
	b, _ := json.Marshal(list[1].Definition)
	if strings.Contains(string(b), "means") || strings.Contains(string(b), "category") {
		t.Fatalf("empty fields are left out: %s", b)
	}
}
