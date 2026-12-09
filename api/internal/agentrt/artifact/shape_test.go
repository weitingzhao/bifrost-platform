package artifact_test

import (
	"context"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 0-foundation-decouple/I72 (2026-12-09), the two shapes became what
// other domains join the artifacts by; they are held to the table the
// migrations build.
func TestReadShapeIsTheTable(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	conn := db.Connect(t, db.Owner)
	for name, shape := range map[string][]eventlog.Column{
		"artifact": artifact.ReadShape, "artifact_blob": artifact.BlobReadShape,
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
