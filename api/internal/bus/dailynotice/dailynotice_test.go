package dailynotice_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/dailynotice"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares owner.daily.notified
	"github.com/weitingzhao/bifrost-platform/api/internal/notice"
)

var chicago, _ = time.LoadLocation("America/Chicago")

// A compare answer shaped as the readout gives it (evalreadings.Compare, platform 4bf0f7d5).
const readout = `{"window":{"from":"2026-12-01T06:00:00Z"},"readings":[
 {"name":"bus_events","labels":{"env":"prod"},"value":9,"unit":"count","status":"ok","prev":8,"prev_status":"ok","delta":1},
 {"name":"owner_wait_p50_seconds","value":455.5,"unit":"seconds","status":"ok","prev":635.5,"prev_status":"ok","delta":-180},
 {"name":"prod_deploys","labels":{"bifrost-platform":"25"},"value":25,"unit":"count","status":"ok","prev":null,"prev_status":"absent","delta":null},
 {"name":"metric_coverage_ratio","labels":{"scope":"infra"},"value":0.496,"unit":"ratio","status":"ok","prev":0.446,"prev_status":"ok","delta":0.05},
 {"name":"metric_coverage_ratio","labels":{"scope":"bifrost"},"value":0.6,"unit":"ratio","status":"ok","prev":0.6,"prev_status":"ok","delta":0},
 {"name":"bus_outage_minutes","value":null,"unit":"minutes","status":"unmeasured","prev":3,"prev_status":"ok","delta":null},
 {"name":"delivery_success_ratio","value":1,"unit":"ratio","status":"ok","prev":1,"prev_status":"ok","delta":null,"prev_note":"definition version 1 then, 2 now: not compared"}
]}`

// The map's kept status, as GET /catalog/status gives it: daily points,
// oldest first; a point without landing was not measured that day.
const status = `{"daily":[
 {"date":"2026-11-29","landing":{"rule":2,"total_clauses":60,"exempt":7,"landed":39,"unlanded":14}},
 {"date":"2026-11-30","landing":{"rule":2,"total_clauses":60,"exempt":7,"landed":39,"unlanded":14}},
 {"date":"2026-12-01","landing":{"rule":2,"total_clauses":60,"exempt":7,"landed":41,"unlanded":12}},
 {"date":"2026-12-02"}
]}`

// Origin: ISSUE-1, LAW-8.6 (2026-12-01): the pace was only answered when
// asked. The notice carries the headline readings in their fixed order, each
// with the readout's own change; a reading outside the headline is left out
// and no number is made here.
func TestTheNoticeSaysEachHeadlineReadingAndItsChange(t *testing.T) {
	d := dailynotice.Deps{Zone: chicago,
		Readings: func(context.Context) ([]byte, error) { return []byte(readout), nil },
		Laws:     func(context.Context) ([]byte, error) { return []byte(status), nil }}
	title, body := dailynotice.Compose(context.Background(), d, "2026-12-02")
	if title != "Daily readings · 2026-12-01" {
		t.Errorf("title %q: it names the day the readings cover", title)
	}
	want := []string{
		"Laws: 41 of 60 landed (+2), 12 unlanded (-2)",
		"prod_deploys: 25 (no row the day before)",
		"delivery_success_ratio: 100% (definition changed)",
		"owner_wait_p50_seconds: 8m (-3m)",
		"metric_coverage_ratio (scope=infra): 49.6% (+5 pp)",
		"metric_coverage_ratio (scope=bifrost): 60% (same)",
		"bus_outage_minutes: unmeasured (day before 3 min)",
	}
	if got := strings.Split(body, "\n"); strings.Join(got, "|") != strings.Join(want, "|") {
		t.Errorf("body:\n%s\nwant:\n%s", body, strings.Join(want, "\n"))
	}
}

// Same origin: a source that cannot be read is said in its place; the notice still goes.
func TestASourceThatFailsIsSaidNotHidden(t *testing.T) {
	d := dailynotice.Deps{Zone: chicago,
		Readings: func(context.Context) ([]byte, error) { return nil, errors.New("readout 502") },
		Laws:     func(context.Context) ([]byte, error) { return nil, errors.New("map 503") }}
	_, body := dailynotice.Compose(context.Background(), d, "2026-12-02")
	if body != "Laws: unknown (map 503)\nReadings: unknown (readout 502)" {
		t.Errorf("body %q", body)
	}
}

func TestSettings(t *testing.T) {
	env := map[string]string{}
	get := func(k string) string { return env[k] }
	if on, at, err := dailynotice.Settings(get); !on || at != dailynotice.DefaultAt || err != nil {
		t.Errorf("default: %v %q %v", on, at, err)
	}
	env["BUS_DAILY_NOTICE_AT"] = "7:45"
	if on, _, err := dailynotice.Settings(get); on || err == nil {
		t.Error("a time that is not HH:MM ran the loop")
	}
	env["BUS_DAILY_NOTICE_AT"], env["BUS_DAILY_NOTICE"] = "08:10", "off"
	if on, at, err := dailynotice.Settings(get); on || at != "08:10" || err != nil {
		t.Errorf("off: %v %q %v", on, at, err)
	}
}

