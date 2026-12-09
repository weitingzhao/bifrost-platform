package eventlog_test

import (
	"context"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares owner.privilege.used, a body the register writes
)

// Origin: 2026-11-16, the ledger got reads of its own (Last, Has, HasBody)
// so that other packages stop naming agentrt.event in their SQL. This is the
// ledger's contract test for them, from outside the package: each answer on
// a stream that holds what is asked, and its positive control beside it (a
// stream that does not, a type that does not match, a body one key apart).
func TestLedgerReads(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	if _, err := actor.Seed(ctx, db.Connect(t, db.Owner)); err != nil {
		t.Fatal(err)
	}
	pool := db.Pool(t, db.Runtime)
	const stream = "contract:reads"
	// A foundation type the register declares (2026-11-21: this test used a
	// plan type, and so linked the plan domain's vocabulary).
	const typ = "owner.privilege.used"
	err := eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		if _, ok, err := eventlog.Last(ctx, tx, stream); err != nil || ok {
			t.Fatalf("Last of an empty stream: ok=%v err=%v", ok, err)
		}
		for _, text := range []string{"first", "second"} {
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: typ, Actor: "controller",
				Body: map[string]any{"who": "owner", "subject": "owner", "what": text, "stuck_because": "m", "ref": "/api/v1/readings/evaluation", "change": "used"}}); err != nil {
				return err
			}
		}
		last, ok, err := eventlog.Last(ctx, tx, stream)
		if err != nil || !ok || last.Type != typ || last.Body["what"] != "second" || last.Seq != 2 || last.Actor != "controller" || last.ID == 0 {
			t.Fatalf("Last = %+v ok=%v err=%v", last, ok, err)
		}
		for _, c := range []struct {
			name, stream, typ string
			text              map[string]string
			want              bool
		}{
			{"the text of an event of the stream", stream, typ, map[string]string{"what": "first"}, true},
			{"any type", stream, "", map[string]string{"what": "second"}, true},
			{"no keys asked", stream, typ, nil, true},
			{"another text", stream, typ, map[string]string{"what": "third"}, false},
			{"one key apart", stream, typ, map[string]string{"what": "first", "stuck_because": "x"}, false},
			{"a key the body does not have", stream, typ, map[string]string{"missing": ""}, false},
			{"another type", stream, "policy_alert", map[string]string{"what": "first"}, false},
			{"another stream", "contract:other", typ, map[string]string{"what": "first"}, false},
		} {
			got, err := eventlog.Has(ctx, tx, c.stream, c.typ, c.text)
			if err != nil || got != c.want {
				t.Errorf("Has, %s: %v %v, want %v", c.name, got, err, c.want)
			}
		}
		for _, c := range []struct {
			name, typ, node string
			doc             map[string]any
			want            bool
		}{
			{"a body that contains the document", typ, "", map[string]any{"what": "first", "stuck_because": "m"}, true},
			{"one key apart", typ, "", map[string]any{"what": "first", "stuck_because": "x"}, false},
			{"another value", typ, "", map[string]any{"what": "third"}, false},
			{"a plan node the events are not of", typ, "R1", map[string]any{"what": "first"}, false},
			{"another type", "policy_alert", "", map[string]any{"what": "first"}, false},
		} {
			got, err := eventlog.HasBody(ctx, tx, c.typ, c.node, c.doc)
			if err != nil || got != c.want {
				t.Errorf("HasBody, %s: %v %v, want %v", c.name, got, err, c.want)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// Origin: 2026-11-16, the read shape is the contract other packages read
// the ledger by. It is held to the table the migrations build: a column
// added, dropped, retyped or made nullable in a migration without the
// declaration following fails here, and the declaration cannot name a
// column the table does not have.
func TestReadShapeIsTheTable(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	conn := db.Connect(t, db.Owner)
	for name, shape := range map[string][]eventlog.Column{
		"event": eventlog.ReadShape, "event_stream": eventlog.StreamReadShape,
	} {
		rows, err := conn.Query(ctx, `SELECT column_name, data_type, is_nullable = 'YES' FROM information_schema.columns
		  WHERE table_schema = 'agentrt' AND table_name = $1 ORDER BY ordinal_position`, name)
		if err != nil {
			t.Fatal(err)
		}
		var table []eventlog.Column
		for rows.Next() {
			var c eventlog.Column
			if err = rows.Scan(&c.Name, &c.Type, &c.Nullable); err != nil {
				t.Fatal(err)
			}
			table = append(table, c)
		}
		if err = rows.Err(); err != nil {
			t.Fatal(err)
		}
		if len(table) == 0 || len(table) != len(shape) {
			t.Fatalf("%s: the table has %d columns, the read shape declares %d", name, len(table), len(shape))
		}
		for i, want := range table {
			got := shape[i]
			if got.Name != want.Name || got.Type != want.Type || got.Nullable != want.Nullable {
				t.Errorf("%s column %d: the table has %s %s nullable=%v, the read shape declares %s %s nullable=%v",
					name, i+1, want.Name, want.Type, want.Nullable, got.Name, got.Type, got.Nullable)
			}
			if got.Meaning == "" {
				t.Errorf("%s column %s is declared without a meaning", name, got.Name)
			}
		}
	}
}

// Origin: 2026-12-05, the readout read the landing runs' revision and
// change_ids with SQL of its own on agentrt.event, which the ledger's wall
// refuses (TestLedgerTablesAreReadThroughTheirPackages). FieldsWhere answers
// the named fields of the matching events only, "" for one a body lacks;
// the control beside it is an event of another value and one of another type.
func TestFieldsWhere(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	if _, err := actor.Seed(ctx, db.Connect(t, db.Owner)); err != nil {
		t.Fatal(err)
	}
	pool := db.Pool(t, db.Runtime)
	const typ = "owner.privilege.used"
	err := eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		for _, what := range []string{"one", "two", "three"} {
			body := map[string]any{"who": "owner", "subject": "owner", "what": what, "stuck_because": "m", "ref": "/api/v1/readings/evaluation", "change": "used"}
			if what == "two" {
				body["subject"] = "seat"
			}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "contract:fields", Type: typ, Actor: "controller", Body: body}); err != nil {
				return err
			}
		}
		got, err := eventlog.FieldsWhere(ctx, tx, typ, "subject", "owner", time.Now().Add(-time.Hour), "what", "missing", "who")
		if err != nil {
			return err
		}
		if fmt.Sprint(got) != "[[one  owner] [three  owner]]" {
			t.Fatalf("FieldsWhere = %q", got)
		}
		if got, err := eventlog.FieldsWhere(ctx, tx, "policy_alert", "subject", "owner", time.Now().Add(-time.Hour), "what"); err != nil || len(got) != 0 {
			t.Fatalf("another type: %q %v", got, err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
