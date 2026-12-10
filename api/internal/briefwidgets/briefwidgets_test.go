package briefwidgets

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
)

// Asked 2026-12-10 (task m_01M9GN494PP2CXKREF5M4DBRSP): a widget goes on and
// off by an agent's call, and each change is kept with who and in whose words.
func TestAChangeIsKeptInOrderWithWhoMadeIt(t *testing.T) {
	now := time.Date(2026, 12, 10, 20, 0, 0, 0, time.UTC)
	h := Handlers{Dir: t.TempDir(), Now: func() time.Time { return now }, Who: func(*http.Request) (actor.Writer, error) { return actor.Writer{Actor: "thread:local_a"}, nil }}
	post := func(body string) int {
		w := httptest.NewRecorder()
		h.Post(w, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)))
		return w.Code
	}
	get := func() []Change {
		w := httptest.NewRecorder()
		h.Get(w, httptest.NewRequest(http.MethodGet, "/", nil))
		var k kept
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &k) != nil || k.Changes == nil {
			t.Fatalf("read: %d %s", w.Code, w.Body)
		}
		return k.Changes
	}
	if len(get()) != 0 {
		t.Fatal("something is there before the first")
	}
	in := `{"n":1,"did":"put in","id":"waits","words":"as asked","before":null,"after":{"id":"waits"},"checks":["The form is whole"]}`
	if c := post(in); c != http.StatusOK {
		t.Fatalf("a change: %d", c)
	}
	// Two that took one number: the second is told.
	if c := post(in); c != http.StatusConflict {
		t.Errorf("the same number again: %d, want 409", c)
	}
	if c := post(`{"n":2,"did":"put back","id":"waits","words":"","before":{"id":"waits"},"after":null,"of":1}`); c != http.StatusOK {
		t.Errorf("put back: %d", c)
	}
	got := get()
	if len(got) != 2 || got[0].By != "thread:local_a" || !got[0].At.Equal(now) || got[0].Words != "as asked" || got[1].Of != 1 || !none(got[1].After) {
		t.Fatalf("read back: %+v", got)
	}
	// Asked 2026-12-10 (task m_01M9GN49EC): a person says a change is right,
	// and that is kept as one more, about a change before it.
	if c := post(`{"n":3,"did":"right","id":"waits","words":"","before":{"id":"waits"},"after":null,"of":2}`); c != http.StatusOK {
		t.Errorf("a change is right: %d", c)
	}
	for why, body := range map[string]string{
		"right, of none":        `{"n":4,"did":"right","id":"waits","of":0}`,
		"right, of a later one": `{"n":4,"did":"right","id":"waits","of":4}`,
		"no words":              `{"n":4,"did":"put in","id":"a","after":{"id":"a"}}`,
		"another's form":        `{"n":4,"did":"put in","id":"a","words":"x","after":{"id":"b"}}`,
		"no such change":        `{"n":4,"did":"paint","id":"a","words":"x","after":{"id":"a"}}`,
		"nothing at all":        `{"n":4,"did":"put in","id":"a","words":"x"}`,
		"a field unknown":       `{"n":4,"did":"put in","id":"a","words":"x","after":{"id":"a"},"grant":"all"}`,
	} {
		if c := post(body); c != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", why, c)
		}
	}
}

func TestOldChangesGoAndWhatStandsStays(t *testing.T) {
	form := json.RawMessage(`{"id":"a"}`)
	all := []Change{{N: 1, ID: "stands", After: json.RawMessage(`{"id":"stands"}`)}}
	for n := 2; n <= MaxChanges+3; n++ {
		c := Change{N: n, ID: "a", After: form}
		var err error
		if all, err = With(all, c); err != nil {
			t.Fatal(err)
		}
	}
	if len(all) != MaxChanges || all[0].ID != "stands" || all[len(all)-1].N != MaxChanges+3 {
		t.Fatalf("%d kept, from %+v", len(all), all[0])
	}
}
