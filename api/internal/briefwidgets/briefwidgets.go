// Package briefwidgets keeps the changes agents make to the Console's widgets
// by a call (bifrost-sdk, sdk/agents/calls.ts): a widget that is a form alone
// put in, changed or taken out, with who did it, in whose words it was asked
// for, what was there before and what is there since. The widgets there are,
// are what the changes leave; a form names a reading and grants nothing.
//
// What a form must be is the engine's to say and is checked before a change
// comes here; here it is kept whole, in order, each change once.
//
// Contract, version 1:
//
//	GET  /api/v1/agentrt/brief/widgets  {changes: [{n, at, by, words, did, id, before, after, checks, of?}]}, the oldest first
//	POST /api/v1/agentrt/brief/widgets  one change without at and by, which are written here; n is one more than the last, else 409
package briefwidgets

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/statefile"
)

// The limits (LAW-12: the state file does not grow without bound).
const (
	// MaxChanges is how many changes are kept; past it the oldest that no
	// longer says what stands is dropped.
	MaxChanges = 500
	// MaxForms is how many widgets may stand at once.
	MaxForms = 100
	maxBody  = 32 << 10
	maxWords = 2000
)

var (
	idPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)
	dids      = map[string]bool{"put in": true, "change": true, "take out": true, "put back": true, "right": true}
	errTaken  = errors.New("something else was changed at the same time")
	errFull   = fmt.Errorf("at most %d widgets may be put in by a call", MaxForms)
)

// Change is one change as it is kept. Before and After are forms; null: none.
type Change struct {
	N      int             `json:"n"`
	At     time.Time       `json:"at"`
	By     string          `json:"by"`
	Words  string          `json:"words"`
	Did    string          `json:"did"`
	ID     string          `json:"id"`
	Before json.RawMessage `json:"before"`
	After  json.RawMessage `json:"after"`
	Checks []string        `json:"checks"`
	// Of is the change it puts back, or that a person looked at and said is right.
	Of int `json:"of,omitempty"`
}

func none(raw json.RawMessage) bool { return len(raw) == 0 || string(raw) == "null" }

// Check says what is wrong with a change.
func (c Change) Check() error {
	switch {
	case c.N < 1:
		return errors.New("n is the change's number, from 1")
	case !idPattern.MatchString(c.ID):
		return errors.New("id is a widget's: lower-case words joined by hyphens")
	case !dids[c.Did]:
		return errors.New("did is put in, change, take out, put back or right")
	case c.Did == "right" && (c.Of < 1 || c.Of >= c.N):
		return errors.New("of is the change that is right, one before this")
	case c.Did != "put back" && c.Did != "right" && strings.TrimSpace(c.Words) == "":
		return errors.New("words is what was asked for, in the words it was asked in")
	case len(c.Words) > maxWords || !utf8.ValidString(c.Words) || strings.IndexFunc(c.Words, func(r rune) bool { return unicode.IsControl(r) && r != '\n' && r != '\t' }) >= 0:
		return fmt.Errorf("words is at most %d bytes, no control characters", maxWords)
	case none(c.Before) && none(c.After):
		return errors.New("a change leaves a widget or takes one away")
	}
	for _, raw := range []json.RawMessage{c.Before, c.After} {
		var f struct {
			ID string `json:"id"`
		}
		if !none(raw) && (json.Unmarshal(raw, &f) != nil || f.ID != c.ID) {
			return errors.New("before and after are the widget's form, with its id, or null")
		}
	}
	return nil
}

// With is the changes with one more, the oldest dropped past MaxChanges: never
// the last change of a widget that stands.
func With(changes []Change, c Change) ([]Change, error) {
	last := 0
	if len(changes) > 0 {
		last = changes[len(changes)-1].N
	}
	if c.N != last+1 {
		return nil, errTaken
	}
	out := append(append([]Change{}, changes...), c)
	newest, standing := map[string]int{}, 0
	for _, x := range out {
		// A word that a change is right changes nothing.
		if x.Did != "right" {
			newest[x.ID] = x.N
		}
	}
	stands := func(x Change) bool { return newest[x.ID] == x.N && !none(x.After) }
	for _, x := range out {
		if stands(x) {
			standing++
		}
	}
	if standing > MaxForms {
		return nil, errFull
	}
	for i := 0; len(out) > MaxChanges && i < len(out)-1; {
		if stands(out[i]) {
			i++
			continue
		}
		out = append(out[:i], out[i+1:]...)
	}
	return out, nil
}

// Path is the state file under the platform's data directory.
func Path(dataDir string) string { return filepath.Join(dataDir, "brief", "widget-changes.json") }

// Handlers serve GET and POST /api/v1/agentrt/brief/widgets; the server mounts
// and gates them and says who a request writes as. Dir is where the changes
// are kept; empty: the platform's data directory (PLATFORM_DATA_DIR).
type Handlers struct {
	Dir string
	Who func(*http.Request) (actor.Writer, error)
	Now func() time.Time
}

type kept struct {
	Changes []Change `json:"changes"`
}

func (h Handlers) dir() string {
	if h.Dir != "" {
		return h.Dir
	}
	return strings.TrimSpace(os.Getenv("PLATFORM_DATA_DIR"))
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, err error) {
	writeJSON(w, status, map[string]string{"error": err.Error()})
}

// Get answers every change kept.
func (h Handlers) Get(w http.ResponseWriter, _ *http.Request) {
	k := kept{Changes: []Change{}}
	if dir := h.dir(); dir != "" {
		raw, err := statefile.ReadFile(Path(dir))
		switch {
		case errors.Is(err, fs.ErrNotExist):
		case err != nil:
			fail(w, http.StatusServiceUnavailable, err)
			return
		default:
			if err := json.Unmarshal(raw, &k); err != nil {
				fail(w, http.StatusInternalServerError, err)
				return
			}
		}
	}
	writeJSON(w, http.StatusOK, k)
}

// Post keeps one change more.
func (h Handlers) Post(w http.ResponseWriter, r *http.Request) {
	var c Change
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&c); err != nil {
		fail(w, http.StatusBadRequest, fmt.Errorf("body is one change: %w", err))
		return
	}
	if err := c.Check(); err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	dir := h.dir()
	if dir == "" {
		fail(w, http.StatusServiceUnavailable, errors.New("this platform keeps no state (PLATFORM_DATA_DIR is not set)"))
		return
	}
	who, err := h.Who(r)
	if err != nil {
		fail(w, http.StatusForbidden, fmt.Errorf("a change is kept with who made it: %w", err))
		return
	}
	now := h.Now
	if now == nil {
		now = time.Now
	}
	c.By, c.At = who.Actor, now().UTC().Truncate(time.Second)
	if c.Checks == nil {
		c.Checks = []string{}
	}
	err = statefile.UpdateContext(r.Context(), Path(dir), func(old []byte) ([]byte, error) {
		var k kept
		if len(old) > 0 {
			if err := json.Unmarshal(old, &k); err != nil {
				return nil, err
			}
		}
		var err error
		if k.Changes, err = With(k.Changes, c); err != nil {
			return nil, err
		}
		return json.Marshal(k)
	})
	switch {
	case errors.Is(err, errTaken):
		fail(w, http.StatusConflict, err)
	case errors.Is(err, errFull):
		fail(w, http.StatusBadRequest, err)
	case err != nil:
		fail(w, http.StatusServiceUnavailable, err)
	default:
		writeJSON(w, http.StatusOK, c)
	}
}
