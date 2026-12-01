// Package dailynotice pushes the Owner one phone notice a day: the round's
// pace sentence and a fixed set of evaluation readings, each beside the day
// before. It computes no number: the readings are the evaluation readout's
// answer to days=1&compare=1, the pace is the plan-pace answer's summary.
// Each push is said on the bus as owner.daily.notified (the ledger says
// whether the day's notice reached the relay).
package dailynotice

// lands: LAW-8.6 kind: do

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"net/http/httptest"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/notice"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// Type is the registered event (bus/registry rocket.yaml).
const Type = "owner.daily.notified"

// What the push came to.
const (
	ChangeSent   = "sent"
	ChangeFailed = "failed"
)

const (
	// DefaultAt is the time of day in the zone: after the day's readings
	// close at midnight and the full CI at 07:30.
	DefaultAt = "07:45"
	// MaxTries is how many failed pushes a day gets before the loop stops
	// trying until the next day; each failure is on the ledger.
	MaxTries = 3
	every    = time.Minute
	busActor = "controller"
	ref      = "/api/v1/readings/evaluation"
	// ClickURL is the Console page with the round's pace.
	ClickURL = "http://ops.bifrost.lan/#work"
	// priority 2 is ntfy's "low": no sound, the notice waits in the list.
	priority = 2
	lockKey  = "bus.daily-notice"
)

// Headline is the readings the notice carries, in its order; a reading of
// another name is left out. Every row of a named reading is shown.
var Headline = []string{
	"prod_deploys", "main_to_prod_p50_seconds", "delivery_success_ratio",
	"owner_actions", "owner_interruptions", "owner_wait_p50_seconds", "ask_open_over_4h",
	"guard_blocks", "checkup_coverage", "metric_coverage_ratio", "bus_outage_minutes",
}

// Compared is one row of the readout's compare answer, the fields read here.
type Compared struct {
	Name       string            `json:"name"`
	Labels     map[string]string `json:"labels"`
	Value      *float64          `json:"value"`
	Unit       string            `json:"unit"`
	Status     string            `json:"status"`
	Prev       *float64          `json:"prev"`
	PrevStatus string            `json:"prev_status"`
	Delta      *float64          `json:"delta"`
	PrevNote   string            `json:"prev_note"`
}

// Readout is the readout's compare answer.
type Readout struct {
	Window struct {
		From time.Time `json:"from"`
	} `json:"window"`
	Readings []Compared `json:"readings"`
}

// Deps is what a pass reads and writes. Readings answers GET
// /readings/evaluation?days=1&compare=1 (its JSON); Pace the newest round's
// plan-pace summary ("" with an error when it cannot be read). Send pushes;
// nil is notice.Send.
type Deps struct {
	DB       eventlog.DB
	Readings func(ctx context.Context) ([]byte, error)
	Pace     func(ctx context.Context) (string, error)
	Send     func(ctx context.Context, m notice.Message) ([]notice.Delivery, error)
	Zone     *time.Location
	At       string
}

var atShape = regexp.MustCompile(`^([01][0-9]|2[0-3]):([0-5][0-9])$`)

// Settings reads BUS_DAILY_NOTICE (off stops it; default on) and
// BUS_DAILY_NOTICE_AT (HH:MM, default DefaultAt). A time that does not parse
// is an error, and the loop does not run.
func Settings(getenv func(string) string) (on bool, at string, err error) {
	on = strings.TrimSpace(getenv("BUS_DAILY_NOTICE")) != "off"
	at = strings.TrimSpace(getenv("BUS_DAILY_NOTICE_AT"))
	if at == "" {
		at = DefaultAt
	}
	if !atShape.MatchString(at) {
		return false, at, fmt.Errorf("BUS_DAILY_NOTICE_AT %q is not HH:MM", at)
	}
	return on, at, nil
}

// due is the day (YYYY-MM-DD in the zone) whose notice is due at now, or ""
// before the day's time.
func due(now time.Time, zone *time.Location, at string) string {
	m := atShape.FindStringSubmatch(at)
	if m == nil {
		return ""
	}
	h, _ := strconv.Atoi(m[1])
	min, _ := strconv.Atoi(m[2])
	local := now.In(zone)
	if local.Hour()*60+local.Minute() < h*60+min {
		return ""
	}
	return local.Format("2006-01-02")
}

