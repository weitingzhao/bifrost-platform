// Package briefchecks keeps the last answers of the hourly check of the
// summary's widgets against their sources (console
// src/pages/brief/check/sourceCheck.ts, run by the CronJob lobby-check): for
// each widget whether the number it shows is the one its source gives. A page
// asks them for the third question of a widget's trust (console trust.ts).
//
// The last report is kept, one small state file: what an answer was an hour
// ago decides nothing, and an answer too old is no answer, which the reader
// judges by checked_at. Beside it, for what a widget was before: the share of
// its goal each widget showed in the last report of each day, KeptDays days.
//
// Contract, version 2 (good, of and days are new):
//
//	GET /api/v1/agentrt/brief/checks  {checked_at, widgets: [{id, agrees, say, good?, of?}], days?: [{date, shares: {id: [good, of]}}]}, the oldest day first; widgets [] and no checked_at before the first report
//	PUT /api/v1/agentrt/brief/checks  the same body but days, the whole report; a report older than the one kept is refused (409)
package briefchecks

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	_ "time/tzdata" // the Owner's zone, whatever the image carries
	"unicode"

	"github.com/weitingzhao/bifrost-platform/api/internal/statefile"
)

// The limits of a report.
const (
	MaxWidgets = 300
	MaxSay     = 400
	// KeptDays is how many days' shares are kept, today's among them.
	KeptDays = 8
	maxBody  = 256 << 10
	// ahead is how far in front of this clock a report's own may be.
	ahead = 5 * time.Minute
)

var (
	idPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	// ErrOlder: a newer report is kept already.
	ErrOlder = errors.New("a newer report is kept already")
)

// Widget is one widget's answer: Agrees nil when it was not checked; Say is
// the numbers compared, or why it was not.
type Widget struct {
	ID     string `json:"id"`
	Agrees *bool  `json:"agrees"`
	Say    string `json:"say"`
	// Good of Of is the share of its goal it shows; both nil: it has none.
	Good *float64 `json:"good,omitempty"`
	Of   *float64 `json:"of,omitempty"`
}

// Day is the share each widget showed in a day's last report, by its id; the
// day is Chicago's.
type Day struct {
	Date   string                `json:"date"`
	Shares map[string][2]float64 `json:"shares"`
}

// Report is one run: when, and every widget's answer.
type Report struct {
	CheckedAt time.Time `json:"checked_at,omitzero"`
	Widgets   []Widget  `json:"widgets"`
	Days      []Day     `json:"days,omitempty"`
}

var chicago = sync.OnceValue(func() *time.Location {
	if loc, err := time.LoadLocation("America/Chicago"); err == nil {
		return loc
	}
	return time.UTC
})

// withDays is the report with the days kept before it, its own in its place.
func (r Report) withDays(kept []Day) Report {
	today := Day{Date: r.CheckedAt.In(chicago()).Format(time.DateOnly), Shares: map[string][2]float64{}}
	for _, d := range kept {
		// A widget this report could not read keeps what it showed earlier in the day.
		if d.Date == today.Date {
			maps.Copy(today.Shares, d.Shares)
		}
	}
	for _, w := range r.Widgets {
		if w.Good != nil && w.Of != nil {
			today.Shares[w.ID] = [2]float64{*w.Good, *w.Of}
		}
	}
	r.Days = nil
	for _, d := range kept {
		if d.Date < today.Date {
			r.Days = append(r.Days, d)
		}
	}
	r.Days = append(r.Days, today)
	if over := len(r.Days) - KeptDays; over > 0 {
		r.Days = r.Days[over:]
	}
	return r
}

// Check says what is wrong with a report.
func (r Report) Check(now time.Time) error {
	if r.CheckedAt.IsZero() || r.CheckedAt.After(now.Add(ahead)) {
		return errors.New("checked_at is when the check ran, RFC 3339, not in the future")
	}
	if len(r.Widgets) == 0 || len(r.Widgets) > MaxWidgets {
		return fmt.Errorf("widgets is 1 to %d answers", MaxWidgets)
	}
	seen := map[string]bool{}
	for _, w := range r.Widgets {
		if !idPattern.MatchString(w.ID) {
			return fmt.Errorf("%q is no widget id", w.ID)
		}
		if seen[w.ID] {
			return fmt.Errorf("%s is answered twice", w.ID)
		}
		seen[w.ID] = true
		if len(w.Say) > MaxSay || strings.IndexFunc(w.Say, unicode.IsControl) >= 0 {
			return fmt.Errorf("%s: say is at most %d bytes, no control characters", w.ID, MaxSay)
		}
		if (w.Good == nil) != (w.Of == nil) || w.Of != nil && (*w.Of <= 0 || *w.Good < 0) {
			return fmt.Errorf("%s: good and of come together, of above 0", w.ID)
		}
	}
	return nil
}

// Path is the state file under the platform's data directory.
func Path(dataDir string) string { return filepath.Join(dataDir, "brief", "widget-checks.json") }

// Handlers serve GET and PUT /api/v1/agentrt/brief/checks; the server mounts
// and gates them. Dir is where the report is kept; empty: the platform's data
// directory (PLATFORM_DATA_DIR). Now is the clock; nil: time.Now.
type Handlers struct {
	Dir string
	Now func() time.Time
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

// Get answers the last report.
func (h Handlers) Get(w http.ResponseWriter, _ *http.Request) {
	rep := Report{Widgets: []Widget{}}
	if dir := h.dir(); dir != "" {
		raw, err := statefile.ReadFile(Path(dir))
		switch {
		case errors.Is(err, fs.ErrNotExist):
		case err != nil:
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the last check could not be read: " + err.Error()})
			return
		default:
			if err := json.Unmarshal(raw, &rep); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "the last check kept is not readable: " + err.Error()})
				return
			}
		}
	}
	writeJSON(w, http.StatusOK, rep)
}

// Put keeps a report in the last one's place.
func (h Handlers) Put(w http.ResponseWriter, r *http.Request) {
	var rep Report
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&rep); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body is {checked_at, widgets: [{id, agrees, say}]}: " + err.Error()})
		return
	}
	now := h.Now
	if now == nil {
		now = time.Now
	}
	if err := rep.Check(now()); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	dir := h.dir()
	if dir == "" {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "this platform keeps no state (PLATFORM_DATA_DIR is not set)"})
		return
	}
	err := statefile.UpdateContext(r.Context(), Path(dir), func(old []byte) ([]byte, error) {
		var was Report
		if len(old) > 0 && json.Unmarshal(old, &was) == nil && was.CheckedAt.After(rep.CheckedAt) {
			return nil, ErrOlder
		}
		return json.Marshal(rep.withDays(was.Days))
	})
	switch {
	case errors.Is(err, ErrOlder):
		writeJSON(w, http.StatusConflict, map[string]string{"error": ErrOlder.Error()})
	case err != nil:
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
	default:
		writeJSON(w, http.StatusOK, map[string]any{"checked_at": rep.CheckedAt, "widgets": len(rep.Widgets)})
	}
}
