package evalreadings

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5"
)

type countingTx struct {
	pgx.Tx
	db *countingDB
}

func (t countingTx) Rollback(context.Context) error { t.db.open--; return nil }

type countingDB struct{ open, peak int }

func (d *countingDB) BeginTx(context.Context, pgx.TxOptions) (pgx.Tx, error) {
	d.open++
	if d.open > d.peak {
		d.peak = d.open
	}
	return countingTx{db: d}, nil
}

// Origin: 2026-12-04, series=day and the 1-day readout answered 502 on STG:
// a readout held one transaction through its Gitea reads, and STG's pool
// has two connections, so two readouts held both idle in transaction. Each
// read now gives its connection back before the next work starts.
func TestReadTxGivesTheConnectionBack(t *testing.T) {
	db := &countingDB{}
	for i := 0; i < 3; i++ {
		if _, err := readTx(context.Background(), db, func(pgx.Tx) (int, error) {
			if db.open != 1 {
				t.Fatalf("inside a read: %d open", db.open)
			}
			return 1, nil
		}); err != nil {
			t.Fatal(err)
		}
		if db.open != 0 {
			t.Fatalf("after read %d: %d transactions still open", i, db.open)
		}
	}
	if db.peak != 1 {
		t.Fatalf("peak %d", db.peak)
	}
}