// Pass pushes the day's notice once its time has come and no notice of the
// day was sent (nor MaxTries failed). It says whether it pushed.
func Pass(ctx context.Context, d Deps, now time.Time) (bool, error) {
	if d.DB == nil || d.Zone == nil {
		return false, nil
	}
	day := due(now, d.Zone, d.At)
	if day == "" {
		return false, nil
	}
	pushed := false
	err := eventlog.InTx(ctx, d.DB, func(tx pgx.Tx) error {
		if ok, err := actor.Exists(ctx, tx, busActor); err != nil || !ok {
			return err
		}
		// One process pushes a day's notice: the others wait here, then see it.
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, lockKey); err != nil {
			return err
		}
		sent, n, err := tries(ctx, tx, day)
		if err != nil || sent || n >= MaxTries {
			return err
		}
		title, body := Compose(ctx, d, day)
		send := d.Send
		if send == nil {
			send = notice.Send
		}
		ds, serr := send(ctx, notice.Message{Title: title, Message: body, ClickURL: ClickURL, Priority: priority,
			Fallback: "Daily readings", Kind: "daily", ID: day})
		change := ChangeSent
		if serr != nil || !accepted(ds) {
			change = ChangeFailed
		}
		_, err = eventlog.Append(ctx, tx, eventlog.Event{Stream: "notice:" + Type + ":" + day, Type: Type, Actor: busActor,
			Body: map[string]any{"subject": day, "ref": ref, "change": change}})
		pushed = err == nil && change == ChangeSent
		return err
	})
	return pushed, err
}

func accepted(ds []notice.Delivery) bool {
	for _, d := range ds {
		if d.Result == notice.ResultAccepted {
			return true
		}
	}
	return false
}

// tries reads the day's stream: whether its last notice was sent, and how
// many were pushed (each event of the stream is one push; a sent one ends it).
func tries(ctx context.Context, tx pgx.Tx, day string) (sent bool, pushed int, err error) {
	last, ok, err := eventlog.Last(ctx, tx, "notice:"+Type+":"+day)
	if err != nil || !ok {
		return false, 0, err
	}
	return last.Body["change"] == ChangeSent, int(last.Seq), nil
}

// Compose is the notice's title and text. A source that cannot be read is
// said so in its place; the notice still goes.
func Compose(ctx context.Context, d Deps, day string) (string, string) {
	var lines []string
	if d.Pace != nil {
		if s, err := d.Pace(ctx); err != nil || s == "" {
			lines = append(lines, "Pace: unknown ("+errText(err)+")")
		} else {
			lines = append(lines, s)
		}
	}
	title := "Daily readings · " + day
	if d.Readings == nil {
		return title, strings.Join(append(lines, "Readings: not wired"), "\n")
	}
	raw, err := d.Readings(ctx)
	var out Readout
	if err == nil {
		err = json.Unmarshal(raw, &out)
	}
	if err != nil {
		return title, strings.Join(append(lines, "Readings: unknown ("+errText(err)+")"), "\n")
	}
	if !out.Window.From.IsZero() && d.Zone != nil {
		title = "Daily readings · " + out.Window.From.In(d.Zone).Format("2006-01-02")
	}
	return title, strings.Join(append(lines, Lines(out.Readings)...), "\n")
}

func errText(err error) string {
	if err == nil {
		return "empty"
	}
	s := err.Error()
	if len(s) > 80 {
		s = s[:80] + "…"
	}
	return s
}

// Lines is one line per row of the headline readings, in Headline's order:
// the value and the change from the window before, as the readout gives them.
func Lines(rs []Compared) []string {
	rank := map[string]int{}
	for i, n := range Headline {
		rank[n] = i
	}
	count := map[string]int{}
	var kept []Compared
	for _, r := range rs {
		if _, ok := rank[r.Name]; ok {
			kept = append(kept, r)
			count[r.Name]++
		}
	}
	sort.SliceStable(kept, func(i, j int) bool { return rank[kept[i].Name] < rank[kept[j].Name] })
	out := make([]string, 0, len(kept))
	for _, r := range kept {
		name := r.Name
		if count[r.Name] > 1 {
			name += " " + labelText(r.Labels)
		}
		out = append(out, name+": "+valueText(r.Value, r.Status, r.Unit)+changeText(r))
	}
	return out
}

func labelText(ls map[string]string) string {
	keys := make([]string, 0, len(ls))
	for k := range ls {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, k+"="+ls[k])
	}
	return "(" + strings.Join(parts, ", ") + ")"
}

func valueText(v *float64, status, unit string) string {
	if v == nil {
		if status == "" {
			return "unmeasured"
		}
		return status
	}
	switch unit {
	case "seconds":
		return durText(*v)
	case "ratio":
		return strconv.FormatFloat(math.Round(*v*1000)/10, 'f', -1, 64) + "%"
	case "minutes":
		return num(*v) + " min"
	}
	return num(*v)
}