// Same origin: one notice a day, however many passes and processes; none
// before the day's time; a failed push is on the ledger and tried again, at
// most MaxTries times.
func TestOneNoticeADayPG(t *testing.T) {
	db := agentrttest.MigratedWith(t, "seeded", func(ctx context.Context, owner *pgx.Conn) error {
		_, err := actor.Seed(ctx, owner)
		return err
	})
	pool := db.Pool(t, db.Runtime)
	ctx := context.Background()
	sends, fail := 0, true
	d := dailynotice.Deps{DB: pool, Zone: chicago, At: "07:45",
		Readings: func(context.Context) ([]byte, error) { return []byte(readout), nil },
		Send: func(_ context.Context, m notice.Message) ([]notice.Delivery, error) {
			sends++
			if m.Priority != 2 || m.ClickURL != dailynotice.ClickURL {
				t.Errorf("message %+v", m)
			}
			if fail {
				return []notice.Delivery{{Result: notice.ResultFailed}}, errors.New("relay down")
			}
			return []notice.Delivery{{Result: notice.ResultAccepted}}, nil
		}}
	early := time.Date(2026, 12, 2, 13, 44, 0, 0, time.UTC) // 07:44 in Chicago
	if pushed, err := dailynotice.Pass(ctx, d, early); pushed || err != nil || sends != 0 {
		t.Fatalf("before the time: pushed %v err %v sends %d", pushed, err, sends)
	}
	at := early.Add(time.Minute)
	for i := 0; i < dailynotice.MaxTries+2; i++ {
		if _, err := dailynotice.Pass(ctx, d, at); err != nil {
			t.Fatal(err)
		}
	}
	if sends != dailynotice.MaxTries {
		t.Errorf("failed pushes tried %d times, want %d", sends, dailynotice.MaxTries)
	}
	fail = false
	next := at.Add(24 * time.Hour)
	for i := 0; i < 3; i++ {
		if _, err := dailynotice.Pass(ctx, d, next.Add(time.Duration(i)*time.Minute)); err != nil {
			t.Fatal(err)
		}
	}
	if sends != dailynotice.MaxTries+1 {
		t.Errorf("the next day pushed %d times, want once", sends-dailynotice.MaxTries)
	}
	var sent, failed int
	if err := eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT count(*) FILTER (WHERE body_json->>'change'='sent'), count(*) FILTER (WHERE body_json->>'change'='failed')
		  FROM agentrt.event WHERE event_type = $1`, dailynotice.Type).Scan(&sent, &failed)
	}); err != nil {
		t.Fatal(err)
	}
	if sent != 1 || failed != dailynotice.MaxTries {
		t.Errorf("ledger: %d sent, %d failed", sent, failed)
	}
	// 2026-12-02: the day's first line could only be recomputed, not read;
	// the sent event now keeps what was pushed.
	var title, text string
	if err := eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT body_json->>'title', body_json->>'text' FROM agentrt.event
		  WHERE event_type = $1 AND body_json->>'change' = 'sent'`, dailynotice.Type).Scan(&title, &text)
	}); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(title, "Daily readings · ") || text == "" {
		t.Errorf("the sent event keeps title %q and text %q", title, text)
	}
}

// Same origin, 2026-12-01: the plan tree stopped being the source of
// progress (homes.yaml v4: progress is the map's landed clauses), so the
// first line is the clause counts. A day the map did not measure is skipped;
// a rule change is said, not compared.
func TestLawsLine(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{status, "Laws: 41 of 60 landed (+2), 12 unlanded (-2)"},
		{`{"daily":[{"landing":{"rule":2,"total_clauses":60,"landed":41,"unlanded":12}},{"landing":{"rule":2,"total_clauses":60,"landed":41,"unlanded":12}}]}`, "Laws: 41 of 60 landed (same), 12 unlanded (same)"},
		{`{"daily":[{"landing":{"rule":1,"total_clauses":60,"landed":30,"unlanded":20}},{"landing":{"rule":2,"total_clauses":60,"landed":41,"unlanded":12}}]}`, "Laws: 41 of 60 landed, 12 unlanded (definition changed)"},
		{`{"daily":[{"landing":{"rule":2,"total_clauses":60,"landed":41,"unlanded":12}}]}`, "Laws: 41 of 60 landed, 12 unlanded (no day before)"},
	} {
		if got, err := dailynotice.LawsLine([]byte(c.in)); err != nil || got != c.want {
			t.Errorf("LawsLine = %q, %v; want %q", got, err, c.want)
		}
	}
	if _, err := dailynotice.LawsLine([]byte(`{"daily":[{"date":"2026-12-01"}]}`)); err == nil {
		t.Error("no day with counts gave a line")
	}
}
