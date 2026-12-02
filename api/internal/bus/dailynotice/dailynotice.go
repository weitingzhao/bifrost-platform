// Package dailynotice pushes the Owner one phone notice a day: how many law
// clauses have landed and a fixed set of evaluation readings, each beside the
// day before. It computes no number: the readings are the evaluation
// readout's answer to days=1&compare=1, the clause counts the map's kept
// status (GET /catalog/status, its daily points' landing).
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
	// ClickURL is the Console's Work page.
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
// /readings/evaluation?days=1&compare=1 (its JSON); Laws GET /catalog/status
// (its JSON, the map's kept status). Send pushes; nil is notice.Send.
type Deps struct {
	DB       eventlog.DB
	Readings func(ctx context.Context) ([]byte, error)
	Laws     func(ctx context.Context) ([]byte, error)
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
			Body: map[string]any{"subject": day, "ref": ref, "change": change, "title": title, "text": body}})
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
	if d.Laws != nil {
		raw, err := d.Laws(ctx)
		line := ""
		if err == nil {
			line, err = LawsLine(raw)
		}
		if err != nil {
			line = "Laws: unknown (" + errText(err) + ")"
		}
		lines = append(lines, line)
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
// answer; Status the map's kept status (catalog.Scanner.KeptStatus); Zone the
// briefs' time zone.
type Sources struct {
	DB      func() eventlog.DB
	Readout http.HandlerFunc
	Status  func() ([]byte, error)
	Zone    string
}

// StartOnProd runs the notice where AGENTRT_ENV is prod (one platform
// pushes it) and Settings has it on.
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
		Laws: func(context.Context) ([]byte, error) {
			if src.Status == nil {
				return nil, errors.New("no map status")
			}
			return src.Status()
		},
	}
	Start(ctx, d)
	slog.Info("bus daily notice: on", "at", at, "zone", src.Zone)
}

// LawsLine is the clause counts of the map's newest daily point that has
// them, beside the point before it: "Laws: 41 of 60 landed (+2), 12 unlanded
// (-2)". Points measured under another rule are not compared.
func LawsLine(status []byte) (string, error) {
	var st struct {
		Daily []struct {
			Date    string `json:"date"`
			Landing *struct {
				Rule     int `json:"rule"`
				Total    int `json:"total_clauses"`
				Landed   int `json:"landed"`
				Unlanded int `json:"unlanded"`
			} `json:"landing"`
		} `json:"daily"`
	}
	if err := json.Unmarshal(status, &st); err != nil {
		return "", err
	}
	type point = struct{ rule, total, landed, unlanded int }
	var got []point
	for _, p := range st.Daily {
		if l := p.Landing; l != nil {
			got = append(got, point{l.Rule, l.Total, l.Landed, l.Unlanded})
		}
	}
	if len(got) == 0 {
		return "", errors.New("no day with clause counts")
	}
	now := got[len(got)-1]
	line := fmt.Sprintf("Laws: %d of %d landed", now.landed, now.total)
	if len(got) == 1 {
		return line + fmt.Sprintf(", %d unlanded (no day before)", now.unlanded), nil
	}
	prev := got[len(got)-2]
	if prev.rule != now.rule {
		return line + fmt.Sprintf(", %d unlanded (definition changed)", now.unlanded), nil
	}
	return line + countChange(now.landed-prev.landed) + fmt.Sprintf(", %d unlanded", now.unlanded) + countChange(now.unlanded-prev.unlanded), nil
}

func countChange(d int) string {
	if d == 0 {
		return " (same)"
	}
	return fmt.Sprintf(" (%+d)", d)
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