func changeText(r Compared) string {
	switch {
	case r.Delta != nil && *r.Delta == 0:
		return " (same)"
	case r.Delta != nil:
		sign := "+"
		if *r.Delta < 0 {
			sign = "-"
		}
		if r.Unit == "ratio" {
			return " (" + sign + num(math.Round(math.Abs(*r.Delta)*1000)/10) + " pp)"
		}
		return " (" + sign + valueText(ptr(math.Abs(*r.Delta)), "", r.Unit) + ")"
	case r.PrevNote != "":
		return " (definition changed)"
	case r.PrevStatus == "absent":
		return " (no row the day before)"
	}
	return " (day before " + valueText(r.Prev, r.PrevStatus, r.Unit) + ")"
}

func ptr(f float64) *float64 { return &f }

func num(f float64) string { return strconv.FormatFloat(f, 'f', -1, 64) }

func durText(s float64) string {
	switch {
	case s < 120:
		return num(math.Round(s)) + "s"
	case s < 7200:
		return num(math.Round(s/60)) + "m"
	}
	return num(math.Round(s/360)/10) + "h"
}

// Sources is what the server lends the notice. Readout is the evaluation
// readout's route handler, served in process for its days=1&compare=1
// answer; Progress answers GET /progress (its plan list names the rounds);
// Pace is a round's plan-pace summary; Zone the briefs' time zone.
type Sources struct {
	DB       func() eventlog.DB
	Readout  http.HandlerFunc
	Progress func(ctx context.Context, db eventlog.DB) (map[string]any, error)
	Pace     func(ctx context.Context, db eventlog.DB, root string) (string, error)
	Zone     string
}

// StartOnProd runs the notice where AGENTRT_ENV is prod (one platform
// pushes it) and Settings has it on; the pace is the newest round's, the
// round the Console's Work page shows.
func StartOnProd(ctx context.Context, getenv func(string) string, src Sources) {
	if getenv("AGENTRT_ENV") != "prod" {
		return
	}
	on, at, err := Settings(getenv)
	if err != nil || !on {
		slog.Info("bus daily notice: off", "at", at, "error", err)
		return
	}
	zone, err := time.LoadLocation(src.Zone)
	if err != nil || src.DB == nil || src.DB() == nil {
		slog.Error("bus daily notice: no zone or no ledger; off", "zone", src.Zone, "error", err)
		return
	}
	db := src.DB()
	d := Deps{DB: db, Zone: zone, At: at,
		Readings: func(ctx context.Context) ([]byte, error) {
			if src.Readout == nil {
				return nil, errors.New("no readout")
			}
			rec := httptest.NewRecorder()
			src.Readout(rec, httptest.NewRequest(http.MethodGet, "/api/v1/readings/evaluation?days=1&compare=1", nil).WithContext(ctx))
			if rec.Code != http.StatusOK {
				return nil, errors.New("readout " + strconv.Itoa(rec.Code))
			}
			return rec.Body.Bytes(), nil
		},
		Pace: func(ctx context.Context) (string, error) {
			if src.Progress == nil || src.Pace == nil {
				return "", errors.New("no plan source")
			}
			progress, err := src.Progress(ctx, db)
			if err != nil {
				return "", err
			}
			root := NewestRound(progress["plan"])
			if root == "" {
				return "", errors.New("no round")
			}
			return src.Pace(ctx, db, root)
		},
	}
	Start(ctx, d)
	slog.Info("bus daily notice: on", "at", at, "zone", src.Zone)
}

var roundID = regexp.MustCompile(`^R([0-9]+)$`)

// NewestRound is the round of the highest number among /progress's plan
// entries of kind round (the Console's rule, domains/plan/readings/rounds.ts),
// read as their JSON, the shape the route answers.
func NewestRound(plan any) string {
	raw, err := json.Marshal(plan)
	if err != nil {
		return ""
	}
	var list []struct {
		Kind string `json:"kind"`
		ID   string `json:"plan_node_id"`
	}
	if json.Unmarshal(raw, &list) != nil {
		return ""
	}
	best, newest := -1, ""
	for _, e := range list {
		if sm := roundID.FindStringSubmatch(e.ID); e.Kind == "round" && sm != nil {
			if n, _ := strconv.Atoi(sm[1]); n > best {
				best, newest = n, e.ID
			}
		}
	}
	return newest
}

// Start runs a pass every minute until ctx ends.
func Start(ctx context.Context, d Deps) {
	safego.Go("bus-daily-notice", func() {
		tick := time.NewTicker(every)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
			pctx, cancel := context.WithTimeout(ctx, 45*time.Second)
			pushed, err := Pass(pctx, d, time.Now())
			cancel()
			if err != nil {
				slog.Warn("bus daily notice: pass", "error", err)
			} else if pushed {
				slog.Info("bus daily notice: pushed")
			}
		}
	})
}
